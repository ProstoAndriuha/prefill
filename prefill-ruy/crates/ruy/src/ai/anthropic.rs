use std::collections::HashMap;
use std::time::Duration;

use anyhow::{anyhow, Context, Result};
use async_trait::async_trait;
use eventsource_stream::Eventsource;
use futures::stream;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::ai::provider::{EventStream, LlmProvider};
use crate::ai::providers::ProviderKind;
use crate::ai::types::{
    model_supports_reasoning, ChatRole, FinishReason, Message, ReasoningEffort, StreamEvent,
    TokenUsage, ToolCallDelta, ToolDefinition,
};

const ANTHROPIC_VERSION: &str = "2023-06-01";
const LIST_MODELS_TIMEOUT: Duration = Duration::from_secs(10);
const BASE_MAX_TOKENS: u32 = 8192;

#[derive(Debug, Clone)]
pub struct AnthropicProvider {
    client: Client,
    api_key: String,
    model: String,
    base_url: String,
    reasoning_effort: ReasoningEffort,
}

impl AnthropicProvider {
    pub fn new(
        api_key: String,
        model: String,
        base_url: String,
        reasoning_effort: ReasoningEffort,
    ) -> Self {
        Self {
            client: Client::new(),
            api_key,
            model,
            base_url: base_url.trim_end_matches('/').to_string(),
            reasoning_effort,
        }
    }

    pub fn with_model(mut self, model: String) -> Self {
        self.model = model;
        self
    }

    pub fn with_reasoning_effort(mut self, effort: ReasoningEffort) -> Self {
        self.reasoning_effort = effort;
        self
    }

    fn build_request(&self, messages: &[Message], tools: &[ToolDefinition]) -> AnthropicRequest {
        let mut system_parts = Vec::new();
        let mut out_messages: Vec<AnthropicMessage> = Vec::new();

        let push_blocks =
            |target: &mut Vec<AnthropicMessage>, role: &'static str, mut blocks: Vec<AnthropicContentBlock>| {
                if blocks.is_empty() {
                    return;
                }
                if let Some(last) = target.last_mut()
                    && last.role == role
                {
                    last.content.append(&mut blocks);
                } else {
                    target.push(AnthropicMessage {
                        role,
                        content: blocks,
                    });
                }
            };

        for msg in messages {
            match msg.role {
                ChatRole::System => {
                    if let Some(text) = msg.content.as_deref()
                        && !text.trim().is_empty()
                    {
                        system_parts.push(text.to_string());
                    }
                }
                ChatRole::User => {
                    if let Some(text) = msg.content.as_deref() {
                        push_blocks(
                            &mut out_messages,
                            "user",
                            vec![AnthropicContentBlock::Text {
                                text: text.to_string(),
                            }],
                        );
                    }
                }
                ChatRole::Assistant => {
                    let mut blocks = Vec::new();
                    if let Some(text) = msg.content.as_deref()
                        && !text.is_empty()
                    {
                        blocks.push(AnthropicContentBlock::Text {
                            text: text.to_string(),
                        });
                    }
                    for tc in &msg.tool_calls {
                        let input = serde_json::from_str::<Value>(&tc.arguments)
                            .unwrap_or_else(|_| Value::Object(serde_json::Map::new()));
                        blocks.push(AnthropicContentBlock::ToolUse {
                            id: tc.id.clone(),
                            name: tc.name.clone(),
                            input,
                        });
                    }
                    push_blocks(&mut out_messages, "assistant", blocks);
                }
                ChatRole::Tool => {
                    let tool_use_id = msg.tool_call_id.clone().unwrap_or_default();
                    let content = msg.content.clone().unwrap_or_default();
                    push_blocks(
                        &mut out_messages,
                        "user",
                        vec![AnthropicContentBlock::ToolResult {
                            tool_use_id,
                            content,
                        }],
                    );
                }
            }
        }

        let system = (!system_parts.is_empty()).then(|| system_parts.join("\n\n"));

        let wire_tools = (!tools.is_empty()).then(|| {
            tools
                .iter()
                .map(|t| AnthropicTool {
                    name: t.name.clone(),
                    description: t.description.clone(),
                    input_schema: t.parameters.clone(),
                })
                .collect()
        });

        let (thinking, max_tokens) = if self.reasoning_effort != ReasoningEffort::Off
            && model_supports_reasoning(&self.model)
            && let Some(budget_tokens) = self.reasoning_effort.anthropic_budget_tokens()
        {
            (
                Some(AnthropicThinking {
                    kind: "enabled",
                    budget_tokens,
                }),
                budget_tokens + BASE_MAX_TOKENS,
            )
        } else {
            (None, BASE_MAX_TOKENS)
        };

        AnthropicRequest {
            model: self.model.clone(),
            max_tokens,
            system,
            messages: out_messages,
            tools: wire_tools,
            thinking,
            stream: true,
        }
    }
}

#[derive(Debug, Serialize)]
struct AnthropicRequest {
    model: String,
    max_tokens: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    system: Option<String>,
    messages: Vec<AnthropicMessage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    tools: Option<Vec<AnthropicTool>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    thinking: Option<AnthropicThinking>,
    stream: bool,
}

#[derive(Debug, Serialize)]
struct AnthropicThinking {
    #[serde(rename = "type")]
    kind: &'static str,
    budget_tokens: u32,
}

#[derive(Debug, Serialize)]
struct AnthropicMessage {
    role: &'static str,
    content: Vec<AnthropicContentBlock>,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum AnthropicContentBlock {
    Text {
        text: String,
    },
    ToolUse {
        id: String,
        name: String,
        input: Value,
    },
    ToolResult {
        tool_use_id: String,
        content: String,
    },
}

#[derive(Debug, Serialize)]
struct AnthropicTool {
    name: String,
    description: String,
    input_schema: Value,
}

#[derive(Debug, Default)]
pub struct AnthropicSseState {
    emitted_gen_id: bool,
    next_tool_index: usize,
    block_to_tool_index: HashMap<usize, usize>,
    input_tokens: u64,
    output_tokens: u64,
}

#[derive(Deserialize)]
struct AnthropicModelsResponse {
    #[serde(default)]
    data: Vec<AnthropicModelEntry>,
}

#[derive(Deserialize)]
struct AnthropicModelEntry {
    id: String,
}

pub fn parse_anthropic_sse(
    event_name: &str,
    data: &str,
    state: &mut AnthropicSseState,
) -> Result<Vec<StreamEvent>> {
    let trimmed = data.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }

    let payload: Value = serde_json::from_str(trimmed)
        .with_context(|| format!("failed to parse Anthropic SSE JSON: {trimmed}"))?;

    let kind = if !event_name.trim().is_empty() && event_name != "message" {
        event_name.trim()
    } else {
        payload.get("type").and_then(Value::as_str).unwrap_or("")
    };

    let mut events = Vec::new();

    match kind {
        "message_start" => {
            if let Some(msg) = payload.get("message") {
                if !state.emitted_gen_id
                    && let Some(id) = msg.get("id").and_then(Value::as_str)
                    && !id.is_empty()
                {
                    state.emitted_gen_id = true;
                    events.push(StreamEvent::GenerationId(id.to_string()));
                }
                if let Some(usage) = msg.get("usage") {
                    if let Some(inp) = usage.get("input_tokens").and_then(Value::as_u64) {
                        state.input_tokens = inp;
                    }
                    if let Some(out) = usage.get("output_tokens").and_then(Value::as_u64) {
                        state.output_tokens = out;
                    }
                }
            }
        }
        "content_block_start" => {
            let block_idx = payload.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
            if let Some(block) = payload.get("content_block") {
                match block.get("type").and_then(Value::as_str).unwrap_or("") {
                    "tool_use" => {
                        let tool_idx = state.next_tool_index;
                        state.next_tool_index += 1;
                        state.block_to_tool_index.insert(block_idx, tool_idx);

                        let id = block.get("id").and_then(Value::as_str).map(ToString::to_string);
                        let name = block
                            .get("name")
                            .and_then(Value::as_str)
                            .map(ToString::to_string);
                        events.push(StreamEvent::ToolCallDelta(ToolCallDelta {
                            index: tool_idx,
                            id,
                            name,
                            arguments_delta: None,
                        }));
                    }
                    "text" => {
                        if let Some(text) = block.get("text").and_then(Value::as_str)
                            && !text.is_empty()
                        {
                            events.push(StreamEvent::TextDelta(text.to_string()));
                        }
                    }
                    "thinking" => {
                        if let Some(thinking) = block.get("thinking").and_then(Value::as_str)
                            && !thinking.is_empty()
                        {
                            events.push(StreamEvent::ReasoningDelta(thinking.to_string()));
                        }
                    }
                    _ => {}
                }
            }
        }
        "content_block_delta" => {
            let block_idx = payload.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
            if let Some(delta) = payload.get("delta") {
                match delta.get("type").and_then(Value::as_str).unwrap_or("") {
                    "text_delta" => {
                        if let Some(text) = delta.get("text").and_then(Value::as_str)
                            && !text.is_empty()
                        {
                            events.push(StreamEvent::TextDelta(text.to_string()));
                        }
                    }
                    "thinking_delta" => {
                        if let Some(thinking) = delta.get("thinking").and_then(Value::as_str)
                            && !thinking.is_empty()
                        {
                            events.push(StreamEvent::ReasoningDelta(thinking.to_string()));
                        }
                    }
                    "input_json_delta" => {
                        if let Some(partial) = delta.get("partial_json").and_then(Value::as_str)
                            && !partial.is_empty()
                        {
                            let tool_idx = state
                                .block_to_tool_index
                                .get(&block_idx)
                                .copied()
                                .unwrap_or(block_idx);
                            events.push(StreamEvent::ToolCallDelta(ToolCallDelta {
                                index: tool_idx,
                                id: None,
                                name: None,
                                arguments_delta: Some(partial.to_string()),
                            }));
                        }
                    }
                    _ => {}
                }
            }
        }
        "message_delta" => {
            if let Some(delta) = payload.get("delta")
                && let Some(reason) = delta.get("stop_reason").and_then(Value::as_str)
                && !reason.is_empty()
            {
                let finish = match reason {
                    "tool_use" => FinishReason::ToolCalls,
                    "end_turn" | "stop_sequence" => FinishReason::Stop,
                    "max_tokens" => FinishReason::Length,
                    other => FinishReason::Other(other.to_string()),
                };
                events.push(StreamEvent::FinishReason(finish));
            }
            if let Some(usage) = payload.get("usage") {
                if let Some(inp) = usage.get("input_tokens").and_then(Value::as_u64) {
                    state.input_tokens = inp;
                }
                if let Some(out) = usage.get("output_tokens").and_then(Value::as_u64) {
                    state.output_tokens = out;
                }
                events.push(StreamEvent::Usage(TokenUsage {
                    prompt_tokens: state.input_tokens,
                    completion_tokens: state.output_tokens,
                    total_tokens: state.input_tokens.saturating_add(state.output_tokens),
                    cached_tokens: 0,
                }));
            }
        }
        "message_stop" => {
            events.push(StreamEvent::Done);
        }
        "error" => {
            let msg = payload
                .get("error")
                .and_then(|e| e.get("message"))
                .and_then(Value::as_str)
                .unwrap_or(trimmed);
            return Err(anyhow!("Anthropic stream error: {msg}"));
        }
        _ => {}
    }

    Ok(events)
}

#[async_trait]
impl LlmProvider for AnthropicProvider {
    fn model(&self) -> &str {
        &self.model
    }

    fn provider_kind(&self) -> ProviderKind {
        ProviderKind::Anthropic
    }

    fn reasoning_effort(&self) -> ReasoningEffort {
        self.reasoning_effort
    }

    async fn stream_chat(
        &self,
        messages: Vec<Message>,
        tools: &[ToolDefinition],
    ) -> Result<EventStream> {
        let url = format!("{}/messages", self.base_url);
        let body = self.build_request(&messages, tools);

        let response = self
            .client
            .post(&url)
            .header("x-api-key", &self.api_key)
            .header("anthropic-version", ANTHROPIC_VERSION)
            .header("content-type", "application/json")
            .json(&body)
            .send()
            .await
            .with_context(|| format!("failed to connect to {url}"))?;

        let status = response.status();
        if !status.is_success() {
            let error_body = response.text().await.unwrap_or_default();
            return Err(anyhow!(
                "Anthropic request failed with HTTP {status}: {error_body}"
            ));
        }

        let sse_stream = response.bytes_stream().eventsource();
        let event_stream = stream::unfold(
            (sse_stream, AnthropicSseState::default(), false),
            |(mut sse, mut state, mut done)| async move {
                use futures::StreamExt;

                if done {
                    return None;
                }

                loop {
                    match sse.next().await {
                        Some(Ok(event)) => {
                            match parse_anthropic_sse(&event.event, &event.data, &mut state) {
                                Ok(events) if events.is_empty() => continue,
                                Ok(events) => {
                                    if events.iter().any(|e| matches!(e, StreamEvent::Done)) {
                                        done = true;
                                    }
                                    let results: Vec<Result<StreamEvent>> =
                                        events.into_iter().map(Ok).collect();
                                    return Some((results, (sse, state, done)));
                                }
                                Err(err) => {
                                    done = true;
                                    return Some((vec![Err(err)], (sse, state, done)));
                                }
                            }
                        }
                        Some(Err(err)) => {
                            done = true;
                            return Some((
                                vec![Err(anyhow!("Anthropic SSE stream error: {err}"))],
                                (sse, state, done),
                            ));
                        }
                        None => return None,
                    }
                }
            },
        );

        let flattened = futures::StreamExt::flat_map(event_stream, stream::iter);
        Ok(Box::pin(flattened))
    }

    async fn list_models(&self) -> Result<Vec<String>> {
        let url = format!("{}/models", self.base_url);
        let fallback = || {
            ProviderKind::Anthropic
                .default_models()
                .iter()
                .map(|m| (*m).to_string())
                .collect::<Vec<_>>()
        };

        let response = match self
            .client
            .get(&url)
            .timeout(LIST_MODELS_TIMEOUT)
            .header("x-api-key", &self.api_key)
            .header("anthropic-version", ANTHROPIC_VERSION)
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(_) => return Ok(fallback()),
        };

        if !response.status().is_success() {
            return Ok(fallback());
        }

        let Ok(parsed) = response.json::<AnthropicModelsResponse>().await else {
            return Ok(fallback());
        };

        let mut ids: Vec<String> = parsed
            .data
            .into_iter()
            .map(|entry| entry.id.trim().to_string())
            .filter(|id| !id.is_empty())
            .collect();
        ids.sort();
        ids.dedup();
        if ids.is_empty() {
            Ok(fallback())
        } else {
            Ok(ids)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::types::ToolCall;

    #[test]
    fn serializes_request_with_thinking_system_and_tools() {
        let provider = AnthropicProvider::new(
            "sk-ant-test".into(),
            "claude-sonnet-4-20250514".into(),
            "https://api.anthropic.com/v1".into(),
            ReasoningEffort::High,
        );

        let messages = vec![
            Message::system("You are ruy."),
            Message::user("Inspect lib.rs"),
            Message::assistant_with_tool_calls(
                Some("Reading file.".into()),
                vec![
                    ToolCall {
                        id: "toolu_1".into(),
                        name: "read_file".into(),
                        arguments: r#"{"path":"src/lib.rs"}"#.into(),
                    },
                    ToolCall {
                        id: "toolu_2".into(),
                        name: "list_dir".into(),
                        arguments: r#"{"path":"src"}"#.into(),
                    },
                ],
            )
            .with_reasoning_content(Some("Internal reasoning ignored by Anthropic.".into())),
            Message::tool_result("toolu_1".into(), "read_file".into(), "pub mod ai;".into()),
            Message::tool_result("toolu_2".into(), "list_dir".into(), "lib.rs".into()),
        ];

        let tools = vec![ToolDefinition {
            name: "read_file".into(),
            description: "Read a file".into(),
            parameters: serde_json::json!({"type": "object", "properties": {"path": {"type": "string"}}}),
        }];

        let req = provider.build_request(&messages, &tools);
        let json = serde_json::to_value(&req).unwrap();

        assert_eq!(json["model"], "claude-sonnet-4-20250514");
        assert_eq!(json["system"], "You are ruy.");
        assert_eq!(json["stream"], true);
        assert_eq!(json["thinking"]["type"], "enabled");
        assert_eq!(json["thinking"]["budget_tokens"], 16384);
        assert_eq!(json["max_tokens"], 16384 + BASE_MAX_TOKENS);
        assert_eq!(json["tools"][0]["name"], "read_file");
        assert_eq!(json["tools"][0]["input_schema"]["type"], "object");

        // Consecutive tool results are merged into a single user message.
        let msgs = json["messages"].as_array().unwrap();
        assert_eq!(msgs.len(), 3);
        assert_eq!(msgs[0]["role"], "user");
        assert_eq!(msgs[1]["role"], "assistant");
        assert_eq!(msgs[1]["content"].as_array().unwrap().len(), 3);
        assert_eq!(msgs[1]["content"][1]["type"], "tool_use");
        assert_eq!(msgs[1]["content"][1]["input"]["path"], "src/lib.rs");
        assert_eq!(msgs[2]["role"], "user");
        assert_eq!(msgs[2]["content"].as_array().unwrap().len(), 2);
        assert_eq!(msgs[2]["content"][0]["type"], "tool_result");
        assert_eq!(msgs[2]["content"][0]["tool_use_id"], "toolu_1");
        assert_eq!(msgs[2]["content"][1]["tool_use_id"], "toolu_2");
    }

    #[test]
    fn omits_thinking_when_off_or_non_reasoning_model() {
        let off_provider = AnthropicProvider::new(
            "sk-ant-test".into(),
            "claude-sonnet-4-20250514".into(),
            "https://api.anthropic.com/v1".into(),
            ReasoningEffort::Off,
        );
        let json_off =
            serde_json::to_value(off_provider.build_request(&[Message::user("hi")], &[])).unwrap();
        assert!(json_off.get("thinking").is_none());
        assert_eq!(json_off["max_tokens"], BASE_MAX_TOKENS);

        let haiku_provider = AnthropicProvider::new(
            "sk-ant-test".into(),
            "claude-3-5-haiku-latest".into(),
            "https://api.anthropic.com/v1".into(),
            ReasoningEffort::High,
        );
        let json_haiku =
            serde_json::to_value(haiku_provider.build_request(&[Message::user("hi")], &[])).unwrap();
        assert!(json_haiku.get("thinking").is_none());
        assert_eq!(json_haiku["max_tokens"], BASE_MAX_TOKENS);
    }

    #[test]
    fn parses_thinking_text_tool_use_and_usage_sse_events() {
        let mut state = AnthropicSseState::default();

        let start = parse_anthropic_sse(
            "message_start",
            r#"{"type":"message_start","message":{"id":"msg_1","usage":{"input_tokens":42,"output_tokens":0}}}"#,
            &mut state,
        )
        .unwrap();
        assert_eq!(start, vec![StreamEvent::GenerationId("msg_1".into())]);

        let think = parse_anthropic_sse(
            "content_block_delta",
            r#"{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Let me check."}}"#,
            &mut state,
        )
        .unwrap();
        assert_eq!(think, vec![StreamEvent::ReasoningDelta("Let me check.".into())]);

        let text = parse_anthropic_sse(
            "content_block_delta",
            r#"{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"Checking now."}}"#,
            &mut state,
        )
        .unwrap();
        assert_eq!(text, vec![StreamEvent::TextDelta("Checking now.".into())]);

        let tool_start = parse_anthropic_sse(
            "content_block_start",
            r#"{"type":"content_block_start","index":2,"content_block":{"type":"tool_use","id":"toolu_9","name":"read_file","input":{}}}"#,
            &mut state,
        )
        .unwrap();
        assert_eq!(
            tool_start,
            vec![StreamEvent::ToolCallDelta(ToolCallDelta {
                index: 0,
                id: Some("toolu_9".into()),
                name: Some("read_file".into()),
                arguments_delta: None,
            })]
        );

        let tool_args = parse_anthropic_sse(
            "content_block_delta",
            r#"{"type":"content_block_delta","index":2,"delta":{"type":"input_json_delta","partial_json":"{\"path\":\"a.rs\"}"}}"#,
            &mut state,
        )
        .unwrap();
        assert_eq!(
            tool_args,
            vec![StreamEvent::ToolCallDelta(ToolCallDelta {
                index: 0,
                id: None,
                name: None,
                arguments_delta: Some(r#"{"path":"a.rs"}"#.into()),
            })]
        );

        let msg_delta = parse_anthropic_sse(
            "message_delta",
            r#"{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":18}}"#,
            &mut state,
        )
        .unwrap();
        assert_eq!(
            msg_delta,
            vec![
                StreamEvent::FinishReason(FinishReason::ToolCalls),
                StreamEvent::Usage(TokenUsage {
                    prompt_tokens: 42,
                    completion_tokens: 18,
                    total_tokens: 60,
                    cached_tokens: 0,
                }),
            ]
        );

        let stop = parse_anthropic_sse("message_stop", r#"{"type":"message_stop"}"#, &mut state)
            .unwrap();
        assert_eq!(stop, vec![StreamEvent::Done]);
    }
}
