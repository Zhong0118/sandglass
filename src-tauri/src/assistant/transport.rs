use super::{
    error, loopback, stream, tools, validate_key, Failure, Meter, ModelConfig, ModelResult, Protocol, Result,
};
use reqwest::{header::HeaderValue, Client, Method, RequestBuilder, Response, Url};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    net::{Ipv4Addr, Ipv6Addr},
    time::Duration,
};

pub(super) const TIMEOUT: Failure = error("模型响应超时，请稍后重试");
const OFFLINE: Failure = error("无法连接模型服务，请检查网络和服务地址");
const INVALID_MODEL: Failure = error("请检查模型名称");
const INVALID_LIST: Failure = error("模型列表无效，请检查服务地址和协议");

fn client(idle: Duration) -> Result<Client> {
    // 复用更新器已有的 rustls/ring；用户可能从未触发过更新检查。
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .no_proxy()
        .resolve_to_addrs("localhost", &[(Ipv4Addr::LOCALHOST, 0).into(), (Ipv6Addr::LOCALHOST, 0).into()])
        .connect_timeout(Duration::from_secs(10))
        .read_timeout(idle)
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| OFFLINE)
}

fn authorized(
    client: &Client,
    method: Method,
    url: Url,
    protocol: Protocol,
    key: Option<&str>,
) -> Result<RequestBuilder> {
    if key.is_none() && !loopback(&url) {
        return Err(error("请先填写此服务的 API 密钥"));
    }
    let mut req = client.request(method, url);
    if protocol == Protocol::Anthropic {
        req = req.header("anthropic-version", "2023-06-01");
    }
    if let Some(key) = key {
        validate_key(key)?;
        req = match protocol {
            Protocol::Chat | Protocol::Responses => req.bearer_auth(key),
            Protocol::Anthropic | Protocol::Gemini => {
                let header = if protocol == Protocol::Anthropic { "x-api-key" } else { "x-goog-api-key" };
                let mut value = HeaderValue::from_str(key).map_err(|_| error("请输入有效的模型密钥"))?;
                value.set_sensitive(true);
                req.header(header, value)
            }
        };
    }
    Ok(req)
}

fn network_error(e: reqwest::Error) -> Failure {
    if e.is_timeout() {
        TIMEOUT
    } else {
        OFFLINE
    }
}

async fn execute(req: RequestBuilder) -> Result<Response> {
    let response = req.send().await.map_err(network_error)?;
    if !response.status().is_success() {
        return Err(match response.status().as_u16() {
            300..=399 => error("模型服务要求重定向，请直接填写最终地址"),
            401 | 403 => error("模型服务拒绝访问，请检查密钥和权限"),
            429 => error("模型服务请求过多或额度不足，请稍后重试"),
            400..=499 => error("模型服务拒绝请求，请检查地址、协议和模型"),
            _ => error("模型服务暂时不可用，请稍后重试"),
        });
    }
    Ok(response)
}

fn model_id(protocol: Protocol, name: &str) -> Result<&str> {
    if name.len() > 256 || name.contains(char::is_control) {
        return Err(INVALID_MODEL);
    }
    let mut id = name.trim();
    if protocol == Protocol::Gemini {
        id = id.strip_prefix("models/").unwrap_or(id);
        // Gemini 将模型名放在 URL 中，只接受单个模型标识。
        if !id.bytes().all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b)) || matches!(id, "." | "..") {
            return Err(INVALID_MODEL);
        }
    }
    if id.is_empty() {
        return Err(INVALID_MODEL);
    }
    Ok(id)
}

pub(super) fn request(
    mut url: Url,
    config: &ModelConfig,
    key: Option<&str>,
    prompt: &str,
    tools: Option<&tools::Turn>,
    idle: Duration,
) -> Result<RequestBuilder> {
    let model = model_id(config.protocol, &config.model)?;
    let messages = || json!([{"role":"user", "content":prompt}]);
    let mut body = match config.protocol {
        Protocol::Chat => json!({
            "model": model, "messages": messages(), "stream": true,
            "stream_options": {"include_usage": true}
        }),
        Protocol::Responses => json!({"model":model, "input":prompt, "stream":true, "store":false}),
        // Messages 协议要求显式提供 max_tokens。
        Protocol::Anthropic => json!({
            "model":model, "messages":messages(), "stream":true, "max_tokens":config.max_tokens.unwrap_or(8192)
        }),
        Protocol::Gemini => {
            url.path_segments_mut()
                .map_err(|_| INVALID_MODEL)?
                .push(&format!("{model}:streamGenerateContent"));
            url.set_query(Some("alt=sse"));
            json!({"contents":[{"role":"user", "parts":[{"text":prompt}]}]})
        }
    };
    if let Some(turn) = tools {
        turn.apply(config.protocol, prompt, &mut body)?;
    }
    if let Some(limit) = config.max_tokens {
        match config.protocol {
            Protocol::Chat => body["max_completion_tokens"] = json!(limit),
            Protocol::Responses => body["max_output_tokens"] = json!(limit),
            Protocol::Gemini => body["generationConfig"] = json!({"maxOutputTokens":limit}),
            Protocol::Anthropic => {}
        }
    }
    Ok(authorized(&client(idle)?, Method::POST, url, config.protocol, key)?
        .header("Accept", "text/event-stream")
        .json(&body))
}

pub(super) async fn send(
    meter: &Meter,
    config: &ModelConfig,
    url: Url,
    key: Option<&str>,
    prompt: &str,
    tools: Option<&tools::Turn>,
    emit: impl FnMut(&str) -> Result<()>,
) -> Result<ModelResult> {
    if prompt.trim().is_empty() || prompt.len() > 512 * 1024 {
        return Err(error("请填写问题并将本次发送内容限制在 512 KB 以内"));
    }
    let req = request(url, config, key, prompt, tools, Duration::from_secs(45))?;
    let result =
        stream::read(execute(req).await?, key, config, tools.is_some_and(|t| t.enabled()), emit).await?;
    // 用量仅供展示，写入失败也应交付已经收到的回复。
    let _ = meter.record(result.tokens).await;
    Ok(result)
}

pub(super) async fn list_models(protocol: Protocol, mut url: Url, key: Option<&str>) -> Result<Vec<String>> {
    let base = url.path().strip_suffix(protocol.route()).ok_or(INVALID_LIST)?;
    url.set_path(&format!("{base}/models"));
    let client = client(Duration::from_secs(30))?;
    let mut models = Vec::new();
    let mut seen = HashSet::new();
    let mut cursors = HashSet::new();
    let mut remaining = 4 * 1024 * 1024usize;
    // 只把游标作为参数发往同一个模型列表地址，不跟随服务返回的链接。
    for _ in 0..32 {
        let req = authorized(&client, Method::GET, url.clone(), protocol, key)?;
        let mut response = execute(req.header("Accept", "application/json")).await?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(network_error)? {
            remaining = remaining.checked_sub(chunk.len()).ok_or(INVALID_LIST)?;
            bytes.extend_from_slice(&chunk);
        }
        let page: Value = serde_json::from_slice(&bytes).map_err(|_| INVALID_LIST)?;
        if !page["error"].is_null() {
            return Err(INVALID_LIST);
        }
        let (items, field) = if protocol == Protocol::Gemini { ("models", "name") } else { ("data", "id") };
        for item in page[items].as_array().ok_or(INVALID_LIST)? {
            if protocol == Protocol::Gemini
                && item["supportedGenerationMethods"]
                    .as_array()
                    .is_some_and(|methods| !methods.iter().any(|m| m == "generateContent"))
            {
                continue;
            }
            let Some(id) = item[field].as_str().and_then(|name| model_id(protocol, name).ok()) else {
                continue;
            };
            if key.is_some_and(|k| id.contains(k)) {
                return Err(INVALID_LIST);
            }
            if seen.insert(id.to_owned()) {
                models.push(id.to_owned());
            }
        }
        let (param, cursor) = match protocol {
            Protocol::Gemini => ("pageToken", page["nextPageToken"].as_str()),
            Protocol::Anthropic if page["has_more"] == true => {
                ("after_id", Some(page["last_id"].as_str().filter(|s| !s.is_empty()).ok_or(INVALID_LIST)?))
            }
            _ => return Ok(models),
        };
        let Some(cursor) = cursor.filter(|s| !s.is_empty()) else { return Ok(models) };
        if key.is_some_and(|k| cursor.contains(k))
            || cursor.len() > 4096
            || !cursors.insert(cursor.to_owned())
        {
            return Err(INVALID_LIST);
        }
        url.query_pairs_mut().clear().append_pair(param, cursor);
    }
    Err(INVALID_LIST)
}
