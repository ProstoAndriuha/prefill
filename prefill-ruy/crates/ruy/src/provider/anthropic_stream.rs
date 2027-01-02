use std::collections::BTreeMap;

use serde_json::Value;

use super::sse::SseEvent;
use super::{ChatResponse, StopReason, StreamEvent, parse_tool_json, str_at};
use crate::error::RuyError;
use crate::types::{ContentBlock, Message, Role, TokenUsage};

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::AnthropicStreamDecoder;
    use crate::provider::sse::SseEvent;
    use crate::provider::{StopReason, StreamEvent};
    use crate::types::{ContentBlock, TokenUsage};

    fn ev(event: &str, data: &str) -> SseEvent {
        SseEvent {
            event: Some(event.to_string()),
            data: data.to_string(),
        }
    }

    #[test]
    fn decodes_thinking_text_tool_call_and_cache_usage() {
        let mut d = AnthropicStreamDecoder::new();
        let mut emitted = Vec::new();
        let frames = [
            ev(
                "message_start",
                r#"{"message":{"usage":{"input_tokens":12,"cache_read_input_tokens":900,"cache_creation_input_tokens":50}}}"#,
            ),
            ev(
                "content_block_start",
                r#"{"index":0,"content_block":{"type":"thinking","thinking":""}}"#,
            ),
            ev(
                "content_block_delta",
                r#"{"index":0,"delta":{"type":"thinking_delta","thinking":"plan"}}"#,
            ),
            ev("content_block_stop", r#"{"index":0}"#),
            ev(
                "content_block_start",
                r#"{"index":1,"content_block":{"type":"text","text":""}}"#,
            ),
            ev(
                "content_block_delta",
                r#"{"index":1,"delta":{"type":"text_delta","text":"hi"}}"#,
            ),
            ev("content_block_stop", r#"{"index":1}"#),
            ev(
                "content_block_start",
                r#"{"index":2,"content_block":{"type":"tool_use","id":"tu_1","name":"read_file"}}"#,
            ),
            ev(
                "content_block_delta",
                r#"{"index":2,"delta":{"type":"input_json_delta","partial_json":"{\"path\":"}}"#,
            ),
            ev(
                "content_block_delta",
                r#"{"index":2,"delta":{"type":"input_json_delta","partial_json":"\"a.rs\"}"}}"#,
            ),
            ev("content_block_stop", r#"{"index":2}"#),
            ev(
                "message_delta",
                r#"{"delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":33}}"#,
            ),
            ev("message_stop", r#"{}"#),
        ];
        for f in &frames {
            emitted.extend(d.push_event(f).unwrap());
        }
        let resp = d.finish().unwrap();
        assert_eq!(resp.stop_reason, StopReason::ToolUse);
        assert_eq!(
            resp.usage,
            TokenUsage {
                input: 12,
                output: 33,
                cache_read: 900,
                cache_write: 50,
            }
        );
        assert_eq!(resp.message.content.len(), 3);
        assert_eq!(
            resp.message.content[2],
            ContentBlock::ToolUse {
                id: "tu_1".into(),
                name: "read_file".into(),
                input: json!({ "path": "a.rs" }),
            }
        );
        assert!(emitted.contains(&StreamEvent::ThinkingDelta("plan".into())));
        assert!(emitted.contains(&StreamEvent::TextDelta("hi".into())));
        assert!(emitted.contains(&StreamEvent::ToolCallStart {
            id: "tu_1".into(),
            name: "read_file".into(),
        }));
    }

    #[test]
    fn rejects_truncated_eof_bad_json_and_error_event() {
        let mut eof = AnthropicStreamDecoder::new();
        eof.push_event(&ev(
            "content_block_start",
            r#"{"index":0,"content_block":{"type":"tool_use","id":"t","name":"bash"}}"#,
        ))
        .unwrap();
        eof.push_event(&ev(
            "content_block_delta",
            r#"{"index":0,"delta":{"type":"input_json_delta","partial_json":"{\"cmd\":"}}"#,
        ))
        .unwrap();
        assert!(eof.finish().is_err());

        let mut bad = AnthropicStreamDecoder::new();
        bad.push_event(&ev(
            "content_block_start",
            r#"{"index":0,"content_block":{"type":"tool_use","id":"t","name":"bash"}}"#,
        ))
        .unwrap();
        bad.push_event(&ev(
            "content_block_delta",
            r#"{"index":0,"delta":{"type":"input_json_delta","partial_json":"{oops"}}"#,
        ))
        .unwrap();
        assert!(
            bad.push_event(&ev("content_block_stop", r#"{"index":0}"#))
                .is_err()
        );

        let mut err = AnthropicStreamDecoder::new();
        assert!(
            err.push_event(&ev("error", r#"{"error":{"message":"overloaded"}}"#))
                .is_err()
        );
    }
}
mod decoder;
pub(crate) use decoder::*;
mod helpers;
use helpers::*;
