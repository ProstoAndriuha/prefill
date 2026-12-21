use std::sync::Arc;

use anyhow::Result;
use async_trait::async_trait;
use futures::StreamExt;

use crate::ai::{ChatRole, LlmProvider, Message, StreamEvent};

const SUMMARY_SYSTEM_PROMPT: &str = "\
You are summarizing a coding-agent conversation history so work can continue seamlessly. \
Write a concise, factual summary preserving: (1) user goals, (2) key decisions and findings, \
(3) files inspected or modified, and (4) remaining tasks or open issues. Do not invent details.";

const MAX_TRANSCRIPT_MSG_CHARS: usize = 1200;
const MAX_EXTRACTIVE_ITEM_CHARS: usize = 200;

/// Fast character-based token estimate (~4 chars/token, minimum 1 for non-empty strings).
pub fn estimate_tokens_str(s: &str) -> u64 {
    if s.is_empty() {
        0
    } else {
        (s.chars().count() as u64).div_ceil(4)
    }
}

/// Estimates token usage for a single chat message.
pub fn estimate_message_tokens(msg: &Message) -> u64 {
    let mut tokens: u64 = 4;
    if let Some(content) = &msg.content {
        tokens += estimate_tokens_str(content);
    }
    for call in &msg.tool_calls {
        tokens += estimate_tokens_str(&call.name);
        tokens += estimate_tokens_str(&call.arguments);
    }
    if let Some(name) = &msg.name {
        tokens += estimate_tokens_str(name);
    }
    tokens
}

/// Estimates total token usage across a slice of chat messages.
pub fn estimate_history_tokens(messages: &[Message]) -> u64 {
    messages.iter().map(estimate_message_tokens).sum()
}

/// Returns the nominal context window size (in tokens) for a model identifier.
pub fn context_window_for_model(model: &str) -> u64 {
    let lower = model.to_ascii_lowercase();
    if lower.contains("claude") {
        200_000
    } else if lower.contains("gemini-2.5") || lower.contains("gemini") || lower.contains("gpt-4.1")
    {
        1_000_000
    } else {
        // gpt-4o, mistral, deepseek, grok, and unknown models default to 128k.
        128_000
    }
}

/// Configuration controlling automatic and manual history compaction.
#[derive(Debug, Clone)]
pub struct CompactionConfig {
    /// Fraction of the context window that triggers auto-compaction (0.0..=1.0).
    pub auto_compact_threshold: f64,
    /// Minimum number of trailing messages preserved verbatim during compaction.
    pub keep_recent_messages: usize,
    /// Optional explicit context window override; otherwise inferred from provider model.
    pub context_window_override: Option<u64>,
}

impl Default for CompactionConfig {
    fn default() -> Self {
        Self {
            auto_compact_threshold: 0.80,
            keep_recent_messages: 6,
            context_window_override: None,
        }
    }
}

impl CompactionConfig {
    /// Resolves the active context window size for the given model name.
    pub fn context_window(&self, model: &str) -> u64 {
        self.context_window_override
            .unwrap_or_else(|| context_window_for_model(model))
    }
}

/// Summary statistics returned after a successful compaction pass.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompactionSummary {
    pub before_messages: usize,
    pub after_messages: usize,
    pub before_tokens: u64,
    pub after_tokens: u64,
    pub summary_text: String,
}

/// Lifecycle hook invoked when conversation history is compacted.
/// Returning `Some(custom)` replaces the generated summary text.
#[async_trait]
pub trait CompactionHook: Send + Sync {
    async fn on_compact(&self, compacted_messages: &[Message], summary: &str) -> Option<String>;
}

/// Compacts older messages in `history` into a single leading summary message while preserving:
/// - the leading `ChatRole::System` message at index 0 (if present),
/// - at least `keep_recent` trailing messages, and
/// - intact `Assistant` tool-call / `Tool` result pairs.
///
/// Returns `Ok(None)` when fewer than 2 messages lie in the compactable middle slice.
pub async fn compact_history(
    provider: &Arc<dyn LlmProvider>,
    history: &mut Vec<Message>,
    keep_recent: usize,
    hook: Option<&Arc<dyn CompactionHook>>,
) -> Result<Option<CompactionSummary>> {
    let start_idx = usize::from(history.first().is_some_and(|m| m.role == ChatRole::System));
    let mut split_idx = history.len().saturating_sub(keep_recent).max(start_idx);

    // Walk backward so we never split a trailing Tool result from its preceding Assistant tool call.
    while split_idx > start_idx
        && history
            .get(split_idx)
            .is_some_and(|m| m.role == ChatRole::Tool)
    {
        split_idx -= 1;
    }

    if split_idx.saturating_sub(start_idx) < 2 {
        return Ok(None);
    }

    let before_messages = history.len();
    let before_tokens = estimate_history_tokens(history);

    let middle = &history[start_idx..split_idx];
    let mut summary = summarize_with_provider(provider, middle).await;

    if let Some(hook) = hook
        && let Some(custom) = hook.on_compact(middle, &summary).await
    {
        summary = custom;
    }

    let summary_msg = Message::system(format!("[Compacted conversation summary]\n{summary}"));
    history.splice(start_idx..split_idx, std::iter::once(summary_msg));

    let after_messages = history.len();
    let after_tokens = estimate_history_tokens(history);

    Ok(Some(CompactionSummary {
        before_messages,
        after_messages,
        before_tokens,
        after_tokens,
        summary_text: summary,
    }))
}

async fn summarize_with_provider(provider: &Arc<dyn LlmProvider>, messages: &[Message]) -> String {
    let transcript = format_transcript_for_summary(messages);
    let prompt = vec![Message::system(SUMMARY_SYSTEM_PROMPT), Message::user(transcript)];

    if let Ok(mut stream) = provider.stream_chat(prompt, &[]).await {
        let mut out = String::new();
        let mut failed = false;
        while let Some(item) = stream.next().await {
            match item {
                Ok(StreamEvent::TextDelta(chunk)) => out.push_str(&chunk),
                Ok(StreamEvent::Done) => break,
                Ok(_) => {}
                Err(_) => {
                    failed = true;
                    break;
                }
            }
        }
        let trimmed = out.trim();
        if !failed && !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }

    extractive_summary(messages)
}

fn format_transcript_for_summary(messages: &[Message]) -> String {
    let mut out = String::from("Summarize the following earlier conversation turns:\n\n");
    for msg in messages {
        let role = role_label(msg.role);
        if let Some(content) = &msg.content
            && !content.trim().is_empty()
        {
            out.push_str(role);
            if let Some(name) = &msg.name {
                out.push('(');
                out.push_str(name);
                out.push(')');
            }
            out.push_str(": ");
            out.push_str(&truncate_chars(content.trim(), MAX_TRANSCRIPT_MSG_CHARS));
            out.push('\n');
        }
        if !msg.tool_calls.is_empty() {
            let names: Vec<&str> = msg.tool_calls.iter().map(|tc| tc.name.as_str()).collect();
            out.push_str(role);
            out.push_str(" tool_calls: ");
            out.push_str(&names.join(", "));
            out.push('\n');
        }
    }
    out
}

fn extractive_summary(messages: &[Message]) -> String {
    let mut lines = Vec::with_capacity(messages.len());
    for msg in messages {
        let role = role_label(msg.role);
        if !msg.tool_calls.is_empty() {
            let names: Vec<&str> = msg.tool_calls.iter().map(|tc| tc.name.as_str()).collect();
            lines.push(format!("- {role} called tools: {}", names.join(", ")));
        }
        if let Some(content) = &msg.content {
            let collapsed = content.split_whitespace().collect::<Vec<_>>().join(" ");
            if !collapsed.is_empty() {
                let prefix = match &msg.name {
                    Some(name) => format!("{role}({name})"),
                    None => role.to_string(),
                };
                lines.push(format!(
                    "- {prefix}: {}",
                    truncate_chars(&collapsed, MAX_EXTRACTIVE_ITEM_CHARS)
                ));
            }
        }
    }
    if lines.is_empty() {
        format!("Compacted {} earlier messages.", messages.len())
    } else {
        lines.join("\n")
    }
}

fn role_label(role: ChatRole) -> &'static str {
    match role {
        ChatRole::System => "system",
        ChatRole::User => "user",
        ChatRole::Assistant => "assistant",
        ChatRole::Tool => "tool",
    }
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut chars = s.chars();
    let head: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{head}...")
    } else {
        head
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ai::{ToolCall, ToolDefinition};
    use futures::stream;
    use std::sync::Mutex;

    struct StaticProvider {
        model: String,
        response: Result<String, String>,
    }

    #[async_trait]
    impl LlmProvider for StaticProvider {
        fn model(&self) -> &str {
            &self.model
        }

        async fn stream_chat(
            &self,
            _messages: Vec<Message>,
            _tools: &[ToolDefinition],
        ) -> Result<crate::ai::EventStream> {
            match &self.response {
                Ok(text) => Ok(Box::pin(stream::iter(vec![
                    Ok(StreamEvent::TextDelta(text.clone())),
                    Ok(StreamEvent::Done),
                ]))),
                Err(err) => Err(anyhow::anyhow!("{err}")),
            }
        }
    }

    struct RecordingHook {
        seen_len: Mutex<Option<usize>>,
        seen_summary: Mutex<Option<String>>,
        replacement: Option<String>,
    }

    #[async_trait]
    impl CompactionHook for RecordingHook {
        async fn on_compact(&self, compacted_messages: &[Message], summary: &str) -> Option<String> {
            *self.seen_len.lock().unwrap() = Some(compacted_messages.len());
            *self.seen_summary.lock().unwrap() = Some(summary.to_string());
            self.replacement.clone()
        }
    }

    #[test]
    fn token_estimation_handles_empty_short_and_tool_messages() {
        assert_eq!(estimate_tokens_str(""), 0);
        assert_eq!(estimate_tokens_str("a"), 1);
        assert_eq!(estimate_tokens_str("abcd"), 1);
        assert_eq!(estimate_tokens_str("abcde"), 2);

        let user_msg = Message::user("hello world"); // 11 chars -> 3 tokens + 4 base
        assert_eq!(estimate_message_tokens(&user_msg), 7);

        let tool_call_msg = Message::assistant_with_tool_calls(
            None,
            vec![ToolCall {
                id: "call_1".into(),
                name: "read_file".into(),             // 9 chars -> 3
                arguments: r#"{"path":"a.rs"}"#.into(), // 15 chars -> 4
            }],
        );
        assert_eq!(estimate_message_tokens(&tool_call_msg), 4 + 3 + 4);

        let tool_result_msg =
            Message::tool_result("call_1".into(), "read_file".into(), "12345678".into());
        // 4 base + 2 content + 3 name
        assert_eq!(estimate_message_tokens(&tool_result_msg), 9);

        assert_eq!(
            estimate_history_tokens(&[user_msg, tool_call_msg, tool_result_msg]),
            7 + 11 + 9
        );
    }

    #[test]
    fn context_window_lookup_matches_expected_families() {
        assert_eq!(context_window_for_model("anthropic/claude-sonnet-4"), 200_000);
        assert_eq!(context_window_for_model("google/gemini-2.5-pro"), 1_000_000);
        assert_eq!(context_window_for_model("google/gemini-flash"), 1_000_000);
        assert_eq!(context_window_for_model("openai/gpt-4.1"), 1_000_000);
        assert_eq!(context_window_for_model("openai/gpt-4o"), 128_000);
        assert_eq!(context_window_for_model("mistral/mistral-large"), 128_000);
        assert_eq!(context_window_for_model("deepseek/deepseek-r1"), 128_000);
        assert_eq!(context_window_for_model("xai/grok-3"), 128_000);
        assert_eq!(context_window_for_model("unknown/custom"), 128_000);
    }

    #[tokio::test]
    async fn compacts_long_history_preserving_system_and_recent_messages() {
        let provider: Arc<dyn LlmProvider> = Arc::new(StaticProvider {
            model: "anthropic/claude-sonnet-4".into(),
            response: Ok("Summary of earlier work.".into()),
        });

        let mut history = vec![
            Message::system("System prompt"),
            Message::user("old user 1".repeat(20)),
            Message::assistant("old assistant 1".repeat(20)),
            Message::user("old user 2".repeat(20)),
            Message::assistant("old assistant 2".repeat(20)),
            Message::user("recent user"),
            Message::assistant("recent assistant"),
        ];

        let summary = compact_history(&provider, &mut history, 2, None)
            .await
            .unwrap()
            .expect("should compact");

        assert_eq!(summary.before_messages, 7);
        assert_eq!(summary.after_messages, 4);
        assert!(summary.after_tokens < summary.before_tokens);
        assert_eq!(summary.summary_text, "Summary of earlier work.");

        assert_eq!(history[0].role, ChatRole::System);
        assert_eq!(history[0].content.as_deref(), Some("System prompt"));
        assert_eq!(history[1].role, ChatRole::System);
        assert_eq!(
            history[1].content.as_deref(),
            Some("[Compacted conversation summary]\nSummary of earlier work.")
        );
        assert_eq!(history[2].content.as_deref(), Some("recent user"));
        assert_eq!(history[3].content.as_deref(), Some("recent assistant"));
    }

    #[tokio::test]
    async fn does_not_split_tool_call_and_tool_result_pairs() {
        let provider: Arc<dyn LlmProvider> = Arc::new(StaticProvider {
            model: "openai/gpt-4o".into(),
            response: Err("provider unavailable".into()),
        });

        let call = ToolCall {
            id: "c1".into(),
            name: "read_file".into(),
            arguments: r#"{"path":"lib.rs"}"#.into(),
        };
        let mut history = vec![
            Message::system("sys"),
            Message::user("early 1"),
            Message::assistant("early 2"),
            Message::assistant_with_tool_calls(None, vec![call]),
            Message::tool_result("c1".into(), "read_file".into(), "file contents".into()),
        ];

        // keep_recent = 1 would land directly on the Tool message; compaction must back up
        // to keep the Assistant tool-call message together with its Tool result.
        let summary = compact_history(&provider, &mut history, 1, None)
            .await
            .unwrap()
            .expect("should compact with extractive fallback");

        assert_eq!(summary.before_messages, 5);
        assert_eq!(summary.after_messages, 4);
        assert!(summary.summary_text.contains("early 1"));
        assert!(summary.summary_text.contains("early 2"));

        assert_eq!(history[0].role, ChatRole::System);
        assert_eq!(history[1].role, ChatRole::System);
        assert_eq!(history[2].role, ChatRole::Assistant);
        assert_eq!(history[2].tool_calls.len(), 1);
        assert_eq!(history[3].role, ChatRole::Tool);
    }

    #[tokio::test]
    async fn returns_none_when_fewer_than_two_compactable_messages() {
        let provider: Arc<dyn LlmProvider> = Arc::new(StaticProvider {
            model: "openai/gpt-4o".into(),
            response: Ok("unused".into()),
        });

        let mut history = vec![
            Message::system("sys"),
            Message::user("one"),
            Message::assistant("two"),
            Message::user("three"),
        ];

        let result = compact_history(&provider, &mut history, 2, None)
            .await
            .unwrap();
        assert!(result.is_none());
        assert_eq!(history.len(), 4);
    }

    #[tokio::test]
    async fn invokes_compaction_hook_and_applies_replacement() {
        let provider: Arc<dyn LlmProvider> = Arc::new(StaticProvider {
            model: "anthropic/claude-sonnet-4".into(),
            response: Ok("initial summary".into()),
        });
        let hook: Arc<RecordingHook> = Arc::new(RecordingHook {
            seen_len: Mutex::new(None),
            seen_summary: Mutex::new(None),
            replacement: Some("hook summary".into()),
        });
        let hook_trait: Arc<dyn CompactionHook> = hook.clone();

        let mut history = vec![
            Message::system("sys"),
            Message::user("u1"),
            Message::assistant("a1"),
            Message::user("u2"),
            Message::assistant("a2"),
        ];

        let summary = compact_history(&provider, &mut history, 2, Some(&hook_trait))
            .await
            .unwrap()
            .expect("should compact");

        assert_eq!(*hook.seen_len.lock().unwrap(), Some(2));
        assert_eq!(
            hook.seen_summary.lock().unwrap().as_deref(),
            Some("initial summary")
        );
        assert_eq!(summary.summary_text, "hook summary");
        assert_eq!(
            history[1].content.as_deref(),
            Some("[Compacted conversation summary]\nhook summary")
        );
    }
}
