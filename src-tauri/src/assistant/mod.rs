// 内置对话没有 MCP 权限，也不读工作台。仅传输当前提问及可选的结构化工具往返。
mod stream;
#[cfg(test)]
mod tests;
mod tools;
mod transport;
mod usage;

use futures_util::future::{AbortHandle, AbortRegistration, Abortable};
use keyring::Entry;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, future::Future, net::IpAddr, sync::Mutex};
use tauri::{ipc::Channel, Manager, State, WebviewWindow};
use usage::Meter;

// 只把本地定义的提示传给前端。第三方错误可能包含凭证、地址和请求正文。
#[derive(Debug, Serialize)]
pub struct Failure {
    assistant: &'static str,
}
type Result<T> = std::result::Result<T, Failure>;
const fn error(assistant: &'static str) -> Failure {
    Failure { assistant }
}

const KEY_ERROR: Failure = error("无法访问系统凭证库，请检查权限后重试");
const CANCELLED: Failure = error("请求已停止");

#[derive(Clone, Copy, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Protocol {
    #[default]
    Chat,
    Responses,
    Anthropic,
    Gemini,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelConfig {
    #[serde(default)]
    protocol: Protocol,
    endpoint: String,
    model: String,
    max_tokens: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    has_key: bool,
    used: i64,
}

#[derive(Debug, Serialize)]
pub struct ModelResult {
    text: String,
    tokens: i64,
    #[serde(rename = "toolCalls", skip_serializing_if = "Vec::is_empty")]
    tool_calls: Vec<tools::Call>,
}

fn main_window(window: &WebviewWindow) -> Result<()> {
    if window.label() != "main" {
        return Err(error("请在流沙主窗口使用助理"));
    }
    Ok(())
}

fn loopback(url: &Url) -> bool {
    let host = url.host_str().unwrap_or_default();
    host == "localhost" || host.trim_matches(['[', ']']).parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

fn endpoint(input: &str, protocol: Protocol) -> Result<Url> {
    const INVALID: Failure = error("请输入有效的模型服务地址，不含凭证、查询参数或片段");
    let input = input.trim_matches(' ');
    let (_, rest) = input.split_once("://").ok_or(INVALID)?;
    let host = rest.split('/').next().unwrap_or_default();
    if host.is_empty()
        || host.contains('@')
        || input.contains(['?', '#', '\\'])
        || input.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(INVALID);
    }
    let mut url = Url::parse(input).map_err(|_| INVALID)?;
    if !url.has_host() || !url.username().is_empty() || url.password().is_some() || url.port() == Some(0) {
        return Err(INVALID);
    }
    if !(url.scheme() == "https" || (url.scheme() == "http" && loopback(&url))) {
        return Err(error("请使用 HTTPS，仅本机回环地址可使用 HTTP"));
    }
    // 保持旧 Chat 账号的完整路径。Gemini 的模型名不参与凭据隔离。
    let mut path = url.path().trim_end_matches('/');
    if protocol == Protocol::Gemini {
        if let Some((base, model)) = path.rsplit_once("/models/") {
            if !model.contains('/')
                && (model.ends_with(":generateContent") || model.ends_with(":streamGenerateContent"))
            {
                path = base;
            }
        }
    }
    let route = protocol.route();
    url.set_path(&format!("{}{route}", path.strip_suffix(route).unwrap_or(path)));
    Ok(url)
}

impl Protocol {
    fn route(self) -> &'static str {
        match self {
            Self::Chat => "/chat/completions",
            Self::Responses => "/responses",
            Self::Anthropic => "/messages",
            Self::Gemini => "/models",
        }
    }
}

fn account(url: &Url) -> String {
    format!("{:x}", Sha256::digest(url.as_str().as_bytes()))
}

async fn credential<T: Send + 'static>(
    url: &Url,
    action: impl FnOnce(Entry) -> Result<T> + Send + 'static,
) -> Result<T> {
    if !cfg!(any(target_os = "macos", windows)) {
        return Err(error("当前系统不支持安全存储模型密钥"));
    }
    let user = account(url);
    tauri::async_runtime::spawn_blocking(move || {
        let entry = Entry::new("com.sandglass.workbench.assistant", &user).map_err(|_| KEY_ERROR)?;
        action(entry)
    })
    .await
    .map_err(|_| KEY_ERROR)?
}

fn read_key(entry: &Entry) -> Result<Option<String>> {
    match entry.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(_) => Err(KEY_ERROR),
    }
}

fn validate_key(key: &str) -> Result<()> {
    if key.is_empty() || key.len() > 1024 || !key.bytes().all(|b| b.is_ascii_graphic()) {
        return Err(error("请输入有效的模型密钥"));
    }
    Ok(())
}

fn save_key(entry: &Entry, key: &str) -> Result<()> {
    validate_key(key)?;
    entry.set_password(key).map_err(|_| KEY_ERROR)
}

async fn request_key(url: &Url, key: Option<&str>) -> Result<Option<String>> {
    if let Some(key) = key.map(str::trim).filter(|k| !k.is_empty()) {
        validate_key(key)?;
        return Ok(Some(key.to_owned()));
    }
    if loopback(url) && !cfg!(any(target_os = "macos", windows)) {
        return Ok(None);
    }
    credential(url, |entry| read_key(&entry)).await
}

fn clear_key(entry: &Entry) -> Result<()> {
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(KEY_ERROR),
    }
}

#[tauri::command]
pub async fn assistant_model_status(window: WebviewWindow, config: ModelConfig) -> Result<ModelStatus> {
    main_window(&window)?;
    let has_key = if config.endpoint.trim().is_empty() {
        false
    } else {
        request_key(&endpoint(&config.endpoint, config.protocol)?, None).await?.is_some()
    };
    let used = Meter::new(window.path().app_local_data_dir().ok()).used().await.unwrap_or(0);
    Ok(ModelStatus { has_key, used })
}

#[tauri::command]
pub async fn assistant_save_key(window: WebviewWindow, config: ModelConfig, key: String) -> Result<()> {
    main_window(&window)?;
    credential(&endpoint(&config.endpoint, config.protocol)?, move |entry| save_key(&entry, key.trim())).await
}

#[tauri::command]
pub async fn assistant_clear_key(window: WebviewWindow, config: ModelConfig) -> Result<()> {
    main_window(&window)?;
    credential(&endpoint(&config.endpoint, config.protocol)?, |entry| clear_key(&entry)).await
}

// 先登记再启动，避免点击「停止」比异步命令更早抵达时丢失取消信号。
#[derive(Default)]
pub struct Requests(Mutex<HashMap<String, Option<AbortHandle>>>);

impl Requests {
    fn prepare(&self) -> Result<String> {
        let id = uuid::Uuid::new_v4().to_string();
        self.0.lock().map_err(|_| CANCELLED)?.insert(id.clone(), None);
        Ok(id)
    }

    fn start(&self, id: &str) -> Result<AbortRegistration> {
        let mut requests = self.0.lock().map_err(|_| CANCELLED)?;
        let slot = requests.get_mut(id).filter(|s| s.is_none()).ok_or(CANCELLED)?;
        let (handle, registration) = AbortHandle::new_pair();
        *slot = Some(handle);
        Ok(registration)
    }

    fn cancel(&self, id: &str) -> Result<()> {
        if let Some(Some(handle)) = self.0.lock().map_err(|_| CANCELLED)?.remove(id) {
            handle.abort();
        }
        Ok(())
    }

    async fn run<T>(&self, id: &str, task: impl Future<Output = Result<T>>) -> Result<T> {
        let result = Abortable::new(task, self.start(id)?).await;
        self.cancel(id)?;
        result.map_err(|_| CANCELLED)?
    }
}

#[tauri::command]
pub fn assistant_prepare(window: WebviewWindow, requests: State<Requests>) -> Result<String> {
    main_window(&window)?;
    requests.prepare()
}

#[tauri::command]
pub fn assistant_cancel(window: WebviewWindow, requests: State<Requests>, id: String) -> Result<()> {
    main_window(&window)?;
    requests.cancel(&id)
}

#[tauri::command]
pub async fn assistant_run(
    window: WebviewWindow,
    requests: State<'_, Requests>,
    id: String,
    config: ModelConfig,
    prompt: String,
    tools: Option<tools::Turn>,
    on_chunk: Channel<String>,
) -> Result<ModelResult> {
    main_window(&window)?;
    requests
        .run(&id, async {
            let url = endpoint(&config.endpoint, config.protocol)?;
            let key = request_key(&url, None).await?;
            let meter = Meter::new(window.path().app_local_data_dir().ok());
            transport::send(&meter, &config, url, key.as_deref(), &prompt, tools.as_ref(), |delta| {
                on_chunk.send(delta.to_owned()).map_err(|_| CANCELLED)
            })
            .await
        })
        .await
}

#[tauri::command]
pub async fn assistant_list_models(
    window: WebviewWindow,
    requests: State<'_, Requests>,
    id: String,
    config: ModelConfig,
    key: Option<String>,
) -> Result<Vec<String>> {
    main_window(&window)?;
    requests
        .run(&id, async {
            let url = endpoint(&config.endpoint, config.protocol)?;
            let key = request_key(&url, key.as_deref()).await?;
            transport::list_models(config.protocol, url, key.as_deref()).await
        })
        .await
}
