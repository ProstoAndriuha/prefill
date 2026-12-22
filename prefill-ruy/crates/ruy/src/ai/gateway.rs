use std::env;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{anyhow, Context, Result};
use async_trait::async_trait;
use eventsource_stream::Eventsource;
use futures::stream;
use reqwest::Client;
use serde::{Deserialize, Serialize};

use crate::ai::provider::{EventStream, LlmProvider};
use crate::ai::providers::ProviderKind;
use crate::ai::types::{
    model_supports_reasoning, FinishReason, GenerationStats, Message, ModelInfo, ReasoningEffort,
    StreamEvent, TokenUsage, ToolCallDelta, ToolDefinition,
};
use crate::config::{API_KEY_ENV, MODEL_ENV};

const DEFAULT_MODEL: &str = "anthropic/claude-sonnet-4";
pub const DEFAULT_BASE_URL: &str = "https://ai-gateway.vercel.sh/v1";
const LIST_MODELS_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_ERROR_BODY_CHARS: usize = 200;
const OPENCODE_SESSION_HEADER: &str = "x-opencode-session";
static SESSION_COUNTER: AtomicU64 = AtomicU64::new(1);

fn generate_session_id() -> String {
    let unix_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let pid = std::process::id();
    let counter = SESSION_COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("ruy-{unix_ms}-{pid}-{counter}")
}

fn is_opencode_url(base_url: &str) -> bool {
    base_url.to_ascii_lowercase().contains("opencode.ai")
}

fn needs_opencode_session_header(kind: ProviderKind, base_url: &str) -> bool {
    matches!(kind, ProviderKind::OpenCodeGo | ProviderKind::OpenCode) || is_opencode_url(base_url)
}

pub const DEFAULT_MODELS: &[&str] = &[
    "anthropic/claude-sonnet-4",
    "anthropic/claude-3.7-sonnet",
    "anthropic/claude-3.5-haiku",
    "openai/gpt-4.1",
    "openai/gpt-4o",
    "openai/gpt-4o-mini",
    "google/gemini-2.5-pro",
    "google/gemini-2.5-flash",
    "mistral/mistral-large",
    "mistral/mistral-medium",
    "mistral/codestral",
    "mistral/devstral-small",
    "deepseek/deepseek-r1",
    "xai/grok-3",
];

#[derive(Debug, Clone)]
pub struct OpenAiCompatProvider {
    client: Client,
    api_key: String,
    model: String,
    base_url: String,
    provider_kind: ProviderKind,
    reasoning_effort: ReasoningEffort,
    session_id: String,
}

pub type VercelGatewayProvider = OpenAiCompatProvider;

impl OpenAiCompatProvider {
    pub fn new(api_key: String, model: String, base_url: String) -> Self {
        Self::with_config(
            api_key,
            model,
            base_url,
            ProviderKind::AiGateway,
            ReasoningEffort::default(),
        )
    }

    pub fn with_config(
        api_key: String,
        model: String,
        base_url: String,
        provider_kind: ProviderKind,
        reasoning_effort: ReasoningEffort,
    ) -> Self {
        Self {
            client: Client::new(),
            api_key,
            model,
            base_url: base_url.trim_end_matches('/').to_string(),
            provider_kind,
            reasoning_effort,
            session_id: generate_session_id(),
        }
    }

    pub fn from_env() -> Result<Self> {
        let api_key = env::var(API_KEY_ENV)
            .with_context(|| format!("{API_KEY_ENV} is not set"))?;
        if api_key.trim().is_empty() {
            return Err(anyhow!("{API_KEY_ENV} is empty"));
        }

        let model = env::var(MODEL_ENV)
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_MODEL.to_string());

        let base_url = env::var("AI_GATEWAY_BASE_URL")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .unwrap_or_else(|| DEFAULT_BASE_URL.to_string());

        Ok(Self::new(api_key, model, base_url))
    }

    pub fn with_model(mut self, model: String) -> Self {
        self.model = model;
        self
    }

    pub fn with_reasoning_effort(mut self, effort: ReasoningEffort) -> Self {
        self.reasoning_effort = effort;
        self
    }
}

#[derive(Serialize)]
struct ChatCompletionRequest<'a> {
    model: &'a str,
    messages: &'a [Message],
    #[serde(skip_serializing_if = "Option::is_none")]
    tools: Option<Vec<WireToolDefinition<'a>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parallel_tool_calls: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning_effort: Option<&'a str>,
    stream: bool,
    stream_options: StreamOptions,
}

#[derive(Serialize)]
struct WireToolDefinition<'a> {
    #[serde(rename = "type")]
    kind: &'static str,
    function: WireFunctionDefinition<'a>,
}

#[derive(Serialize)]
struct WireFunctionDefinition<'a> {
    name: &'a str,
    description: &'a str,
    parameters: &'a serde_json::Value,
}

impl<'a> WireToolDefinition<'a> {
    fn from_tools(tools: &'a [ToolDefinition]) -> Option<Vec<Self>> {
        if tools.is_empty() {
            return None;
        }
        Some(
            tools
                .iter()
                .map(|t| Self {
                    kind: "function",
                    function: WireFunctionDefinition {
                        name: &t.name,
                        description: &t.description,
                        parameters: &t.parameters,
                    },
                })
                .collect(),
        )
    }
}

#[derive(Serialize)]
struct StreamOptions {
    include_usage: bool,
}

#[derive(Deserialize)]
struct StreamChunk {
    id: Option<String>,
    #[serde(default)]
    choices: Vec<StreamChoice>,
    usage: Option<WireTokenUsage>,
}

#[derive(Deserialize)]
struct WireTokenUsage {
    #[serde(default)]
    prompt_tokens: u64,
    #[serde(default)]
    completion_tokens: u64,
    #[serde(default)]
    total_tokens: u64,
    #[serde(default)]
    prompt_tokens_details: Option<WirePromptTokensDetails>,
}

#[derive(Deserialize)]
struct WirePromptTokensDetails {
    #[serde(default)]
    cached_tokens: u64,
}

impl From<WireTokenUsage> for TokenUsage {
    fn from(w: WireTokenUsage) -> Self {
        let cached_tokens = w
            .prompt_tokens_details
            .map(|d| d.cached_tokens)
            .unwrap_or(0);
        Self {
            prompt_tokens: w.prompt_tokens,
            completion_tokens: w.completion_tokens,
            total_tokens: w.total_tokens,
            cached_tokens,
        }
    }
}

#[derive(Deserialize)]
struct StreamChoice {
    delta: Option<StreamDelta>,
    finish_reason: Option<String>,
}

#[derive(Deserialize)]
struct StreamDelta {
    content: Option<String>,
    reasoning: Option<String>,
    reasoning_content: Option<String>,
    #[serde(default)]
    tool_calls: Vec<StreamToolCallDelta>,
}

#[derive(Deserialize)]
struct StreamToolCallDelta {
    index: usize,
    id: Option<String>,
    function: Option<StreamFunctionDelta>,
}

#[derive(Deserialize)]
struct StreamFunctionDelta {
    name: Option<String>,
    arguments: Option<String>,
}

#[derive(Deserialize)]
struct GenerationResponse {
    data: Option<GenerationData>,
}

#[derive(Deserialize)]
struct GenerationData {
    total_cost: Option<f64>,
    #[serde(alias = "tokens_prompt")]
    prompt_tokens: Option<u64>,
    #[serde(alias = "tokens_completion")]
    completion_tokens: Option<u64>,
}

#[derive(Deserialize)]
struct ModelsResponse {
    #[serde(default)]
    data: Vec<ModelEntry>,
}

#[derive(Deserialize)]
struct ModelEntry {
    id: String,
    #[serde(default)]
    reasoning: Option<serde_json::Value>,
}

fn entry_supports_reasoning(entry: &ModelEntry, id: &str) -> bool {
    if let Some(reasoning) = &entry.reasoning {
        if let Some(flag) = reasoning.as_bool() {
            return flag;
        }
        if let Some(flag) = reasoning.get("supported").and_then(serde_json::Value::as_bool) {
            return flag;
        }
    }
    model_supports_reasoning(id)
}

/// Parses an OpenAI-compatible `/v1/models` JSON response into sorted, deduplicated `ModelInfo` entries,
/// inspecting `reasoning` / `reasoning.supported` when provided.
pub fn parse_models_info_response(body: &str) -> Result<Vec<ModelInfo>> {
    let parsed: ModelsResponse = serde_json::from_str(body)
        .context("failed to parse models list response JSON")?;

    let mut entries: Vec<ModelInfo> = parsed
        .data
        .into_iter()
        .filter_map(|entry| {
            let id = entry.id.trim().to_string();
            if id.is_empty() {
                return None;
            }
            let supports_reasoning = entry_supports_reasoning(&entry, &id);
            Some(ModelInfo {
                id,
                supports_reasoning,
            })
        })
        .collect();
    entries.sort_by(|a, b| a.id.cmp(&b.id));
    entries.dedup_by(|a, b| a.id == b.id);
    Ok(entries)
}

/// Parses an OpenAI-compatible `/v1/models` JSON response into a sorted, deduplicated list of IDs.
pub fn parse_models_response(body: &str) -> Result<Vec<String>> {
    Ok(parse_models_info_response(body)?
        .into_iter()
        .map(|m| m.id)
        .collect())
}

fn truncate_error_body(body: &str) -> String {
    let trimmed = body.trim();
    let mut chars = trimmed.chars();
    let prefix: String = chars.by_ref().take(MAX_ERROR_BODY_CHARS).collect();
    if chars.next().is_some() {
        format!("{prefix}...")
    } else {
        prefix
    }
}

/// Fetches the live model catalog from an OpenAI-compatible `/models` endpoint.
///
/// Vercel AI Gateway's `/v1/models` endpoint is public, so `api_key` is optional;
/// when provided and non-empty, it is sent as a bearer token. If the authenticated
/// request returns HTTP 401 Unauthorized, it retries once without the `Authorization` header.
pub async fn fetch_gateway_models(base_url: &str, api_key: Option<&str>) -> Result<Vec<String>> {
    let url = format!("{}/models", base_url.trim_end_matches('/'));
    let client = Client::new();
    let trimmed_key = api_key.map(str::trim).filter(|k| !k.is_empty());
    let mut request = client.get(&url).timeout(LIST_MODELS_TIMEOUT);
    if let Some(key) = trimmed_key {
        request = request.bearer_auth(key);
    }
    let opencode_session = is_opencode_url(base_url).then(generate_session_id);
    if let Some(session_id) = &opencode_session {
        request = request.header(OPENCODE_SESSION_HEADER, session_id);
    }

    let mut response = request
        .send()
        .await
        .with_context(|| format!("failed to connect to {url}"))?;

    if trimmed_key.is_some() && response.status() == reqwest::StatusCode::UNAUTHORIZED {
        let mut retry = client.get(&url).timeout(LIST_MODELS_TIMEOUT);
        if let Some(session_id) = &opencode_session {
            retry = retry.header(OPENCODE_SESSION_HEADER, session_id);
        }
        response = retry
            .send()
            .await
            .with_context(|| format!("failed to connect to {url}"))?;
    }

    let status = response.status();
    if !status.is_success() {
        let error_body = response.text().await.unwrap_or_default();
        let snippet = truncate_error_body(&error_body);
        return if snippet.is_empty() {
            Err(anyhow!("HTTP {status} from {url}"))
        } else {
            Err(anyhow!("HTTP {status} from {url}: {snippet}"))
        };
    }

    let body = response
        .text()
        .await
        .with_context(|| format!("failed to read models response from {url}"))?;

    let models = parse_models_response(&body)?;
    if models.is_empty() {
        return Err(anyhow!("empty models list returned by {url}"));
    }
    Ok(models)
}

/// Parses a single SSE `data:` payload into zero or more `StreamEvent`s.
pub fn parse_sse_data(data: &str, emitted_gen_id: &mut bool) -> Result<Vec<StreamEvent>> {
    let trimmed = data.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    if trimmed == "[DONE]" {
        return Ok(vec![StreamEvent::Done]);
    }

    let chunk: StreamChunk = serde_json::from_str(trimmed)
        .with_context(|| format!("failed to parse SSE chunk JSON: {trimmed}"))?;

    let mut events = Vec::new();

    if !*emitted_gen_id
        && let Some(id) = chunk.id.filter(|s| !s.is_empty())
    {
        *emitted_gen_id = true;
        events.push(StreamEvent::GenerationId(id));
    }

    if let Some(choice) = chunk.choices.first() {
        if let Some(delta) = choice.delta.as_ref() {
            let reasoning = delta.reasoning.as_deref().filter(|text| !text.is_empty());
            if let Some(text) = reasoning {
                events.push(StreamEvent::ReasoningDelta(text.to_string()));
            }
            if let Some(text) = delta
                .reasoning_content
                .as_deref()
                .filter(|text| !text.is_empty() && Some(*text) != reasoning)
            {
                events.push(StreamEvent::ReasoningDelta(text.to_string()));
            }

            if let Some(content) = delta.content.as_deref().filter(|text| !text.is_empty()) {
                events.push(StreamEvent::TextDelta(content.to_string()));
            }

            for tc in &delta.tool_calls {
                events.push(StreamEvent::ToolCallDelta(ToolCallDelta {
                    index: tc.index,
                    id: tc.id.clone(),
                    name: tc.function.as_ref().and_then(|f| f.name.clone()),
                    arguments_delta: tc.function.as_ref().and_then(|f| f.arguments.clone()),
                }));
            }
        }

        if let Some(reason) = choice
            .finish_reason
            .as_deref()
            .filter(|r| !r.is_empty())
        {
            events.push(StreamEvent::FinishReason(FinishReason::from(reason)));
        }
    }

    if let Some(usage) = chunk.usage {
        events.push(StreamEvent::Usage(usage.into()));
    }

    Ok(events)
}

#[async_trait]
impl LlmProvider for OpenAiCompatProvider {
    fn model(&self) -> &str {
        &self.model
    }

    fn provider_kind(&self) -> ProviderKind {
        self.provider_kind
    }

    fn reasoning_effort(&self) -> ReasoningEffort {
        self.reasoning_effort
    }

    async fn stream_chat(
        &self,
        messages: Vec<Message>,
        tools: &[ToolDefinition],
    ) -> Result<EventStream> {
        let url = format!("{}/chat/completions", self.base_url);
        let reasoning_effort = (self.reasoning_effort != ReasoningEffort::Off
            && model_supports_reasoning(&self.model))
        .then(|| self.reasoning_effort.as_str());
        let wire_tools = WireToolDefinition::from_tools(tools);
        let parallel_tool_calls = wire_tools.is_some().then_some(true);
        let body = ChatCompletionRequest {
            model: &self.model,
            messages: &messages,
            tools: wire_tools,
            parallel_tool_calls,
            reasoning_effort,
            stream: true,
            stream_options: StreamOptions {
                include_usage: true,
            },
        };

        let mut request = self.client.post(&url).json(&body);
        if !self.api_key.trim().is_empty() {
            request = request.bearer_auth(&self.api_key);
        }
        if needs_opencode_session_header(self.provider_kind, &self.base_url) {
            request = request.header(OPENCODE_SESSION_HEADER, &self.session_id);
        }

        let response = request
            .send()
            .await
            .with_context(|| format!("failed to connect to {url}"))?;

        let status = response.status();
        if !status.is_success() {
            let error_body = response.text().await.unwrap_or_default();
            return Err(anyhow!(
                "{} request failed with HTTP {status}: {error_body}",
                self.provider_kind.display_name()
            ));
        }

        let sse_stream = response.bytes_stream().eventsource();
        let event_stream = stream::unfold(
            (sse_stream, false, false),
            |(mut sse, mut emitted_gen_id, mut done)| async move {
                use futures::StreamExt;

                if done {
                    return None;
                }

                loop {
                    match sse.next().await {
                        Some(Ok(event)) => match parse_sse_data(&event.data, &mut emitted_gen_id) {
                            Ok(events) if events.is_empty() => continue,
                            Ok(events) => {
                                if events.iter().any(|e| matches!(e, StreamEvent::Done)) {
                                    done = true;
                                }
                                let results: Vec<Result<StreamEvent>> =
                                    events.into_iter().map(Ok).collect();
                                return Some((results, (sse, emitted_gen_id, done)));
                            }
                            Err(err) => {
                                done = true;
                                return Some((vec![Err(err)], (sse, emitted_gen_id, done)));
                            }
                        },
                        Some(Err(err)) => {
                            done = true;
                            return Some((
                                vec![Err(anyhow!("SSE stream error: {err}"))],
                                (sse, emitted_gen_id, done),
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
        let key = (!self.api_key.trim().is_empty()).then_some(self.api_key.as_str());
        fetch_gateway_models(&self.base_url, key).await
    }

    async fn fetch_generation_stats(&self, generation_id: &str) -> Result<Option<GenerationStats>> {
        if !self.provider_kind.supports_generation_stats() {
            return Ok(None);
        }
        let url = format!("{}/generation", self.base_url);
        let mut request = self.client.get(&url).query(&[("id", generation_id)]);
        if !self.api_key.trim().is_empty() {
            request = request.bearer_auth(&self.api_key);
        }
        let response = request.send().await;

        let Ok(response) = response else {
            return Ok(None);
        };
        if !response.status().is_success() {
            return Ok(None);
        }

        let Ok(parsed) = response.json::<GenerationResponse>().await else {
            return Ok(None);
        };

        Ok(parsed.data.map(|d| GenerationStats {
            total_cost: d.total_cost,
            prompt_tokens: d.prompt_tokens,
            completion_tokens: d.completion_tokens,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_text_delta_and_generation_id_once() {
        let mut emitted_id = false;
        let chunk1 = r#"{"id":"gen_123","choices":[{"delta":{"content":"Hello"}}]}"#;
        let chunk2 = r#"{"id":"gen_123","choices":[{"delta":{"content":" world"}}]}"#;

        let ev1 = parse_sse_data(chunk1, &mut emitted_id).unwrap();
        assert_eq!(
            ev1,
            vec![
                StreamEvent::GenerationId("gen_123".into()),
                StreamEvent::TextDelta("Hello".into()),
            ]
        );
        assert!(emitted_id);

        let ev2 = parse_sse_data(chunk2, &mut emitted_id).unwrap();
        assert_eq!(ev2, vec![StreamEvent::TextDelta(" world".into())]);
    }

    #[test]
    fn parses_usage_chunk() {
        let mut emitted_id = true;
        let chunk = r#"{"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":34,"total_tokens":46}}"#;

        let events = parse_sse_data(chunk, &mut emitted_id).unwrap();
        assert_eq!(
            events,
            vec![StreamEvent::Usage(TokenUsage {
                prompt_tokens: 12,
                completion_tokens: 34,
                total_tokens: 46,
                cached_tokens: 0,
            })]
        );
    }

    #[test]
    fn parses_usage_chunk_with_cached_tokens() {
        let mut emitted_id = true;
        let chunk = r#"{"choices":[],"usage":{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120,"prompt_tokens_details":{"cached_tokens":64}}}"#;

        let events = parse_sse_data(chunk, &mut emitted_id).unwrap();
        assert_eq!(
            events,
            vec![StreamEvent::Usage(TokenUsage {
                prompt_tokens: 100,
                completion_tokens: 20,
                total_tokens: 120,
                cached_tokens: 64,
            })]
        );
    }

    #[test]
    fn parses_done_sentinel() {
        let mut emitted_id = true;
        let events = parse_sse_data("[DONE]", &mut emitted_id).unwrap();
        assert_eq!(events, vec![StreamEvent::Done]);
    }

    #[test]
    fn ignores_empty_delta_and_blank_data() {
        let mut emitted_id = true;
        assert!(parse_sse_data("   ", &mut emitted_id).unwrap().is_empty());

        let chunk = r#"{"choices":[{"delta":{"role":"assistant","content":""}}]}"#;
        assert!(parse_sse_data(chunk, &mut emitted_id).unwrap().is_empty());
    }

    #[test]
    fn parses_combined_chunk_with_id_delta_and_usage() {
        let mut emitted_id = false;
        let chunk = r#"{"id":"gen_9","choices":[{"delta":{"content":"ok"}}],"usage":{"prompt_tokens":5,"completion_tokens":1,"total_tokens":6}}"#;

        let events = parse_sse_data(chunk, &mut emitted_id).unwrap();
        assert_eq!(
            events,
            vec![
                StreamEvent::GenerationId("gen_9".into()),
                StreamEvent::TextDelta("ok".into()),
                StreamEvent::Usage(TokenUsage {
                    prompt_tokens: 5,
                    completion_tokens: 1,
                    total_tokens: 6,
                    cached_tokens: 0,
                }),
            ]
        );
    }

    #[test]
    fn chat_role_serializes_lowercase() {
        assert_eq!(
            serde_json::to_string(&Message::system("s")).unwrap(),
            r#"{"role":"system","content":"s"}"#
        );
        assert_eq!(
            serde_json::to_string(&Message::user("u")).unwrap(),
            r#"{"role":"user","content":"u"}"#
        );
        assert_eq!(
            serde_json::to_string(&Message::assistant("a")).unwrap(),
            r#"{"role":"assistant","content":"a"}"#
        );
    }

    #[test]
    fn parses_streamed_tool_call_deltas_and_finish_reason() {
        let mut emitted_id = false;
        let chunk1 = r#"{"id":"gen_tc","choices":[{"delta":{"role":"assistant","tool_calls":[{"index":0,"id":"call_1","type":"function","function":{"name":"read_file","arguments":"{\"path\":"}}]}}]}"#;
        let chunk2 = r#"{"id":"gen_tc","choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\"src/lib.rs\"}"}}]}}]}"#;
        let chunk3 = r#"{"id":"gen_tc","choices":[{"delta":{},"finish_reason":"tool_calls"}]}"#;

        let ev1 = parse_sse_data(chunk1, &mut emitted_id).unwrap();
        assert_eq!(
            ev1,
            vec![
                StreamEvent::GenerationId("gen_tc".into()),
                StreamEvent::ToolCallDelta(ToolCallDelta {
                    index: 0,
                    id: Some("call_1".into()),
                    name: Some("read_file".into()),
                    arguments_delta: Some(r#"{"path":"#.into()),
                }),
            ]
        );

        let ev2 = parse_sse_data(chunk2, &mut emitted_id).unwrap();
        assert_eq!(
            ev2,
            vec![StreamEvent::ToolCallDelta(ToolCallDelta {
                index: 0,
                id: None,
                name: None,
                arguments_delta: Some(r#""src/lib.rs"}"#.into()),
            })]
        );

        let ev3 = parse_sse_data(chunk3, &mut emitted_id).unwrap();
        assert_eq!(ev3, vec![StreamEvent::FinishReason(FinishReason::ToolCalls)]);
    }

    #[test]
    fn serializes_tool_messages_and_request_tools() {
        use crate::ai::types::ToolCall;

        let assistant_msg = Message::assistant_with_tool_calls(
            None,
            vec![ToolCall {
                id: "call_1".into(),
                name: "ping".into(),
                arguments: "{}".into(),
            }],
        );
        let serialized_assistant = serde_json::to_string(&assistant_msg).unwrap();
        assert_eq!(
            serialized_assistant,
            r#"{"role":"assistant","tool_calls":[{"id":"call_1","type":"function","function":{"name":"ping","arguments":"{}"}}]}"#
        );

        let tool_msg = Message::tool_result("call_1".into(), "ping".into(), "pong".into());
        assert_eq!(
            serde_json::to_string(&tool_msg).unwrap(),
            r#"{"role":"tool","content":"pong","tool_call_id":"call_1","name":"ping"}"#
        );

        let req_without_tools = ChatCompletionRequest {
            model: "test",
            messages: &[],
            tools: WireToolDefinition::from_tools(&[]),
            parallel_tool_calls: None,
            reasoning_effort: None,
            stream: true,
            stream_options: StreamOptions {
                include_usage: true,
            },
        };
        let without_json = serde_json::to_value(&req_without_tools).unwrap();
        assert!(without_json.get("tools").is_none());
        assert!(without_json.get("parallel_tool_calls").is_none());
        assert!(without_json.get("reasoning_effort").is_none());

        let defs = vec![ToolDefinition {
            name: "ping".into(),
            description: "Ping tool".into(),
            parameters: serde_json::json!({"type": "object", "properties": {}}),
        }];
        let wire_tools = WireToolDefinition::from_tools(&defs);
        let req_with_tools = ChatCompletionRequest {
            model: "test",
            messages: &[],
            parallel_tool_calls: wire_tools.is_some().then_some(true),
            tools: wire_tools,
            reasoning_effort: Some("high"),
            stream: true,
            stream_options: StreamOptions {
                include_usage: true,
            },
        };
        let with_json = serde_json::to_value(&req_with_tools).unwrap();
        assert_eq!(with_json["tools"][0]["type"], "function");
        assert_eq!(with_json["tools"][0]["function"]["name"], "ping");
        assert_eq!(with_json["parallel_tool_calls"], true);
        assert_eq!(with_json["reasoning_effort"], "high");
    }

    #[test]
    fn reasoning_content_round_trips_and_defaults_to_none() {
        use crate::ai::types::ToolCall;

        let msg = Message::assistant_with_tool_calls(
            Some("Checking.".into()),
            vec![ToolCall {
                id: "call_r".into(),
                name: "read_file".into(),
                arguments: r#"{"path":"a.rs"}"#.into(),
            }],
        )
        .with_reasoning_content(Some("Let me inspect a.rs first.".into()));

        let json_str = serde_json::to_string(&msg).unwrap();
        let val: serde_json::Value = serde_json::from_str(&json_str).unwrap();
        assert_eq!(val["reasoning_content"], "Let me inspect a.rs first.");

        let round_tripped: Message = serde_json::from_str(&json_str).unwrap();
        assert_eq!(round_tripped, msg);

        // Without reasoning_content: omitted on serialize, defaults to None on deserialize.
        let plain = Message::assistant("done");
        let plain_json = serde_json::to_string(&plain).unwrap();
        assert!(!plain_json.contains("reasoning_content"));
        let decoded: Message = serde_json::from_str(r#"{"role":"assistant","content":"hi"}"#).unwrap();
        assert_eq!(decoded.reasoning_content, None);
    }

    #[test]
    fn parses_models_list_sorted_and_deduped() {
        let payload = r#"{
            "data": [
                {"id": "openai/gpt-4o"},
                {"id": "anthropic/claude-sonnet-4"},
                {"id": "   "},
                {"id": "openai/gpt-4o"},
                {"id": " google/gemini-2.5-pro "}
            ]
        }"#;

        let models = parse_models_response(payload).unwrap();
        assert_eq!(
            models,
            vec![
                "anthropic/claude-sonnet-4".to_string(),
                "google/gemini-2.5-pro".to_string(),
                "openai/gpt-4o".to_string(),
            ]
        );
    }

    #[test]
    fn parses_vercel_augmented_models_json() {
        let payload = r#"{
            "object": "list",
            "data": [
                {
                    "id": "mistral/mistral-large-latest",
                    "object": "model",
                    "created": 1730000000,
                    "owned_by": "mistral",
                    "context_window": 131072,
                    "max_tokens": 16384,
                    "pricing": { "input": "0.000002", "output": "0.000006" },
                    "modalities": { "input": ["text"], "output": ["text"] },
                    "reasoning": false
                },
                {
                    "id": "anthropic/claude-sonnet-4",
                    "object": "model",
                    "created": 1747000000,
                    "owned_by": "anthropic",
                    "context_window": 200000,
                    "pricing": { "input": "0.000003", "output": "0.000015" },
                    "modalities": { "input": ["text", "image"], "output": ["text"] },
                    "reasoning": true
                }
            ]
        }"#;

        let models = parse_models_response(payload).unwrap();
        assert_eq!(
            models,
            vec![
                "anthropic/claude-sonnet-4".to_string(),
                "mistral/mistral-large-latest".to_string(),
            ]
        );

        let info = parse_models_info_response(payload).unwrap();
        assert_eq!(
            info,
            vec![
                ModelInfo {
                    id: "anthropic/claude-sonnet-4".into(),
                    supports_reasoning: true,
                },
                ModelInfo {
                    id: "mistral/mistral-large-latest".into(),
                    supports_reasoning: false,
                },
            ]
        );

        let nested = r#"{"data":[{"id":"custom/model-x","reasoning":{"supported":true}}]}"#;
        let nested_info = parse_models_info_response(nested).unwrap();
        assert!(nested_info[0].supports_reasoning);
    }

    #[test]
    fn truncate_error_body_preserves_utf8_boundaries() {
        assert_eq!(truncate_error_body("  short error  "), "short error");
        let long = "é".repeat(MAX_ERROR_BODY_CHARS + 10);
        let truncated = truncate_error_body(&long);
        assert!(truncated.ends_with("..."));
        assert_eq!(truncated.chars().count(), MAX_ERROR_BODY_CHARS + 3);
    }

    #[test]
    fn parses_reasoning_and_reasoning_content_deltas() {
        let mut emitted_id = false;
        let chunk_reasoning =
            r#"{"id":"gen_r","choices":[{"delta":{"reasoning":"Let me think..."}}]}"#;
        let chunk_reasoning_content =
            r#"{"id":"gen_r","choices":[{"delta":{"reasoning_content":" Step 2."}}]}"#;
        let chunk_duplicate = r#"{"id":"gen_r","choices":[{"delta":{"reasoning":"dup","reasoning_content":"dup"}}]}"#;
        let chunk_empty =
            r#"{"id":"gen_r","choices":[{"delta":{"reasoning":"","reasoning_content":""}}]}"#;

        let ev1 = parse_sse_data(chunk_reasoning, &mut emitted_id).unwrap();
        assert_eq!(
            ev1,
            vec![
                StreamEvent::GenerationId("gen_r".into()),
                StreamEvent::ReasoningDelta("Let me think...".into()),
            ]
        );

        let ev2 = parse_sse_data(chunk_reasoning_content, &mut emitted_id).unwrap();
        assert_eq!(ev2, vec![StreamEvent::ReasoningDelta(" Step 2.".into())]);

        let ev3 = parse_sse_data(chunk_duplicate, &mut emitted_id).unwrap();
        assert_eq!(ev3, vec![StreamEvent::ReasoningDelta("dup".into())]);

        let ev4 = parse_sse_data(chunk_empty, &mut emitted_id).unwrap();
        assert!(ev4.is_empty());
    }

    #[test]
    fn generate_session_id_is_non_empty_and_unique() {
        let first = generate_session_id();
        let second = generate_session_id();
        assert!(!first.is_empty());
        assert!(!second.is_empty());
        assert!(first.starts_with("ruy-"));
        assert!(second.starts_with("ruy-"));
        assert_ne!(first, second);
    }

    #[test]
    fn opencode_session_header_detection() {
        assert!(needs_opencode_session_header(
            ProviderKind::OpenCodeGo,
            "https://custom.example.com/v1"
        ));
        assert!(needs_opencode_session_header(
            ProviderKind::OpenCode,
            "https://custom.example.com/v1"
        ));
        assert!(needs_opencode_session_header(
            ProviderKind::OpenAi,
            "https://opencode.ai/zen/go/v1"
        ));
        assert!(needs_opencode_session_header(
            ProviderKind::AiGateway,
            "https://OPENCODE.AI/zen/v1"
        ));

        assert!(!needs_opencode_session_header(
            ProviderKind::OpenAi,
            "https://api.openai.com/v1"
        ));
        assert!(!needs_opencode_session_header(
            ProviderKind::Mistral,
            "https://api.mistral.ai/v1"
        ));
        assert!(!needs_opencode_session_header(
            ProviderKind::AiGateway,
            "https://ai-gateway.vercel.sh/v1"
        ));
        assert!(!needs_opencode_session_header(
            ProviderKind::Ollama,
            "http://localhost:11434/v1"
        ));
    }
}
