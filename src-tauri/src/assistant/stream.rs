use super::{error, tools::Calls, transport::TIMEOUT, Failure, ModelConfig, ModelResult, Protocol, Result};
use futures_util::StreamExt;
use reqwest::Response;
use serde_json::Value;
use sse_stream::SseByteStream;

const INTERRUPTED: Failure = error("模型回复中断，请重试");
const INVALID: Failure = error("模型没有返回有效的流式回复，请检查服务和模型");

// 延迟发出可能是密钥前缀的部分，防止服务把密钥拆成多段回传。
fn safe_prefix(pending: &str, key: Option<&str>) -> Result<usize> {
    let Some(key) = key else { return Ok(pending.len()) };
    if pending.contains(key) {
        return Err(INVALID);
    }
    let hold = (1..key.len().min(pending.len() + 1))
        .rev()
        .find(|&i| pending.as_bytes().ends_with(&key.as_bytes()[..i]))
        .unwrap_or(0);
    Ok(pending.len() - hold)
}

fn count(value: &Value) -> Option<i64> {
    value.as_i64().filter(|n| (0..=9_007_199_254_740_991).contains(n))
}

#[derive(Default)]
struct Usage {
    total: i64,
    // Messages 的 message_delta 只更新本次提供的累计值。
    anthropic: [i64; 4],
}

impl Usage {
    fn update(&mut self, protocol: Protocol, event: &Value) {
        let usage = &event["usage"];
        let total = match protocol {
            Protocol::Chat => count(&usage["total_tokens"])
                .or_else(|| Some(count(&usage["prompt_tokens"])? + count(&usage["completion_tokens"])?)),
            Protocol::Responses => {
                let usage = &event["response"]["usage"];
                count(&usage["total_tokens"])
                    .or_else(|| Some(count(&usage["input_tokens"])? + count(&usage["output_tokens"])?))
            }
            Protocol::Gemini => count(&event["usageMetadata"]["totalTokenCount"]),
            Protocol::Anthropic => {
                let usage =
                    if event["message"]["usage"].is_object() { &event["message"]["usage"] } else { usage };
                let fields = [
                    "input_tokens",
                    "output_tokens",
                    "cache_creation_input_tokens",
                    "cache_read_input_tokens",
                ];
                for (n, field) in self.anthropic.iter_mut().zip(fields) {
                    if let Some(tokens) = count(&usage[field]) {
                        *n = tokens;
                    }
                }
                Some(self.anthropic.iter().sum())
            }
        };
        if let Some(n) = total.filter(|n| *n > 0 && *n <= 9_007_199_254_740_991) {
            self.total = n;
        }
    }
}

pub(super) async fn read(
    response: Response,
    key: Option<&str>,
    config: &ModelConfig,
    tools_enabled: bool,
    mut emit: impl FnMut(&str) -> Result<()>,
) -> Result<ModelResult> {
    // 在 SSE 解码前限制字节数，服务一直不发送分隔符也不会无限缓存。
    let protocol = config.protocol;
    let mut received = 0;
    let bytes = response.bytes_stream().take_while(move |part| {
        received += part.as_ref().map_or(0, |chunk| chunk.len());
        futures_util::future::ready(received <= 16 * 1024 * 1024)
    });
    let mut events = SseByteStream::new(bytes);
    let mut text = String::new();
    let mut sent = 0;
    let mut usage = Usage::default();
    let mut calls = Calls::default();
    // 只有连接测试会显式指定上限。推理模型可能在发出可见文字之前就耗尽测试额度。
    let mut reached_limit = false;
    loop {
        let event = events.next().await.ok_or(INTERRUPTED)?.map_err(|e| match e {
            sse_stream::Error::Body(cause)
                if cause.downcast_ref::<reqwest::Error>().is_some_and(reqwest::Error::is_timeout) =>
            {
                TIMEOUT
            }
            _ => INTERRUPTED,
        })?;
        if event.event.as_deref() == Some("error") {
            return Err(INVALID);
        }
        let Some(data) = event.data else { continue };
        if data.trim().is_empty() {
            continue;
        }
        if protocol == Protocol::Chat && data.trim() == "[DONE]" {
            break;
        }
        let value: Value = serde_json::from_str(&data).map_err(|_| INVALID)?;
        let kind = value["type"].as_str().or(event.event.as_deref()).unwrap_or("");
        if !value["error"].is_null() || kind == "error" {
            return Err(INVALID);
        }
        usage.update(protocol, &value);
        calls.update(protocol, kind, &value)?;
        let mut append = |delta: &str| -> Result<()> {
            text.push_str(delta);
            if text.len() > 1024 * 1024 {
                return Err(INVALID);
            }
            let end = sent + safe_prefix(&text[sent..], key)?;
            if end > sent {
                emit(&text[sent..end])?;
                sent = end;
            }
            Ok(())
        };
        match protocol {
            Protocol::Chat => {
                reached_limit |= value["choices"][0]["finish_reason"] == "length";
                if let Some(delta) = value["choices"][0]["delta"]["content"].as_str() {
                    append(delta)?;
                }
            }
            Protocol::Responses => match kind {
                "response.output_text.delta" => append(value["delta"].as_str().ok_or(INVALID)?)?,
                "response.completed" if value["response"]["error"].is_null() => break,
                "response.incomplete"
                    if config.max_tokens.is_some()
                        && value["response"]["error"].is_null()
                        && value["response"]["incomplete_details"]["reason"] == "max_output_tokens" =>
                {
                    reached_limit = true;
                    break;
                }
                "response.failed" | "response.incomplete" | "response.cancelled" | "response.completed" => {
                    return Err(INVALID)
                }
                _ => {}
            },
            Protocol::Anthropic => match kind {
                "content_block_delta" if value["delta"]["type"] == "text_delta" => {
                    append(value["delta"]["text"].as_str().ok_or(INVALID)?)?;
                }
                "message_delta" => reached_limit |= value["delta"]["stop_reason"] == "max_tokens",
                "message_stop" => break,
                _ => {}
            },
            Protocol::Gemini => {
                let candidate = &value["candidates"][0];
                if !value["promptFeedback"]["blockReason"].is_null() {
                    return Err(INVALID);
                }
                if let Some(parts) = candidate["content"]["parts"].as_array() {
                    for part in parts {
                        if part["thought"] != true {
                            if let Some(delta) = part["text"].as_str() {
                                append(delta)?;
                            }
                        }
                    }
                }
                match candidate["finishReason"].as_str() {
                    Some("STOP") => break,
                    Some("MAX_TOKENS") => {
                        reached_limit = true;
                        break;
                    }
                    Some(_) => return Err(INVALID),
                    None => {}
                }
            }
        }
    }
    let tool_calls = calls.finish(protocol, tools_enabled && !reached_limit, key)?;
    if tool_calls.is_empty() && text.trim().is_empty() && !(config.max_tokens.is_some() && reached_limit) {
        return Err(INVALID);
    }
    if sent < text.len() {
        emit(&text[sent..])?;
    }
    Ok(ModelResult { text, tokens: usage.total, tool_calls })
}
