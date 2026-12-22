use std::pin::Pin;
use std::time::Duration;

use anyhow::Result;
use async_trait::async_trait;
use futures::{stream, Stream};

use crate::ai::providers::ProviderKind;
use crate::ai::types::{
    ChatRole, GenerationStats, Message, ReasoningEffort, StreamEvent, TokenUsage, ToolDefinition,
};

pub type EventStream = Pin<Box<dyn Stream<Item = Result<StreamEvent>> + Send>>;

#[async_trait]
pub trait LlmProvider: Send + Sync {
    fn model(&self) -> &str;

    fn provider_kind(&self) -> ProviderKind {
        ProviderKind::AiGateway
    }

    fn reasoning_effort(&self) -> ReasoningEffort {
        ReasoningEffort::default()
    }

    fn is_mock(&self) -> bool {
        false
    }

    async fn stream_chat(
        &self,
        messages: Vec<Message>,
        tools: &[ToolDefinition],
    ) -> Result<EventStream>;

    async fn list_models(&self) -> Result<Vec<String>> {
        Ok(self
            .provider_kind()
            .default_models()
            .iter()
            .map(|m| (*m).to_string())
            .collect())
    }

    async fn fetch_generation_stats(&self, _generation_id: &str) -> Result<Option<GenerationStats>> {
        Ok(None)
    }
}

/// Offline provider used when no API key is configured and in unit tests.
#[derive(Debug, Clone)]
pub struct MockProvider {
    model: String,
    chunk_delay: Duration,
}

impl Default for MockProvider {
    fn default() -> Self {
        Self {
            model: "mock/echo".into(),
            chunk_delay: Duration::from_millis(60),
        }
    }
}

impl MockProvider {
    pub fn new(model: impl Into<String>, chunk_delay: Duration) -> Self {
        Self {
            model: model.into(),
            chunk_delay,
        }
    }

    pub fn with_model(model: impl Into<String>) -> Self {
        Self {
            model: model.into(),
            chunk_delay: Duration::from_millis(60),
        }
    }
}

#[async_trait]
impl LlmProvider for MockProvider {
    fn model(&self) -> &str {
        &self.model
    }

    fn is_mock(&self) -> bool {
        true
    }

    async fn stream_chat(
        &self,
        messages: Vec<Message>,
        _tools: &[ToolDefinition],
    ) -> Result<EventStream> {
        let prompt = messages
            .iter()
            .rev()
            .find(|m| m.role == ChatRole::User)
            .and_then(|m| m.content.as_deref())
            .unwrap_or("");

        let prompt_tokens = messages
            .iter()
            .filter_map(|m| m.content.as_deref())
            .map(|c| c.split_whitespace().count() as u64)
            .sum::<u64>();

        let reply = format!("Mock ruy streaming response to: {prompt}");
        let words: Vec<String> = reply
            .split_whitespace()
            .enumerate()
            .map(|(idx, word)| {
                if idx == 0 {
                    word.to_string()
                } else {
                    format!(" {word}")
                }
            })
            .collect();

        let completion_tokens = words.len() as u64;
        let delay = self.chunk_delay;

        let s = stream::unfold(
            (words.into_iter(), 0usize),
            move |(mut iter, step)| async move {
                if let Some(chunk) = iter.next() {
                    if !delay.is_zero() {
                        tokio::time::sleep(delay).await;
                    }
                    Some((Ok(StreamEvent::TextDelta(chunk)), (iter, step + 1)))
                } else if step != usize::MAX - 1 {
                    let usage = TokenUsage {
                        prompt_tokens,
                        completion_tokens,
                        total_tokens: prompt_tokens + completion_tokens,
                        cached_tokens: 0,
                    };
                    Some((Ok(StreamEvent::Usage(usage)), (iter, usize::MAX - 1)))
                } else {
                    None
                }
            },
        );

        let done = stream::once(async { Ok(StreamEvent::Done) });
        Ok(Box::pin(futures::StreamExt::chain(s, done)))
    }
}
