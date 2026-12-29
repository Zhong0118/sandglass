use super::*;
use serde_json::{json, Value};
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
    thread::{self, JoinHandle},
    time::Duration,
};
use tauri::async_runtime::block_on;
use tempfile::tempdir;

const OK: &str = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n";
const FIRST: &str = "data: {\"choices\":[{\"delta\":{\"content\":\"你\"}}]}\n\n";
const DONE: &str = "data: [DONE]\n\n";
const SECRET: &str = "dummy-only-never-store";
const JSON: &str = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n";

fn config(address: &str) -> ModelConfig {
    ModelConfig {
        endpoint: format!("http://{address}/v1"),
        model: "mock".into(),
        protocol: Protocol::Chat,
        max_tokens: None,
    }
}

fn assert_disconnected(mut socket: TcpStream) {
    match socket.read(&mut [0]) {
        Ok(0) => {}
        Err(e)
            if matches!(
                e.kind(),
                std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::ConnectionAborted
            ) => {}
        other => panic!("expected peer to disconnect, got {other:?}"),
    }
}

// 只监听系统分配的回环端口。所有凭证均为虚构值，所有计量均使用独立临时目录。
fn server(reply: impl FnOnce(TcpStream, String, Value) + Send + 'static) -> (ModelConfig, JoinHandle<()>) {
    let mut reply = Some(reply);
    server_pages(1, move |socket, headers, body| reply.take().unwrap()(socket, headers, body))
}

fn server_pages(
    count: usize,
    mut reply: impl FnMut(TcpStream, String, Value) + Send + 'static,
) -> (ModelConfig, JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let cfg = config(&listener.local_addr().unwrap().to_string());
    let join = thread::spawn(move || {
        for _ in 0..count {
            let (socket, _) = listener.accept().unwrap();
            socket.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            let mut reader = BufReader::new(socket);
            let mut headers = String::new();
            while !headers.ends_with("\r\n\r\n") {
                assert_ne!(reader.read_line(&mut headers).unwrap(), 0);
            }
            let size = headers
                .to_ascii_lowercase()
                .lines()
                .find_map(|l| l.strip_prefix("content-length: ")?.parse().ok())
                .unwrap_or(0);
            let mut body = vec![0; size];
            reader.read_exact(&mut body).unwrap();
            let body = if body.is_empty() { Value::Null } else { serde_json::from_slice(&body).unwrap() };
            reply(reader.into_inner(), headers, body);
        }
    });
    (cfg, join)
}

async fn run(
    meter: &Meter,
    cfg: &ModelConfig,
    key: Option<&str>,
    emit: impl FnMut(&str) -> Result<()>,
) -> Result<ModelResult> {
    transport::send(meter, cfg, endpoint(&cfg.endpoint, cfg.protocol)?, key, "ping", emit).await
}

#[test]
fn only_https_or_loopback_and_separate_endpoint_keys() {
    for bad in [
        "http://example.org",
        "http://localhost.evil",
        "http://192.168.0.1",
        "http://[::]",
        "file:///tmp/model",
        "https://user:pass@example.org",
        "https://@example.org",
        "https://example.org?api_key=bad",
        "https://example.org#key",
        "https:///example.org",
        "https://example.org\\@localhost",
        "https://example.org/\n",
    ] {
        assert!(endpoint(bad, Protocol::Chat).is_err(), "{bad}");
    }
    for local in ["http://localhost", "http://127.0.0.2:8080/v1", "http://[::1]"] {
        assert!(loopback(&endpoint(local, Protocol::Chat).unwrap()));
    }
    let id = |url| account(&endpoint(url, Protocol::Chat).unwrap());
    let base = id("https://EXAMPLE.org:443/v1/");
    assert_eq!(base, id("https://example.org/v1/chat/completions/"));
    assert_ne!(base, id("https://example.org/v2"));
    assert_ne!(base, id("https://example.org:444/v1"));
    assert_ne!(base, id("https://other.example.org/v1"));
    assert_ne!(id("http://localhost/v1"), id("https://localhost/v1"));
    let remote = endpoint("https://example.org/v1", Protocol::Chat).unwrap();
    assert!(transport::request(remote, &config("localhost"), None, "ping", Duration::from_secs(1)).is_err());
}

#[test]
fn mock_keyring_round_trip_and_errors_never_include_key() {
    let entry = Entry::new_with_credential(Box::<keyring::mock::MockCredential>::default());
    assert!(read_key(&entry).unwrap().is_none());
    assert!(save_key(&entry, "x\ny").is_err());
    save_key(&entry, SECRET).unwrap();
    assert_eq!(read_key(&entry).unwrap().as_deref(), Some(SECRET));
    let mock = entry.get_credential().downcast_ref::<keyring::mock::MockCredential>().unwrap();
    mock.set_error(keyring::Error::Invalid(SECRET.into(), SECRET.into()));
    assert!(!read_key(&entry).unwrap_err().assistant.contains(SECRET));
    clear_key(&entry).unwrap();
    clear_key(&entry).unwrap();
    assert!(read_key(&entry).unwrap().is_none());
}

#[test]
fn streams_only_user_text_and_records_usage_across_reopen() {
    block_on(async {
        let dir = tempdir().unwrap();
        let meter = Meter::new(Some(dir.path().to_owned()));
        let (tx, rx) = std::sync::mpsc::channel();
        let (cfg, join) = server(move |mut socket, headers, body| {
            assert!(headers.starts_with("POST /v1/chat/completions HTTP/1.1"));
            assert!(headers.to_lowercase().contains(&format!("authorization: bearer {SECRET}")));
            assert_eq!(
                body,
                json!({"model":"mock","messages":[{"role":"user","content":"ping"}],
                "stream":true,"stream_options":{"include_usage":true}})
            );
            let start = format!("{OK}: heartbeat\r\n\r\n{FIRST}");
            let boundary = start.find('你').unwrap() + 1;
            socket.write_all(&start.as_bytes()[..boundary]).unwrap();
            thread::sleep(Duration::from_millis(10));
            socket.write_all(&start.as_bytes()[boundary..]).unwrap();
            // 首段必须在连接仍然打开时到达。
            rx.recv_timeout(Duration::from_secs(2)).unwrap();
            write!(
                socket,
                "data: {{\"choices\":[{{\"delta\":{{\"content\":\"好\"}}}}]}}\r\n\r\n\
                data: {{\"choices\":[],\"usage\":{{\"total_tokens\":9}}}}\n\n{DONE}"
            )
            .unwrap();
        });
        let mut chunks = Vec::new();
        let output = run(&meter, &cfg, Some(SECRET), |part| {
            if chunks.is_empty() {
                tx.send(()).unwrap();
            }
            chunks.push(part.to_owned());
            Ok(())
        })
        .await
        .unwrap();
        join.join().unwrap();
        assert_eq!(chunks, ["你", "好"]);
        assert_eq!(output.text, "你好");
        assert_eq!(output.tokens, 9);
        drop(meter);
        assert_eq!(Meter::new(Some(dir.path().to_owned())).used().await.unwrap(), 9);
    })
}

#[test]
fn no_usage_and_early_eof_do_not_invent_usage() {
    block_on(async {
        let dir = tempdir().unwrap();
        let meter = Meter::new(Some(dir.path().to_owned()));
        for done in [true, false] {
            let (mut cfg, join) = server(move |mut socket, headers, _| {
                assert!(!headers.to_lowercase().contains("authorization:"));
                write!(socket, "{OK}{FIRST}{}", if done { DONE } else { "" }).unwrap();
            });
            cfg.endpoint = cfg.endpoint.replace("127.0.0.1", "localhost");
            let result = run(&meter, &cfg, None, |_| Ok(())).await;
            join.join().unwrap();
            if done {
                assert_eq!(result.unwrap().tokens, 0);
            } else {
                assert!(result.unwrap_err().assistant.contains("中断"));
            }
        }
        assert_eq!(meter.used().await.unwrap(), 0);
    })
}

#[test]
fn redirects_and_unauthorized_do_not_leak_credentials_or_record_usage() {
    block_on(async {
        let dir = tempdir().unwrap();
        let meter = Meter::new(Some(dir.path().to_owned()));
        let trap = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = trap.local_addr().unwrap();
        for status in ["307 Temporary Redirect", "401 Unauthorized"] {
            let (cfg, join) = server(move |mut socket, _, _| {
                write!(
                    socket,
                    "HTTP/1.1 {status}\r\nLocation: http://{addr}/steal\r\nConnection: close\r\n\r\n{SECRET}"
                )
                .unwrap();
            });
            let err = run(&meter, &cfg, Some(SECRET), |_| panic!()).await.unwrap_err();
            join.join().unwrap();
            assert!(err.assistant.contains(if status.starts_with('3') { "重定向" } else { "密钥" }));
            assert!(!err.assistant.contains(SECRET));
        }
        trap.set_nonblocking(true).unwrap();
        assert_eq!(trap.accept().unwrap_err().kind(), std::io::ErrorKind::WouldBlock);
        assert_eq!(meter.used().await.unwrap(), 0);
    })
}

#[test]
fn stream_rejects_errors_and_split_key_echoes() {
    block_on(async {
        let dir = tempdir().unwrap();
        let meter = Meter::new(Some(dir.path().to_owned()));
        for data in [
            format!("data: {{\"error\":{{\"message\":\"{SECRET}\"}}}}\n\n"),
            "data: {\"choices\":[{\"delta\":{\"content\":\"dummy-only-\"}}]}\n\n\
             data: {\"choices\":[{\"delta\":{\"content\":\"never-store\"}}]}\n\n"
                .into(),
            "data: {invalid json}\n\n".into(),
        ] {
            let (cfg, join) = server(move |mut socket, _, _| write!(socket, "{OK}{data}{DONE}").unwrap());
            let err = run(&meter, &cfg, Some(SECRET), |_| panic!()).await.unwrap_err();
            assert!(!err.assistant.contains(SECRET));
            join.join().unwrap();
        }
    })
}

#[test]
fn cancelling_before_start_or_while_streaming_closes_socket() {
    block_on(async {
        let requests = Requests::default();
        let early = requests.prepare().unwrap();
        requests.cancel(&early).unwrap();
        assert!(requests.start(&early).is_err());
        let id = requests.prepare().unwrap();
        let registration = requests.start(&id).unwrap();
        assert!(requests.start(&id).is_err());
        let dir = tempdir().unwrap();
        let meter = Meter::new(Some(dir.path().to_owned()));
        let (cfg, join) = server(|mut socket, _, _| {
            write!(socket, "{OK}{FIRST}").unwrap();
            assert_disconnected(socket);
        });
        let task = run(&meter, &cfg, None, |_| requests.cancel(&id));
        assert!(Abortable::new(task, registration).await.is_err());
        join.join().unwrap();
        assert_eq!(meter.used().await.unwrap(), 0);
    })
}

#[test]
fn cancellation_also_interrupts_waiting_for_headers() {
    block_on(async {
        let dir = tempdir().unwrap();
        let meter = Meter::new(Some(dir.path().to_owned()));
        let (handle, registration) = AbortHandle::new_pair();
        let (cfg, join) = server(move |socket, _, _| {
            handle.abort();
            assert_disconnected(socket);
        });
        let task = run(&meter, &cfg, None, |_| panic!());
        assert!(Abortable::new(task, registration).await.is_err());
        join.join().unwrap();
        assert_eq!(meter.used().await.unwrap(), 0);
    });
}

#[test]
fn idle_stream_times_out_and_offline_does_not_charge() {
    block_on(async {
        let (cfg, join) = server(|mut socket, _, _| {
            write!(socket, "{OK}{FIRST}").unwrap();
            assert_disconnected(socket);
        });
        let req = transport::request(
            endpoint(&cfg.endpoint, cfg.protocol).unwrap(),
            &cfg,
            None,
            "ping",
            Duration::from_millis(300),
        )
        .unwrap();
        let response = req.send().await.unwrap();
        let err = stream::read(response, None, &cfg, |_| Ok(())).await.unwrap_err();
        assert!(err.assistant.contains("超时"), "{err:?}");
        join.join().unwrap();
        let dir = tempdir().unwrap();
        let meter = Meter::new(Some(dir.path().to_owned()));
        assert!(run(&meter, &cfg, None, |_| panic!()).await.is_err());
        assert_eq!(meter.used().await.unwrap(), 0);
    })
}

#[test]
fn legacy_budget_is_ignored_and_usage_storage_cannot_block_replies() {
    block_on(async {
        let dir = tempdir().unwrap();
        let meter = Meter::new(Some(dir.path().to_owned()));
        meter.record(100_000).await.unwrap();
        let (x, y) = futures_util::future::join(meter.record(1), meter.record(2)).await;
        x.unwrap();
        y.unwrap();
        for m in [&meter, &Meter::new(None)] {
            let (cfg, join) = server(|mut socket, _, body| {
                assert!(body.get("max_tokens").is_none());
                assert!(body.get("max_completion_tokens").is_none());
                write!(socket, "{OK}{FIRST}data: {{\"usage\":{{\"prompt_tokens\":5,\"completion_tokens\":4}}}}\n\n{DONE}").unwrap();
            });
            let legacy: ModelConfig = serde_json::from_value(json!({
                "endpoint":cfg.endpoint, "model":"mock", "monthlyBudget":0
            }))
            .unwrap();
            assert_eq!(run(m, &legacy, None, |_| Ok(())).await.unwrap().tokens, 9);
            join.join().unwrap();
        }
        assert_eq!(meter.used().await.unwrap(), 100_012);
    })
}

#[test]
fn protocol_paths_and_keys_are_stable_across_model_changes() {
    let id = |path: &str, protocol| {
        account(&endpoint(&format!("https://example.org/v1{path}"), protocol).unwrap())
    };
    let mut ids = std::collections::HashSet::new();
    for (protocol, path) in [
        (Protocol::Chat, "/chat/completions/"),
        (Protocol::Responses, "/responses"),
        (Protocol::Anthropic, "/messages"),
        (Protocol::Gemini, "/models/old:generateContent"),
    ] {
        assert_eq!(id(path, protocol), id("", protocol));
        assert!(ids.insert(id("", protocol)));
    }
    assert_eq!(id("", Protocol::Gemini), id("/models/other:streamGenerateContent/", Protocol::Gemini));
    assert_eq!(
        id("", Protocol::Chat),
        account(&Url::parse("https://example.org/v1/chat/completions").unwrap())
    );
    assert!(
        serde_json::from_value::<ModelConfig>(json!({"endpoint":"", "model":"", "protocol":"bad"})).is_err()
    );
}

fn check_auth(protocol: Protocol, headers: &str) {
    let headers = headers.to_ascii_lowercase();
    assert_eq!(headers.matches(SECRET).count(), 1);
    match protocol {
        Protocol::Chat | Protocol::Responses => {
            assert!(headers.contains(&format!("authorization: bearer {SECRET}")))
        }
        Protocol::Anthropic => {
            assert!(headers.contains(&format!("x-api-key: {SECRET}")));
            assert!(headers.contains("anthropic-version: 2023-06-01"));
        }
        Protocol::Gemini => assert!(headers.contains(&format!("x-goog-api-key: {SECRET}"))),
    }
}

#[test]
fn protocols_stream_visible_text_and_report_final_usage() {
    block_on(async {
        let dir = tempdir().unwrap();
        let meter = Meter::new(Some(dir.path().to_owned()));
        for (protocol, path, body, events) in [
            (
                Protocol::Responses,
                "/responses",
                json!({"model":"mock","input":"ping","stream":true,"store":false}),
                vec![
                    json!({"type":"response.reasoning_text.delta","delta":"private"}),
                    json!({"type":"response.output_text.delta","delta":"你"}),
                    json!({"type":"response.output_text.delta","delta":"好"}),
                    json!({"type":"response.completed","response":{"usage":{"total_tokens":9}}}),
                ],
            ),
            (
                Protocol::Anthropic,
                "/messages",
                json!({"model":"mock","messages":[{"role":"user","content":"ping"}],"stream":true,"max_tokens":8192}),
                vec![
                    json!({"type":"message_start","message":{"usage":{"input_tokens":2,"output_tokens":1,"cache_read_input_tokens":3}}}),
                    json!({"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"private"}}),
                    json!({"type":"content_block_delta","delta":{"type":"text_delta","text":"你"}}),
                    json!({"type":"content_block_delta","delta":{"type":"text_delta","text":"好"}}),
                    json!({"type":"message_delta","usage":{"output_tokens":4}}),
                    json!({"type":"message_stop"}),
                ],
            ),
            (
                Protocol::Gemini,
                "/models/mock:streamGenerateContent?alt=sse",
                json!({"contents":[{"role":"user","parts":[{"text":"ping"}]}]}),
                vec![
                    json!({"candidates":[{"content":{"parts":[{"text":"private","thought":true},{"text":"你"}]}}],"usageMetadata":{"totalTokenCount":2}}),
                    json!({"candidates":[{"content":{"parts":[{"text":"好"}]},"finishReason":"STOP"}],"usageMetadata":{"totalTokenCount":9}}),
                ],
            ),
        ] {
            let (mut cfg, join) = server(move |mut socket, headers, actual| {
                assert!(headers.starts_with(&format!("POST /v1{path} HTTP/1.1")));
                check_auth(protocol, &headers);
                assert_eq!(actual, body);
                let mut reply = OK.to_owned();
                for event in events {
                    if let Some(kind) = event["type"].as_str() {
                        reply.push_str(&format!("event: {kind}\n"));
                    }
                    reply.push_str(&format!("data: {event}\n\n"));
                }
                socket.write_all(reply.as_bytes()).unwrap();
            });
            cfg.protocol = protocol;
            cfg.endpoint.push_str(path.split('?').next().unwrap());
            if protocol == Protocol::Gemini {
                cfg.model = "models/mock".into();
            }
            let mut chunks = Vec::new();
            let result = run(&meter, &cfg, Some(SECRET), |s| {
                chunks.push(s.to_owned());
                Ok(())
            })
            .await
            .unwrap();
            join.join().unwrap();
            assert_eq!(chunks, ["你", "好"]);
            assert_eq!(result.text, "你好");
            assert_eq!(result.tokens, 9);
        }
        assert_eq!(meter.used().await.unwrap(), 27);
    });
}

#[test]
fn optional_connection_test_limit_uses_each_protocol_field() {
    block_on(async {
        for (protocol, field, end) in [
            (Protocol::Chat,"/max_completion_tokens", format!("{FIRST}{DONE}")),
            (Protocol::Responses,"/max_output_tokens", "data: {\"type\":\"response.output_text.delta\",\"delta\":\"ok\"}\n\ndata: {\"type\":\"response.completed\"}\n\n".into()),
            (Protocol::Anthropic,"/max_tokens","data: {\"type\":\"content_block_delta\",\"delta\":{\"type\":\"text_delta\",\"text\":\"ok\"}}\n\ndata: {\"type\":\"message_stop\"}\n\n".into()),
            (Protocol::Gemini,"/generationConfig/maxOutputTokens","data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"ok\"}]},\"finishReason\":\"STOP\"}]}\n\n".into()),
        ] {
            let (mut cfg, join) = server(move |mut socket,_,body| {
                assert_eq!(body.pointer(field).unwrap(),16);
                write!(socket,"{OK}{end}").unwrap();
            });
            cfg.protocol=protocol;
            cfg.max_tokens=Some(16);
            assert_eq!(run(&Meter::new(None), &cfg,None, |_|Ok(())).await.unwrap().tokens,0);
            join.join().unwrap();
        }
    });
}

#[test]
fn list_models_accepts_a_temporary_key_and_empty_model_and_follows_cursors() {
    block_on(async {
        for (protocol, path, second) in [
            (Protocol::Chat, "/chat/completions", None),
            (Protocol::Responses, "/responses/", None),
            (Protocol::Anthropic, "/messages", Some("?after_id=first")),
            (Protocol::Gemini, "/models/old:generateContent", Some("?pageToken=a%2Bb%26c")),
        ] {
            let mut first = true;
            let (mut cfg, join) = server_pages(
                if second.is_some() { 2 } else { 1 },
                move |mut socket, headers, body| {
                    let query = if first { "" } else { second.unwrap() };
                    assert!(headers.starts_with(&format!("GET /v1/models{query} HTTP/1.1")));
                    assert!(body.is_null());
                    check_auth(protocol, &headers);
                    let page = match (protocol, first) {
                        (Protocol::Gemini, true) => json!({"models":[
                        {"name":"models/embedding","supportedGenerationMethods":["embedContent"]},
                        {"name":"models/first","supportedGenerationMethods":["generateContent"]},
                        {"name":"models/../../bad"}],"nextPageToken":"a+b&c"}),
                        (Protocol::Gemini, false) => {
                            json!({"models":[{"name":"models/first"},{"name":"models/second"}]})
                        }
                        (Protocol::Anthropic, true) => {
                            json!({"data":[{"id":"first"}],"has_more":true,"last_id":"first"})
                        }
                        _ => {
                            json!({"data":[{"id":"first"},{"id":"second"},{"id":"second"},{"id":""},{"id":"bad\nname"}]})
                        }
                    };
                    first = false;
                    write!(socket, "{JSON}{page}").unwrap();
                },
            );
            cfg.protocol = protocol;
            cfg.endpoint.push_str(path);
            cfg.model.clear();
            let url = endpoint(&cfg.endpoint, cfg.protocol).unwrap();
            let key = request_key(&url, Some(&format!(" {SECRET} "))).await.unwrap();
            let ids = transport::list_models(cfg.protocol, url, key.as_deref()).await.unwrap();
            join.join().unwrap();
            assert_eq!(ids, ["first", "second"]);
        }
    });
}

#[test]
fn list_models_supports_keyless_loopback_and_rejects_remote_without_key() {
    block_on(async {
        let (cfg, join) = server(|mut socket, headers, _| {
            assert!(headers.starts_with("GET /v1/models HTTP/1.1"));
            assert!(!headers.to_ascii_lowercase().contains("authorization:"));
            write!(socket, "{JSON}{{\"data\":[{{\"id\":\"model:8b\"}}]}}").unwrap();
        });
        let url = endpoint(&cfg.endpoint.replace("127.0.0.1", "localhost"), cfg.protocol).unwrap();
        assert_eq!(transport::list_models(cfg.protocol, url, None).await.unwrap(), ["model:8b"]);
        join.join().unwrap();
        let remote = endpoint("https://example.org/v1", cfg.protocol).unwrap();
        assert!(request_key(&remote, Some("bad\nkey")).await.is_err());
        assert!(transport::list_models(cfg.protocol, remote, None)
            .await
            .unwrap_err()
            .assistant
            .contains("密钥"));
    });
}

#[test]
fn list_models_errors_hide_body_and_never_follow_redirects() {
    block_on(async {
        let trap = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = trap.local_addr().unwrap();
        for response in [
            format!("HTTP/1.1 307 Temporary Redirect\r\nLocation: http://{addr}/steal\r\nConnection: close\r\n\r\n{SECRET}"),
            format!("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n{SECRET}"),
            format!("{JSON}{SECRET}"),
            format!("{JSON}{{\"error\":\"{SECRET}\"}}"),
            format!("{JSON}{{\"data\":[{{\"id\":\"model-{SECRET}\"}}]}}"),
            format!("{JSON}{{\"data\":[{{\"id\":\"ok\"}}],\"has_more\":true,\"last_id\":\"{SECRET}\"}}"),
        ] {
            let (cfg,join)=server(move |mut socket,_,_|socket.write_all(response.as_bytes()).unwrap());
            let protocol=Protocol::Anthropic;
            let url=endpoint(&cfg.endpoint,protocol).unwrap();
            let err=transport::list_models(protocol,url,Some(SECRET)).await.unwrap_err();
            assert!(!err.assistant.contains(SECRET));
            join.join().unwrap();
        }
        trap.set_nonblocking(true).unwrap();
        assert_eq!(trap.accept().unwrap_err().kind(), std::io::ErrorKind::WouldBlock);
    });
}

#[test]
fn cancelling_model_list_while_reading_closes_socket_and_releases_id() {
    block_on(async {
        let requests = std::sync::Arc::new(Requests::default());
        let id = requests.prepare().unwrap();
        let handle = requests.clone();
        let cancel_id = id.clone();
        let (cfg, join) = server(move |mut socket, _, _| {
            write!(socket, "{JSON}{{\"data\":[").unwrap();
            handle.cancel(&cancel_id).unwrap();
            assert_disconnected(socket);
        });
        let url = endpoint(&cfg.endpoint, cfg.protocol).unwrap();
        let err = requests.run(&id, transport::list_models(cfg.protocol, url, None)).await.unwrap_err();
        assert_eq!(err.assistant, CANCELLED.assistant);
        join.join().unwrap();
        assert!(requests.start(&id).is_err());
        let id = requests.prepare().unwrap();
        requests.cancel(&id).unwrap();
        let result: Result<()> =
            requests.run(&id, async { panic!("cancelled request must not start") }).await;
        assert!(result.is_err());
    });
}

#[test]
fn failed_incomplete_blocked_or_interrupted_streams_are_not_successes() {
    block_on(async {
        for (protocol, value) in [
            (Protocol::Responses, json!({"type":"response.failed","response":{"error":{"message":SECRET}}})),
            (Protocol::Responses, json!({"type":"response.incomplete"})),
            (Protocol::Anthropic, json!({"type":"error","error":{"message":SECRET}})),
            (Protocol::Anthropic, json!({"type":"message_start","message":{"usage":{"input_tokens":123}}})),
            (Protocol::Gemini, json!({"promptFeedback":{"blockReason":"SAFETY"}})),
            (Protocol::Gemini, json!({"candidates":[{"finishReason":"SAFETY"}]})),
        ] {
            let (mut cfg, join) =
                server(move |mut socket, _, _| write!(socket, "{OK}data: {value}\n\n").unwrap());
            cfg.protocol = protocol;
            let err = run(&Meter::new(None), &cfg, Some(SECRET), |_| panic!()).await.unwrap_err();
            assert!(!err.assistant.contains(SECRET));
            join.join().unwrap();
        }
    })
}

#[test]
fn only_explicitly_limited_probes_accept_reasoning_without_visible_output() {
    block_on(async {
        for (protocol, events) in [
            (Protocol::Chat, format!("data: {{\"choices\":[{{\"finish_reason\":\"length\"}}]}}\n\n{DONE}")),
            (Protocol::Responses, format!("data: {}\n\n",json!({"type":"response.incomplete","response":{"incomplete_details":{"reason":"max_output_tokens"},"usage":{"input_tokens":1,"output_tokens":16}}}))),
            (Protocol::Anthropic, "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"max_tokens\"}}\n\ndata: {\"type\":\"message_stop\"}\n\n".into()),
            (Protocol::Gemini, "data: {\"candidates\":[{\"finishReason\":\"MAX_TOKENS\"}]}\n\n".into())
        ] {
            for limit in [None,Some(16)] {
                let reply=format!("{OK}{events}");
                let (mut cfg, join)=server(move |mut socket,_,_|socket.write_all(reply.as_bytes()).unwrap());
                cfg.protocol=protocol;
                cfg.max_tokens=limit;
                let result=run(&Meter::new(None),&cfg,None,|_|panic!()).await;
                join.join().unwrap();
                if limit.is_some() {
                    let result=result.unwrap();
                    assert!(result.text.is_empty());
                    if protocol==Protocol::Responses {assert_eq!(result.tokens,17);}
                } else {
                    assert!(result.is_err());
                }
            }
        }
    })
}

#[test]
fn repeated_model_list_cursor_stops_pagination() {
    block_on(async {
        let (cfg, join) = server_pages(2, |mut socket, _, _| {
            write!(socket, "{JSON}{{\"models\":[],\"nextPageToken\":\"same\"}}").unwrap();
        });
        let url = endpoint(&cfg.endpoint, Protocol::Gemini).unwrap();
        let err = transport::list_models(Protocol::Gemini, url, None).await.unwrap_err();
        assert!(err.assistant.contains("列表无效"));
        join.join().unwrap();
    })
}
