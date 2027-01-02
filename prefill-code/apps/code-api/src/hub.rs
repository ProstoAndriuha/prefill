use std::{collections::{HashMap, VecDeque}, convert::Infallible, sync::Arc, time::Duration};

use axum::{
    extract::{
        ws::{Message, WebSocket},
        Path, Query, State, WebSocketUpgrade,
    },
    http::{header, HeaderMap, StatusCode},
    response::{sse::{Event, KeepAlive, Sse}, IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::sync::{broadcast, mpsc, oneshot, RwLock};
use uuid::Uuid;

use crate::{
    accounts::{db_error, session_user},
    util::ApiError,
    AppState,
};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stream_resume_prefers_last_event_id() {
        assert_eq!(stream_cursor(Some(12), Some("45")), 45);
        assert_eq!(stream_cursor(Some(12), Some("invalid")), 12);
        assert_eq!(stream_cursor(None, None), 0);
        assert_eq!(stream_cursor(Some(-1), None), 0);
    }

    #[tokio::test]
    async fn stream_frames_identify_only_persisted_events() {
        for seq in [0, 42] {
            let event = BroadcastEvent { seq, kind: "text_delta".into(), payload: json!({"text":"hello"}) };
            let frame = sse_event(event).unwrap();
            let stream = futures_util::stream::once(async { Ok::<_, Infallible>(frame) });
            let response = Sse::new(stream).into_response();
            let bytes = axum::body::to_bytes(response.into_body(), 4096).await.unwrap();
            let text = std::str::from_utf8(&bytes).unwrap();
            assert_eq!(text.contains("id:"), seq > 0);
            assert!(text.contains("\"kind\":\"text_delta\""));
        }
    }

    #[test]
    fn replay_batch_respects_row_and_byte_limits() {
        let mut batch = ReplayBatch::default();
        assert!(batch.take().is_none());
        for _ in 0..REPLAY_PAGE_ROWS {
            assert!(!batch.would_overflow("{}"));
            batch.push("{}");
        }
        assert!(batch.would_overflow("{}"));
        let events: Vec<Value> = serde_json::from_str(&batch.take().unwrap()).unwrap();
        assert_eq!(events.len(), REPLAY_PAGE_ROWS);

        let small = format!(r#"{{"text":"{}"}}"#, "x".repeat(REPLAY_FRAME_BYTES - 13));
        batch.push(&small);
        assert!(batch.would_overflow("{}"));
        assert!(batch.take().unwrap().len() <= REPLAY_FRAME_BYTES);

        let large = format!(r#"{{"text":"{}"}}"#, "é".repeat(REPLAY_FRAME_BYTES));
        assert!(!batch.would_overflow(&large));
        batch.push(&large);
        assert!(batch.would_overflow("{}"));
        let events: Vec<Value> = serde_json::from_str(&batch.take().unwrap()).unwrap();
        assert_eq!(events.len(), 1);
    }

    #[test]
    fn replay_batch_preserves_event_objects() {
        let mut batch = ReplayBatch::default();
        let events = [
            json!({"seq": 1, "kind": "user_prompt", "payload": {"text": "hello"}}),
            json!({"seq": 3, "kind": "done", "payload": {}}),
        ];
        for event in &events {
            batch.push(&event.to_string());
        }
        assert_eq!(serde_json::from_str::<Value>(&batch.take().unwrap()).unwrap(), json!(events));
    }

    #[test]
    fn excludes_reasoning_events_from_stream_and_replay() {
        for kind in ["thinking_delta", "thinking", "reasoning_delta", "reasoning", "unknown"] {
            assert!(!browser_safe_event_kind(kind));
        }
        for kind in ["user_prompt", "text_delta", "state_changed", "tool_finished", "done"] {
            assert!(browser_safe_event_kind(kind));
        }
    }

    #[test]
    fn prompt_envelope_is_bound_to_owner_thread_and_request() {
        let vault = crate::vault::VaultKey::ephemeral();
        let owner = Uuid::new_v4();
        let thread = Uuid::new_v4();
        let request = Uuid::new_v4();
        let data = PromptData { thread_id: thread, request_id: request, text: "private prompt".into() };
        let sealed = seal_prompt(&vault, owner, &data).unwrap();
        assert!(!sealed.to_string().contains("private prompt"));
        assert_eq!(open_prompt(&vault, owner, thread, &sealed).unwrap()["text"], "private prompt");
        assert!(open_prompt(&vault, Uuid::new_v4(), thread, &sealed).is_err());
        assert!(open_prompt(&vault, owner, Uuid::new_v4(), &sealed).is_err());
        let mut altered = sealed;
        altered["request_id"] = json!(Uuid::new_v4());
        assert!(open_prompt(&vault, owner, thread, &altered).is_err());
    }

    #[tokio::test]
    async fn runner_ready_requires_an_open_channel() {
        let hub = ThreadHub::default();
        let tid = Uuid::new_v4();
        let other = Uuid::new_v4();
        assert!(!hub.runner_ready(tid).await);
        let (tx, rx) = mpsc::channel(1);
        hub.attach_runner(tid, tx).await;
        assert!(hub.runner_ready(tid).await);
        assert!(!hub.runner_ready(other).await);
        drop(rx);
        assert!(!hub.runner_ready(tid).await);
        let (tx, _rx) = mpsc::channel(1);
        hub.attach_runner(tid, tx).await;
        assert!(hub.runner_ready(tid).await);
        hub.detach_runner(tid).await;
        assert!(!hub.runner_ready(tid).await);
    }

    #[tokio::test]
    async fn hub_broadcasts_and_resolves_rpc() {
        let hub = ThreadHub::default();
        let tid = Uuid::new_v4();
        let mut rx = hub.subscribe(tid).await;
        let (rtx, mut rrx) = mpsc::channel(8);
        hub.attach_runner(tid, rtx).await;

        hub.publish(
            tid,
            BroadcastEvent {
                seq: 1,
                kind: "text_delta".into(),
                payload: json!({"text": "hi"}),
            },
        )
        .await;
        let got = rx.recv().await.unwrap();
        assert_eq!(got.seq, 1);

        let hub_clone = hub.clone();
        let rpc_task = tokio::spawn(async move {
            hub_clone.call_rpc(tid, "git.status", json!({})).await
        });
        let req = rrx.recv().await.unwrap();
        let req_id = req["req_id"].as_str().unwrap().to_string();
        hub.resolve_rpc(
            tid,
            &req_id,
            RpcReply {
                ok: true,
                data: Some(json!({"branch": "main"})),
                error: None,
            },
        )
        .await;
        let res = rpc_task.await.unwrap().unwrap();
        assert_eq!(res["branch"], json!("main"));
    }
}
mod connections;
pub use connections::*;
mod history;
pub use history::*;
mod streaming;
pub use streaming::*;
mod websockets;
pub use websockets::*;
mod prompts;
pub use prompts::*;
