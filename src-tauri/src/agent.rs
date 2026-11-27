//! 本地 Agent 接口：给 MCP 桥（`mcp/sandglass-mcp.mjs`）用的 127.0.0.1 小接口。
//!
//! - 默认关闭，在设置里打开后才监听；只绑定回环地址，端口随机。
//! - 每次打开生成新的随机令牌，和端口一起写进数据目录的 `agent.json`（权限 0600），桥从那里读。
//! - 请求体原样转给主窗口（`agent-request` 事件），由前端读快照或调用 store；前端用 `agent_respond` 交回结果。
//!   这样写操作和界面上的操作走同一条路，不会被内存里的快照覆盖。

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Shutdown, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

const MAX_BODY: usize = 64 * 1024;
const MAX_HEADERS: usize = 16 * 1024;
const READ_DEADLINE: Duration = Duration::from_secs(10);
const REPLY_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Default)]
pub struct AgentState {
    inner: Mutex<Option<Running>>,
    pending: Arc<Mutex<HashMap<u64, mpsc::Sender<String>>>>,
    next_id: Arc<AtomicU64>,
}

struct Running {
    port: u16,
    stop: Arc<AtomicBool>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentInfo {
    port: u16,
    config_path: String,
}

#[derive(Serialize, Clone)]
struct AgentRequest {
    id: u64,
    body: String,
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| format!("无法定位应用数据目录：{e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("无法创建数据目录：{e}"))?;
    Ok(dir.join("agent.json"))
}

fn random_token() -> Result<String, String> {
    let mut buf = [0u8; 24];
    fs::File::open("/dev/urandom")
        .and_then(|mut f| f.read_exact(&mut buf))
        .map_err(|e| format!("无法生成令牌：{e}"))?;
    Ok(buf.iter().map(|b| format!("{b:02x}")).collect())
}

fn write_config(path: &PathBuf, port: u16, token: &str) -> Result<(), String> {
    let body = serde_json::json!({
        "port": port,
        "token": token,
        "pid": std::process::id(),
        "app": "sandglass",
    })
    .to_string();
    // 先删旧文件再以 0600 新建：令牌从写入的第一刻起就只有本账户可读
    let _ = fs::remove_file(path);
    let mut opts = fs::OpenOptions::new();
    opts.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }
    let mut file = opts.open(path).map_err(|e| format!("无法写入 agent.json：{e}"))?;
    file.write_all(body.as_bytes()).map_err(|e| format!("无法写入 agent.json：{e}"))?;
    Ok(())
}

/// 常量时间比较，避免按字节提前返回泄露令牌长度以外的信息
fn token_eq(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

struct HttpRequest {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: String,
}

fn read_request(stream: &TcpStream) -> Result<HttpRequest, &'static str> {
    // 总字节数封顶：一行再长也读不爆内存；再加一个总时限，防止一个字节一个字节地拖着不发完
    let limit = (MAX_HEADERS + MAX_BODY) as u64;
    let mut reader = BufReader::new(stream.try_clone().map_err(|_| "io")?.take(limit));
    let started = std::time::Instant::now();
    let mut line = String::new();
    reader.read_line(&mut line).map_err(|_| "io")?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or_default().to_string();
    let path = parts.next().unwrap_or_default().to_string();
    let mut headers = HashMap::new();
    loop {
        let mut h = String::new();
        let n = reader.read_line(&mut h).map_err(|_| "io")?;
        if started.elapsed() > READ_DEADLINE {
            return Err("timeout");
        }
        if !h.ends_with('\n') && n > 0 {
            return Err("header too large");
        }
        if n == 0 || h == "\r\n" || h == "\n" {
            break;
        }
        if headers.len() > 64 {
            return Err("too many headers");
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
    }
    let len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    if len > MAX_BODY {
        return Err("body too large");
    }
    if started.elapsed() > READ_DEADLINE {
        return Err("timeout");
    }
    let mut body = vec![0u8; len];
    reader.read_exact(&mut body).map_err(|_| "io")?;
    Ok(HttpRequest { method, path, headers, body: String::from_utf8(body).map_err(|_| "utf8")? })
}

fn respond(mut stream: &TcpStream, status: &str, body: &str) {
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.flush();
    let _ = stream.shutdown(Shutdown::Both);
}

fn error_body(msg: &str) -> String {
    serde_json::json!({ "ok": false, "error": msg }).to_string()
}

fn handle(
    app: &AppHandle,
    stream: TcpStream,
    token: &str,
    pending: &Arc<Mutex<HashMap<u64, mpsc::Sender<String>>>>,
    next_id: &Arc<AtomicU64>,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let req = match read_request(&stream) {
        Ok(r) => r,
        Err(e) => return respond(&stream, "400 Bad Request", &error_body(e)),
    };
    // 浏览器发来的请求一律拒绝（带 Origin），只给本机命令行进程用
    if req.headers.contains_key("origin") {
        return respond(&stream, "403 Forbidden", &error_body("forbidden"));
    }
    let auth = req.headers.get("authorization").map(String::as_str).unwrap_or("");
    if !token_eq(auth, &format!("Bearer {token}")) {
        return respond(&stream, "401 Unauthorized", &error_body("令牌不对：请重新读取 agent.json"));
    }
    if req.method != "POST" || req.path != "/rpc" {
        return respond(&stream, "404 Not Found", &error_body("只支持 POST /rpc"));
    }
    let id = next_id.fetch_add(1, Ordering::SeqCst);
    let (tx, rx) = mpsc::channel();
    pending.lock().unwrap().insert(id, tx);
    if app.emit_to("main", "agent-request", AgentRequest { id, body: req.body }).is_err() {
        pending.lock().unwrap().remove(&id);
        return respond(&stream, "503 Service Unavailable", &error_body("主窗口不可用"));
    }
    match rx.recv_timeout(REPLY_TIMEOUT) {
        Ok(body) => respond(&stream, "200 OK", &body),
        Err(_) => {
            pending.lock().unwrap().remove(&id);
            respond(&stream, "504 Gateway Timeout", &error_body("应用没有及时响应"))
        }
    }
}

fn start(app: &AppHandle, state: &AgentState) -> Result<AgentInfo, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| format!("无法监听本机端口：{e}"))?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    let token = random_token()?;
    let path = config_path(app)?;
    write_config(&path, port, &token)?;

    let stop = Arc::new(AtomicBool::new(false));
    let (app2, stop2, pending, next_id) = (app.clone(), stop.clone(), state.pending.clone(), state.next_id.clone());
    std::thread::spawn(move || {
        for conn in listener.incoming() {
            if stop2.load(Ordering::SeqCst) {
                break;
            }
            let Ok(stream) = conn else { continue };
            let (app3, token3, pending3, next3) = (app2.clone(), token.clone(), pending.clone(), next_id.clone());
            std::thread::spawn(move || handle(&app3, stream, &token3, &pending3, &next3));
        }
    });
    *state.inner.lock().unwrap() = Some(Running { port, stop });
    Ok(AgentInfo { port, config_path: path.to_string_lossy().into_owned() })
}

fn stop_running(app: &AppHandle, state: &AgentState) {
    if let Some(run) = state.inner.lock().unwrap().take() {
        run.stop.store(true, Ordering::SeqCst);
        // 连一下自己，让阻塞在 accept 上的线程醒来退出
        let _ = TcpStream::connect(("127.0.0.1", run.port));
    }
    if let Ok(path) = config_path(app) {
        let _ = fs::remove_file(path);
    }
}

#[tauri::command]
pub fn agent_api_set(app: AppHandle, state: State<'_, AgentState>, enabled: bool) -> Result<Option<AgentInfo>, String> {
    if !enabled {
        stop_running(&app, &state);
        return Ok(None);
    }
    let running = state.inner.lock().unwrap().as_ref().map(|r| r.port);
    if let Some(port) = running {
        let path = config_path(&app)?;
        if path.exists() {
            return Ok(Some(AgentInfo { port, config_path: path.to_string_lossy().into_owned() }));
        }
        stop_running(&app, &state);
    }
    start(&app, &state).map(Some)
}

#[tauri::command]
pub fn agent_respond(state: State<'_, AgentState>, id: u64, body: String) {
    if let Some(tx) = state.pending.lock().unwrap().remove(&id) {
        let _ = tx.send(body);
    }
}

/// 应用退出时删掉连接信息，桥就知道应用没在运行
pub fn cleanup(app: &AppHandle) {
    if let Some(state) = app.try_state::<AgentState>() {
        stop_running(app, &state);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn token_compare_is_exact() {
        assert!(token_eq("Bearer abc", "Bearer abc"));
        assert!(!token_eq("Bearer abd", "Bearer abc"));
        assert!(!token_eq("Bearer ab", "Bearer abc"));
        assert!(!token_eq("", "Bearer abc"));
    }

    fn roundtrip(raw: &'static [u8]) -> Result<HttpRequest, &'static str> {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let client = std::thread::spawn(move || {
            let mut c = TcpStream::connect(("127.0.0.1", port)).unwrap();
            c.write_all(raw).unwrap();
            c
        });
        let (server, _) = listener.accept().unwrap();
        server.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        let _keep = client.join().unwrap();
        read_request(&server)
    }

    #[test]
    fn parses_post_with_body_and_headers() {
        let req = roundtrip(b"POST /rpc HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer t0k\r\nContent-Length: 16\r\n\r\n{\"method\":\"x\"}  ").unwrap();
        assert_eq!(req.method, "POST");
        assert_eq!(req.path, "/rpc");
        assert_eq!(req.headers.get("authorization").unwrap(), "Bearer t0k");
        assert_eq!(req.body, "{\"method\":\"x\"}  ");
    }

    #[test]
    fn rejects_oversized_body() {
        assert!(roundtrip(b"POST /rpc HTTP/1.1\r\nContent-Length: 999999\r\n\r\n").is_err());
    }

    #[test]
    fn rejects_endless_header_line() {
        static RAW: std::sync::OnceLock<Vec<u8>> = std::sync::OnceLock::new();
        let raw = RAW.get_or_init(|| {
            let mut v = b"POST /rpc HTTP/1.1\r\nX-Pad: ".to_vec();
            v.extend(std::iter::repeat(b'a').take(MAX_HEADERS + MAX_BODY + 10));
            v
        });
        assert!(roundtrip(raw).is_err());
    }

    #[test]
    fn tokens_are_random_hex() {
        let a = random_token().unwrap();
        let b = random_token().unwrap();
        assert_eq!(a.len(), 48);
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(a, b);
    }
}
