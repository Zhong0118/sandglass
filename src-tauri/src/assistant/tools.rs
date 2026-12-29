// 原生端只做协议转换。工具清单、授权与执行都由本轮只读查询决定。
use super::{error, Failure, Protocol, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};

const INVALID: Failure = error("模型工具调用格式无效或回复不完整");
const MAX_ARGUMENTS: usize = 32 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Definition {
    name: String,
    description: String,
    parameters: Value,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Continuation {
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    encrypted_content: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Call {
    #[serde(skip_serializing_if = "Option::is_none")]
    id: Option<String>,
    name: String,
    arguments: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    thought_signature: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    continuation: Vec<Continuation>,
}

#[derive(Deserialize)]
struct Exchange {
    call: Call,
    output: Value,
}

#[derive(Deserialize)]
struct Round {
    text: String,
    results: Vec<Exchange>,
}

#[derive(Deserialize)]
pub struct Turn {
    definitions: Vec<Definition>,
    history: Vec<Round>,
}

impl Turn {
    pub(super) fn enabled(&self) -> bool {
        !self.definitions.is_empty()
    }

    pub(super) fn apply(&self, protocol: Protocol, prompt: &str, body: &mut Value) -> Result<()> {
        if self.definitions.len() > 16
            || self.history.len() > 4
            || self.history.iter().map(|r| r.results.len()).sum::<usize>() > 4
        {
            return Err(INVALID);
        }
        if self.enabled() {
            let definitions: Vec<_> = self
                .definitions
                .iter()
                .map(|d| {
                    let mut f = json!({"name":d.name,"description":d.description});
                    f[match protocol {
                        Protocol::Gemini => "parametersJsonSchema",
                        Protocol::Anthropic => "input_schema",
                        _ => "parameters",
                    }] = d.parameters.clone();
                    match protocol {
                        Protocol::Chat => json!({"type":"function","function":f}),
                        Protocol::Responses => {
                            f["type"] = json!("function");
                            f["strict"] = json!(false);
                            f
                        }
                        _ => f,
                    }
                })
                .collect();
            body["tools"] = match protocol {
                Protocol::Gemini => json!([{"functionDeclarations":definitions}]),
                _ => Value::Array(definitions),
            };
        }
        if protocol == Protocol::Responses && !self.history.is_empty() {
            body["input"] = json!([{"role":"user","content":prompt}]);
        }
        for round in &self.history {
            if round.results.is_empty() {
                return Err(INVALID);
            }
            let mut calls = vec![];
            let mut outputs = vec![];
            if !round.text.is_empty() {
                match protocol {
                    Protocol::Anthropic => calls.push(json!({"type":"text","text":round.text})),
                    Protocol::Gemini => calls.push(json!({"text":round.text})),
                    Protocol::Responses => calls.push(json!({"role":"assistant","content":round.text})),
                    Protocol::Chat => {}
                }
            }
            for Exchange { call, output } in &round.results {
                let Call { name, id, arguments, thought_signature, continuation } = call;
                if !arguments.is_object()
                    || !output.is_object()
                    || (protocol != Protocol::Gemini && id.is_none())
                {
                    return Err(INVALID);
                }
                match protocol {
                    Protocol::Chat => {
                        calls.push(json!({"type":"function","id":id,"function":{"name":name,"arguments":arguments.to_string()}}));
                        outputs.push(json!({"role":"tool","tool_call_id":id,"content":output.to_string()}));
                    }
                    Protocol::Responses => {
                        for item in continuation {
                            let mut opaque = json!({"type":"reasoning","summary":[],"encrypted_content":item.encrypted_content});
                            if let Some(id) = &item.id {
                                opaque["id"] = json!(id);
                            }
                            calls.push(opaque);
                        }
                        calls.push(json!({"type":"function_call","call_id":id,"name":name,"arguments":arguments.to_string()}));
                        outputs.push(
                            json!({"type":"function_call_output","call_id":id,"output":output.to_string()}),
                        );
                    }
                    Protocol::Anthropic => {
                        calls.push(json!({"type":"tool_use","id":id,"name":name,"input":arguments}));
                        outputs.push(
                            json!({"type":"tool_result","tool_use_id":id,"content":output.to_string()}),
                        );
                    }
                    Protocol::Gemini => {
                        let mut part = json!({"functionCall":{"name":name,"args":arguments}});
                        let mut result = json!({"functionResponse":{"name":name,"response":output}});
                        if let Some(id) = id {
                            part["functionCall"]["id"] = json!(id);
                            result["functionResponse"]["id"] = json!(id);
                        }
                        if let Some(signature) = thought_signature {
                            part["thoughtSignature"] = json!(signature);
                        }
                        calls.push(part);
                        outputs.push(result);
                    }
                }
            }
            match protocol {
                Protocol::Chat => {
                    let messages = body["messages"].as_array_mut().ok_or(INVALID)?;
                    messages.push(json!({"role":"assistant","content":round.text,"tool_calls":calls}));
                    messages.extend(outputs);
                }
                Protocol::Responses => {
                    body["input"].as_array_mut().ok_or(INVALID)?.extend(calls.into_iter().chain(outputs))
                }
                Protocol::Anthropic => body["messages"].as_array_mut().ok_or(INVALID)?.extend([
                    json!({"role":"assistant","content":calls}),
                    json!({"role":"user","content":outputs}),
                ]),
                Protocol::Gemini => body["contents"]
                    .as_array_mut()
                    .ok_or(INVALID)?
                    .extend([json!({"role":"model","parts":calls}), json!({"role":"user","parts":outputs})]),
            }
        }
        if body.to_string().len() > 512 * 1024 {
            return Err(error("本次发送内容超过 512 KB，请缩小查询范围"));
        }
        Ok(())
    }
}

// 并行调用按协议索引归并。参数分片不进文本通道，整轮正常结束后才解析、校验和交付。
#[derive(Default)]
struct PartialCall {
    id: Option<String>,
    name: Option<String>,
    raw: String,
    input: Option<Value>,
    signature: Option<String>,
}

impl PartialCall {
    fn identify(&mut self, id: &Value, name: &Value) -> Result<()> {
        for (field, dest) in [(id, &mut self.id), (name, &mut self.name)] {
            if field.is_null() {
                continue;
            }
            let s = field.as_str().ok_or(INVALID)?;
            if s.is_empty() || s.len() > 256 || dest.as_ref().is_some_and(|v| v != s) {
                return Err(INVALID);
            }
            *dest = Some(s.to_owned());
        }
        Ok(())
    }

    fn append(&mut self, delta: &Value) -> Result<()> {
        self.raw.push_str(delta.as_str().ok_or(INVALID)?);
        if self.raw.len() > MAX_ARGUMENTS {
            return Err(INVALID);
        }
        Ok(())
    }
}

#[derive(Default)]
pub(super) struct Calls {
    parts: BTreeMap<u64, PartialCall>,
    // Responses 使用 store:false。只保留服务要求原样带回的密文，不接收推理正文或摘要。
    continuation: BTreeMap<u64, Continuation>,
}

impl Calls {
    fn at(&mut self, index: &Value) -> Result<&mut PartialCall> {
        let i = index.as_u64().ok_or(INVALID)?;
        if self.parts.len() >= 16 && !self.parts.contains_key(&i) {
            return Err(INVALID);
        }
        Ok(self.parts.entry(i).or_default())
    }

    fn response_item(&mut self, index: &Value, item: &Value) -> Result<()> {
        if item["type"] == "reasoning" {
            if let Some(content) = item["encrypted_content"].as_str() {
                let i = index.as_u64().ok_or(INVALID)?;
                self.continuation.insert(
                    i,
                    Continuation {
                        id: item["id"].as_str().map(str::to_owned),
                        encrypted_content: content.to_owned(),
                    },
                );
            }
        } else if item["type"] == "function_call" {
            let call = self.at(index)?;
            call.identify(&item["call_id"], &item["name"])?;
            if !item["arguments"].is_null() {
                call.raw.clear();
                call.append(&item["arguments"])?;
            }
        }
        Ok(())
    }

    pub(super) fn update(&mut self, protocol: Protocol, kind: &str, value: &Value) -> Result<()> {
        match protocol {
            Protocol::Chat => {
                if let Some(parts) = value["choices"][0]["delta"]["tool_calls"].as_array() {
                    for part in parts {
                        let call = self.at(&part["index"])?;
                        let f = &part["function"];
                        call.identify(&part["id"], &f["name"])?;
                        if !f["arguments"].is_null() {
                            call.append(&f["arguments"])?;
                        }
                    }
                }
            }
            Protocol::Responses => match kind {
                "response.output_item.added" | "response.output_item.done" => {
                    self.response_item(&value["output_index"], &value["item"])?
                }
                "response.function_call_arguments.delta" => {
                    self.at(&value["output_index"])?.append(&value["delta"])?
                }
                "response.function_call_arguments.done" => {
                    let call = self.at(&value["output_index"])?;
                    call.raw.clear();
                    call.append(&value["arguments"])?;
                }
                "response.completed" => {
                    if let Some(items) = value["response"]["output"].as_array() {
                        for (index, item) in items.iter().enumerate() {
                            self.response_item(&json!(index), item)?;
                        }
                    }
                }
                _ => {}
            },
            Protocol::Anthropic => {
                let block = &value["content_block"];
                if kind == "content_block_start" && block["type"] == "tool_use" {
                    let call = self.at(&value["index"])?;
                    call.identify(&block["id"], &block["name"])?;
                    call.input = Some(block["input"].clone());
                } else if kind == "content_block_delta" && value["delta"]["type"] == "input_json_delta" {
                    self.at(&value["index"])?.append(&value["delta"]["partial_json"])?;
                }
            }
            Protocol::Gemini => {
                if let Some(parts) = value["candidates"][0]["content"]["parts"].as_array() {
                    for part in parts {
                        let f = &part["functionCall"];
                        if f.is_null() {
                            continue;
                        }
                        let call = self.at(&json!(self.parts.len()))?;
                        call.identify(&f["id"], &f["name"])?;
                        call.input = Some(f.get("args").cloned().unwrap_or_else(|| json!({})));
                        call.signature = part["thoughtSignature"].as_str().map(str::to_owned);
                    }
                }
            }
        }
        Ok(())
    }

    pub(super) fn finish(self, protocol: Protocol, enabled: bool, key: Option<&str>) -> Result<Vec<Call>> {
        // 先还原参数分片，再用相同的 JSON 转义规则比对凭证（包括引号和反斜杠）。
        let encoded_key = key.map(|k| json!(k).to_string());
        let mut ids = HashSet::new();
        let mut calls = vec![];
        let mut pending = self.continuation.into_iter().peekable();
        for (index, part) in self.parts {
            if !enabled
                || (part.id.is_none() && protocol != Protocol::Gemini)
                || part.id.as_ref().is_some_and(|id| !ids.insert(id.clone()))
            {
                return Err(INVALID);
            }
            let arguments: Value = if part.raw.is_empty() {
                part.input.ok_or(INVALID)?
            } else {
                serde_json::from_str(&part.raw).map_err(|_| INVALID)?
            };
            if !arguments.is_object() || arguments.to_string().len() > MAX_ARGUMENTS {
                return Err(INVALID);
            }
            let call = Call {
                id: part.id,
                name: part.name.ok_or(INVALID)?,
                arguments,
                thought_signature: part.signature,
                continuation: std::iter::from_fn(|| {
                    pending.next_if(|(i, _)| *i < index).map(|(_, item)| item)
                })
                .collect(),
            };
            let serialized = serde_json::to_string(&call).map_err(|_| INVALID)?;
            if serialized.len() > 128 * 1024
                || encoded_key.as_ref().is_some_and(|k| serialized.contains(&k[1..k.len() - 1]))
            {
                return Err(INVALID);
            }
            calls.push(call);
        }
        Ok(calls)
    }
}
