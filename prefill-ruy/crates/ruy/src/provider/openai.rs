use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{Value, json};
use tokio::sync::mpsc;

use super::openai_stream::OpenAiStreamDecoder;
use super::sse::SseParser;
use super::{
    ChatRequest, ChatResponse, StreamEvent, emit_events, sanitize_base_url, send_with_retry,
};
use crate::config::SecretString;
use crate::error::RuyError;
use crate::types::{ContentBlock, Message, ReasoningEffort, Role};

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{OpenAiCompatProvider, build_request_body, is_opencode_url};
    use crate::config::SecretString;
    use crate::provider::ChatRequest;
    use crate::types::{ContentBlock, Message, ReasoningEffort, Role};

    #[test]
    fn opencode_url_detection_and_distinct_session_ids() {
        assert!(is_opencode_url("https://opencode.ai/zen/go/v1"));
        assert!(is_opencode_url("https://OPENCODE.AI/zen/v1"));
        assert!(!is_opencode_url("https://api.openai.com/v1"));
        assert!(!is_opencode_url("https://ai-gateway.vercel.sh/v1"));

        let first = OpenAiCompatProvider::new(
            reqwest::Client::new(),
            "https://opencode.ai/zen/go/v1".to_string(),
            "m".to_string(),
            SecretString::new("k"),
        );
        let second = OpenAiCompatProvider::new(
            reqwest::Client::new(),
            "https://opencode.ai/zen/go/v1".to_string(),
            "m".to_string(),
            SecretString::new("k"),
        );
        assert!(first.session_id.starts_with("ruy-"));
        assert!(second.session_id.starts_with("ruy-"));
        assert_ne!(first.session_id, second.session_id);
    }

    #[test]
    fn request_body_maps_tool_calls_results_and_stream_options() {
        let req = ChatRequest {
            system: "sys".to_string(),
            messages: vec![
                Message::user_text("read"),
                Message {
                    role: Role::Assistant,
                    content: vec![
                        ContentBlock::Thinking {
                            thinking: "need to read a".into(),
                        },
                        ContentBlock::Thinking {
                            thinking: "call read_file".into(),
                        },
                        ContentBlock::ToolUse {
                            id: "c1".into(),
                            name: "read_file".into(),
                            input: json!({ "path": "a" }),
                        },
                    ],
                },
                Message {
                    role: Role::User,
                    content: vec![ContentBlock::ToolResult {
                        tool_use_id: "c1".into(),
                        content: "hi".into(),
                        is_error: false,
                    }],
                },
                Message {
                    role: Role::Assistant,
                    content: vec![ContentBlock::Text {
                        text: "done".into(),
                    }],
                },
            ],
            tools: vec![],
            reasoning: ReasoningEffort::High,
            max_tokens: 512,
        };
        let body = build_request_body("gpt-4.1", &req);
        assert_eq!(body["stream_options"]["include_usage"], true);
        assert_eq!(body["reasoning_effort"], "high");
        assert_eq!(body["messages"][0]["role"], "system");
        assert_eq!(body["messages"][2]["role"], "assistant");
        assert_eq!(
            body["messages"][2]["reasoning_content"],
            "need to read a\ncall read_file"
        );
        assert_eq!(
            body["messages"][2]["tool_calls"][0]["function"]["name"],
            "read_file"
        );
        assert_eq!(body["messages"][3]["role"], "tool");
        assert_eq!(body["messages"][3]["tool_call_id"], "c1");
        assert!(body["messages"][4].get("reasoning_content").is_none());
    }
}
mod provider;
pub use provider::*;
mod request;
pub(crate) use request::*;
