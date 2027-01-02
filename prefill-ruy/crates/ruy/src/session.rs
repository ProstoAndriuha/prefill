use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::metrics::RunMetrics;
use crate::types::Message;

#[cfg(test)]
mod tests {
    use tempfile::tempdir;

    use super::{SessionRecord, SessionStore, list_sessions_in};
    use crate::metrics::RunMetrics;
    use crate::types::{ContentBlock, Message, Role, TokenUsage};

    #[test]
    fn session_store_appends_reloads_and_lists_sessions() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("s-100-1.jsonl");
        let store = SessionStore::open(&path).unwrap();

        let header = SessionRecord::Header {
            version: 2,
            model: "claude-sonnet-4-6".to_string(),
            workspace: "/repo".to_string(),
        };
        let msg = SessionRecord::Message {
            message: Message {
                role: Role::Assistant,
                content: vec![ContentBlock::Text {
                    text: "Done.".to_string(),
                }],
            },
        };
        let metrics = SessionRecord::Metrics {
            metrics: RunMetrics {
                turns: 1,
                total_usage: TokenUsage {
                    input: 100,
                    output: 20,
                    cache_read: 50,
                    cache_write: 0,
                },
                tool_calls: 1,
                tool_errors: 0,
                ttft_ms: Some(90),
                duration_ms: 250,
                compactions: 0,
                stop_reason: "end_turn".to_string(),
            },
        };

        store.append(&header).unwrap();
        store.append(&msg).unwrap();
        store.append(&metrics).unwrap();

        let loaded = SessionStore::load(&path).unwrap();
        assert_eq!(loaded, vec![header, msg, metrics]);
        assert_eq!(SessionStore::load_messages(&path).unwrap().len(), 1);
        let listed = list_sessions_in(dir.path());
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, "s-100-1");
        assert_eq!(listed[0].message_count, 1);
    }
}
mod store;
pub use store::*;
mod paths;
pub use paths::*;
mod history;
pub use history::*;
