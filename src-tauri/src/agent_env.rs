//! 本地 Agent 环境检测：本机有没有 Node、装了哪些 AI 助手、它们有没有接入流沙的 MCP 桥，
//! 以及「测试连接」——真的启动一次 MCP 桥，走完 助手 → 桥 → 应用 → 桥 的整条路。
//!
//! 只读别人的配置文件，只回传「有没有、在哪、是否指向当前的桥」，不回传文件内容，也不改它们。

use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const BRIDGE_FILE: &str = "sandglass-mcp.mjs";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeInfo {
    path: Option<String>,
    version: Option<String>,
    /// 18 及以上
    ok: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ClientInfo {
    id: &'static str,
    name: &'static str,
    /// 找到了程序或它的配置目录
    installed: bool,
    config_path: String,
    /// 配置里登记了流沙的桥
    registered: bool,
    /// 登记的不是现在这个桥的位置（比如应用挪过地方）
    stale: bool,
    /// Claude Code 只在某些目录下登记（local scope）时，列出这些目录
    local_only: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentEnv {
    node: NodeInfo,
    bridge_path: String,
    clients: Vec<ClientInfo>,
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var("HOME").unwrap_or_default())
}

/// 跑一段命令，超时就杀掉
fn run_with_timeout(mut cmd: Command, timeout: Duration) -> Option<String> {
    let mut child = cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let stdout = child.stdout.take()?;
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut out = String::new();
        let _ = std::io::Read::read_to_string(&mut BufReader::new(stdout), &mut out);
        let _ = tx.send(out);
    });
    let out = rx.recv_timeout(timeout).ok();
    let _ = child.kill();
    let _ = child.wait();
    out
}

/// 从图形界面启动的应用拿不到终端里的 PATH（nvm、Homebrew），所以用登录 + 交互 shell 去找
fn probe_shell() -> std::collections::HashMap<String, String> {
    let shell = std::env::var("SHELL").ok().filter(|s| s.starts_with('/')).unwrap_or_else(|| "/bin/zsh".into());
    let script = "for b in node claude codex opencode gemini cursor; do printf '__SG__%s=%s\\n' \"$b\" \"$(command -v $b 2>/dev/null)\"; done; \
                  printf '__SG__node_version=%s\\n' \"$(node --version 2>/dev/null)\"";
    let mut cmd = Command::new(shell);
    cmd.args(["-ilc", script]);
    let out = run_with_timeout(cmd, Duration::from_secs(8)).unwrap_or_default();
    out.lines()
        .filter_map(|l| l.strip_prefix("__SG__"))
        .filter_map(|l| l.split_once('='))
        .filter(|(_, v)| v.starts_with('/') || v.starts_with('v'))
        .map(|(k, v)| (k.to_string(), v.trim().to_string()))
        .collect()
}

fn node_major(version: &str) -> Option<u32> {
    version.trim_start_matches('v').split('.').next()?.parse().ok()
}

fn read(path: &Path) -> Option<String> {
    fs::read_to_string(path).ok()
}

fn client(
    id: &'static str,
    name: &'static str,
    installed: bool,
    config: PathBuf,
    bridge: &str,
) -> ClientInfo {
    let text = read(&config).unwrap_or_default();
    let registered = text.contains(BRIDGE_FILE);
    ClientInfo {
        id,
        name,
        installed: installed || config.exists(),
        config_path: config.to_string_lossy().into_owned(),
        registered,
        stale: registered && !text.contains(bridge),
        local_only: vec![],
    }
}

/// Claude Code：~/.claude.json 顶层 mcpServers 是全局（user scope）；projects.<目录>.mcpServers 只在那个目录下生效
fn claude_code(installed: bool, bridge: &str) -> ClientInfo {
    let config = home().join(".claude.json");
    let mut info = client("claude-code", "Claude Code", installed, config.clone(), bridge);
    if !info.registered {
        return info;
    }
    let mentions = |v: &Value| v.get("mcpServers").map(|m| m.to_string().contains(BRIDGE_FILE)).unwrap_or(false);
    if let Some(json) = read(&config).and_then(|t| serde_json::from_str::<Value>(&t).ok()) {
        if !mentions(&json) {
            if let Some(projects) = json.get("projects").and_then(|p| p.as_object()) {
                info.local_only = projects.iter().filter(|(_, v)| mentions(v)).map(|(k, _)| k.clone()).collect();
            }
        }
    }
    info
}

fn check(app: &AppHandle) -> AgentEnv {
    let bridge = app
        .path()
        .resolve(format!("mcp/{BRIDGE_FILE}"), tauri::path::BaseDirectory::Resource)
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    let found = probe_shell();
    let bin = |b: &str| found.contains_key(b);
    let version = found.get("node_version").cloned();
    let h = home();
    let opencode_cfg = ["opencode.json", "opencode.jsonc"]
        .iter()
        .map(|f| h.join(".config/opencode").join(f))
        .find(|p| read(p).map(|t| t.contains(BRIDGE_FILE)).unwrap_or(false))
        .unwrap_or_else(|| h.join(".config/opencode/opencode.json"));
    let clients = vec![
        claude_code(bin("claude"), &bridge),
        client("codex", "Codex", bin("codex"), h.join(".codex/config.toml"), &bridge),
        client("opencode", "OpenCode", bin("opencode"), opencode_cfg, &bridge),
        client("gemini", "Gemini CLI", bin("gemini"), h.join(".gemini/settings.json"), &bridge),
        client(
            "claude-desktop",
            "Claude 桌面版",
            Path::new("/Applications/Claude.app").exists(),
            h.join("Library/Application Support/Claude/claude_desktop_config.json"),
            &bridge,
        ),
        client("cursor", "Cursor", bin("cursor") || Path::new("/Applications/Cursor.app").exists(), h.join(".cursor/mcp.json"), &bridge),
    ];
    AgentEnv {
        node: NodeInfo {
            path: found.get("node").cloned(),
            ok: version.as_deref().and_then(node_major).map(|m| m >= 18).unwrap_or(false),
            version,
        },
        bridge_path: bridge,
        clients,
    }
}

#[tauri::command]
pub async fn agent_env_check(app: AppHandle) -> Result<AgentEnv, String> {
    tauri::async_runtime::spawn_blocking(move || check(&app)).await.map_err(|e| e.to_string())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfTest {
    ok: bool,
    tool_count: usize,
    /// get_today 返回的「今天要做」条数
    todo_count: Option<usize>,
    millis: u128,
    error: Option<String>,
}

/// 启动一次 MCP 桥：initialize → tools/list → tools/call get_today，确认整条路是通的
fn selftest(app: &AppHandle, node: &str) -> SelfTest {
    let fail = |e: &str| SelfTest { ok: false, tool_count: 0, todo_count: None, millis: 0, error: Some(e.into()) };
    let Ok(bridge) = app.path().resolve(format!("mcp/{BRIDGE_FILE}"), tauri::path::BaseDirectory::Resource) else {
        return fail("找不到 MCP 桥文件");
    };
    let Ok(data_dir) = app.path().app_data_dir() else { return fail("无法定位应用数据目录") };
    selftest_with(node, &bridge, &data_dir)
}

fn selftest_with(node: &str, bridge: &Path, data_dir: &Path) -> SelfTest {
    let started = Instant::now();
    let fail = |e: String| SelfTest { ok: false, tool_count: 0, todo_count: None, millis: started.elapsed().as_millis(), error: Some(e) };
    if !node.starts_with('/') || !node.ends_with("/node") || !Path::new(node).is_file() {
        return fail("没找到 Node：先点「重新检测」".into());
    }
    if !bridge.is_file() {
        return fail("找不到 MCP 桥文件".into());
    }
    let child = Command::new(node)
        .arg(&bridge)
        .env("SANDGLASS_DATA_DIR", &data_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn();
    let Ok(mut child) = child else { return fail("启动 MCP 桥失败".into()) };
    let mut stdin = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let (tx, rx) = mpsc::channel::<String>();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    let msgs = [
        r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"sandglass-selftest","version":"1"}}}"#,
        r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#,
        r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"get_today","arguments":{}}}"#,
    ];
    for m in msgs {
        if writeln!(stdin, "{m}").is_err() {
            let _ = child.kill();
            return fail("MCP 桥意外退出".into());
        }
    }
    let deadline = Instant::now() + Duration::from_secs(20);
    let (mut tools, mut result) = (0usize, None::<Result<usize, String>>);
    while result.is_none() {
        let left = deadline.saturating_duration_since(Instant::now());
        let Ok(line) = rx.recv_timeout(left) else { break };
        let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
        match v.get("id").and_then(|i| i.as_u64()) {
            Some(2) => tools = v.pointer("/result/tools").and_then(|t| t.as_array()).map(|a| a.len()).unwrap_or(0),
            Some(3) => {
                let text = v.pointer("/result/content/0/text").and_then(|t| t.as_str()).unwrap_or("").to_string();
                result = Some(if v.pointer("/result/isError").and_then(|e| e.as_bool()).unwrap_or(false) {
                    Err(text)
                } else {
                    let json = text.split("\n（").next().unwrap_or("");
                    Ok(serde_json::from_str::<Value>(json).ok().and_then(|d| d.get("todo")?.as_array().map(|a| a.len())).unwrap_or(0))
                });
            }
            _ => {}
        }
    }
    drop(stdin);
    let _ = child.kill();
    let _ = child.wait();
    let millis = started.elapsed().as_millis();
    match result {
        Some(Ok(n)) => SelfTest { ok: tools > 0, tool_count: tools, todo_count: Some(n), millis, error: None },
        Some(Err(e)) => SelfTest { ok: false, tool_count: tools, todo_count: None, millis, error: Some(e) },
        None => SelfTest { ok: false, tool_count: tools, todo_count: None, millis, error: Some("MCP 桥 20 秒内没有回应".into()) },
    }
}

#[tauri::command]
pub async fn agent_selftest(app: AppHandle, node: String) -> Result<SelfTest, String> {
    tauri::async_runtime::spawn_blocking(move || selftest(&app, &node)).await.map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_node_major() {
        assert_eq!(node_major("v24.19.0"), Some(24));
        assert_eq!(node_major("v16.1.0").map(|m| m >= 18), Some(false));
        assert_eq!(node_major("garbage"), None);
    }

    #[test]
    fn detects_registration_and_stale_path() {
        let dir = std::env::temp_dir().join(format!("sg-env-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let cfg = dir.join("config.toml");
        fs::write(&cfg, "[mcp_servers.sandglass]\ncommand = \"node\"\nargs = [\"/Old/Sandglass.app/Contents/Resources/mcp/sandglass-mcp.mjs\"]\n").unwrap();
        let now = "/Applications/Sandglass.app/Contents/Resources/mcp/sandglass-mcp.mjs";
        let c = client("codex", "Codex", false, cfg.clone(), now);
        assert!(c.installed && c.registered && c.stale);
        fs::write(&cfg, format!("[mcp_servers.sandglass]\nargs = [\"{now}\"]\n")).unwrap();
        let c = client("codex", "Codex", false, cfg.clone(), now);
        assert!(c.registered && !c.stale);
        let missing = client("cursor", "Cursor", false, dir.join("nope.json"), now);
        assert!(!missing.installed && !missing.registered);
        let _ = fs::remove_dir_all(&dir);
    }

    /// 本机实测：cargo test -- --ignored --nocapture（需要 SG_BRIDGE、SG_DATA_DIR 指向一个开着接口的实例）
    #[test]
    #[ignore]
    fn probe_this_machine() {
        let found = probe_shell();
        println!("{found:?}");
        let node = found.get("node").cloned().unwrap_or_default();
        if let (Ok(b), Ok(d)) = (std::env::var("SG_BRIDGE"), std::env::var("SG_DATA_DIR")) {
            let r = selftest_with(&node, Path::new(&b), Path::new(&d));
            println!("selftest ok={} tools={} todo={:?} ms={} err={:?}", r.ok, r.tool_count, r.todo_count, r.millis, r.error);
            assert!(r.ok);
        }
        let bridge = "/Applications/Sandglass.app/Contents/Resources/mcp/sandglass-mcp.mjs";
        for c in [claude_code(true, bridge), client("codex", "Codex", true, home().join(".codex/config.toml"), bridge)] {
            println!("{} registered={} stale={} local_only={:?}", c.name, c.registered, c.stale, c.local_only);
        }
    }
}
