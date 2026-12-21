use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{anyhow, Context, Result};
use serde::{Deserialize, Serialize};

use crate::ai::{ChatRole, Message};

static NEXT_ID: AtomicU64 = AtomicU64::new(1);

const COMPACTED_PREFIX: &str = "[Compacted conversation summary]";
const MAX_TITLE_CHARS: usize = 60;
const MAX_REPLAY_SUMMARY_CHARS: usize = 80;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionNode {
    pub id: String,
    pub parent_id: Option<String>,
    pub timestamp_ms: u64,
    pub kind: SessionNodeKind,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SessionNodeKind {
    Meta {
        model: String,
        cwd: String,
        title: Option<String>,
    },
    Message {
        message: Message,
    },
    Compaction {
        summary: String,
        before_messages: usize,
        after_messages: usize,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionSummary {
    pub id: String,
    pub title: String,
    pub model: String,
    pub updated_ms: u64,
    pub message_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ReplayStep {
    pub step: usize,
    pub node_id: String,
    pub parent_id: Option<String>,
    pub role: String,
    pub summary: String,
}

/// Append-only JSONL tree store for conversation sessions.
#[derive(Debug, Clone)]
pub struct SessionStore {
    dir: PathBuf,
}

impl SessionStore {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    /// Returns the default session storage directory (`~/.config/ruy/sessions`).
    pub fn default_dir() -> Result<PathBuf> {
        let home = std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .ok_or_else(|| anyhow!("HOME environment variable is not set"))?;

        Ok(PathBuf::from(home).join(".config").join("ruy").join("sessions"))
    }

    pub fn dir(&self) -> &PathBuf {
        &self.dir
    }

    fn session_path(&self, session_id: &str) -> Result<PathBuf> {
        if session_id.is_empty()
            || session_id.contains('/')
            || session_id.contains('\\')
            || session_id.contains("..")
        {
            return Err(anyhow!("invalid session id: {session_id:?}"));
        }
        Ok(self.dir.join(format!("{session_id}.jsonl")))
    }

    /// Creates a new session JSONL file with an initial `Meta` root node.
    pub fn create_session(&self, model: &str, cwd: &str) -> Result<(String, SessionNode)> {
        fs::create_dir_all(&self.dir)
            .with_context(|| format!("failed to create sessions dir {}", self.dir.display()))?;

        let now = now_ms();
        let secs = now / 1000;
        let seq = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let session_id = format!("sess_{secs}_{seq}");

        let root = self.append_node(
            &session_id,
            None,
            SessionNodeKind::Meta {
                model: model.to_string(),
                cwd: cwd.to_string(),
                title: None,
            },
        )?;

        Ok((session_id, root))
    }

    /// Appends a single `SessionNode` as one JSONL line and flushes it to disk.
    pub fn append_node(
        &self,
        session_id: &str,
        parent_id: Option<String>,
        kind: SessionNodeKind,
    ) -> Result<SessionNode> {
        fs::create_dir_all(&self.dir)
            .with_context(|| format!("failed to create sessions dir {}", self.dir.display()))?;

        let path = self.session_path(session_id)?;
        let timestamp_ms = now_ms();
        let seq = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        let node = SessionNode {
            id: format!("n_{timestamp_ms}_{seq}"),
            parent_id,
            timestamp_ms,
            kind,
        };

        let mut line = serde_json::to_string(&node).context("failed to serialize session node")?;
        line.push('\n');

        let mut file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&path)
            .with_context(|| format!("failed to open session file {}", path.display()))?;
        file.write_all(line.as_bytes())
            .with_context(|| format!("failed to write session file {}", path.display()))?;
        file.flush()
            .with_context(|| format!("failed to flush session file {}", path.display()))?;

        Ok(node)
    }

    /// Loads and parses all non-empty JSONL lines from `<dir>/<session_id>.jsonl`.
    pub fn load_nodes(&self, session_id: &str) -> Result<Vec<SessionNode>> {
        let path = self.session_path(session_id)?;
        let content = fs::read_to_string(&path)
            .with_context(|| format!("failed to read session file {}", path.display()))?;

        let mut nodes = Vec::new();
        for (line_idx, raw_line) in content.lines().enumerate() {
            let trimmed = raw_line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let node: SessionNode = serde_json::from_str(trimmed).with_context(|| {
                format!(
                    "failed to parse session file {} line {}",
                    path.display(),
                    line_idx + 1
                )
            })?;
            nodes.push(node);
        }

        Ok(nodes)
    }

    /// Scans `*.jsonl` files in `dir` and returns summaries sorted newest-first.
    pub fn list_sessions(&self) -> Result<Vec<SessionSummary>> {
        if !self.dir.exists() {
            return Ok(Vec::new());
        }

        let mut summaries = Vec::new();
        for entry in fs::read_dir(&self.dir)
            .with_context(|| format!("failed to read sessions dir {}", self.dir.display()))?
        {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            let Ok(nodes) = self.load_nodes(stem) else {
                continue;
            };
            if nodes.is_empty() {
                continue;
            }

            let mut model = String::new();
            let mut explicit_title: Option<String> = None;
            let mut first_user_title: Option<String> = None;
            let mut updated_ms: u64 = 0;
            let mut message_count = 0usize;

            for node in &nodes {
                updated_ms = updated_ms.max(node.timestamp_ms);
                match &node.kind {
                    SessionNodeKind::Meta {
                        model: m, title, ..
                    } => {
                        if model.is_empty() {
                            model = m.clone();
                        }
                        if explicit_title.is_none() {
                            explicit_title = title
                                .as_deref()
                                .map(str::trim)
                                .filter(|t| !t.is_empty())
                                .map(|t| truncate_single_line(t, MAX_TITLE_CHARS));
                        }
                    }
                    SessionNodeKind::Message { message } => {
                        message_count += 1;
                        if first_user_title.is_none()
                            && message.role == ChatRole::User
                            && let Some(content) = message.content.as_deref()
                        {
                            let collapsed = collapse_whitespace(content);
                            if !collapsed.is_empty() {
                                first_user_title =
                                    Some(truncate_chars(&collapsed, MAX_TITLE_CHARS));
                            }
                        }
                    }
                    SessionNodeKind::Compaction { .. } => {}
                }
            }

            let title = explicit_title
                .or(first_user_title)
                .unwrap_or_else(|| "Untitled session".into());

            summaries.push(SessionSummary {
                id: stem.to_string(),
                title,
                model,
                updated_ms,
                message_count,
            });
        }

        summaries.sort_by(|a, b| b.updated_ms.cmp(&a.updated_ms).then_with(|| b.id.cmp(&a.id)));
        Ok(summaries)
    }
}

/// Walks `parent_id` pointers from `leaf_id` (or the last node if `None`) to the root
/// and returns the branch in root-to-leaf order.
pub fn reconstruct_branch(nodes: &[SessionNode], leaf_id: Option<&str>) -> Vec<SessionNode> {
    if nodes.is_empty() {
        return Vec::new();
    }

    let by_id: HashMap<&str, &SessionNode> = nodes.iter().map(|n| (n.id.as_str(), n)).collect();
    let mut current_id = match leaf_id {
        Some(id) => Some(id),
        None => nodes.last().map(|n| n.id.as_str()),
    };

    let mut visited = HashSet::new();
    let mut branch = Vec::new();

    while let Some(id) = current_id {
        if !visited.insert(id) {
            break;
        }
        let Some(node) = by_id.get(id) else {
            break;
        };
        branch.push((*node).clone());
        current_id = node.parent_id.as_deref();
    }

    branch.reverse();
    branch
}

/// Rebuilds the conversation message list from a root-to-leaf branch.
///
/// Any `Compaction` node replaces prior non-system messages with a compacted summary
/// system message.
pub fn messages_from_branch(branch: &[SessionNode]) -> Vec<Message> {
    let mut messages = Vec::new();

    for node in branch {
        match &node.kind {
            SessionNodeKind::Meta { .. } => {}
            SessionNodeKind::Message { message } => {
                messages.push(message.clone());
            }
            SessionNodeKind::Compaction { summary, .. } => {
                messages.retain(|m| m.role == ChatRole::System);
                let content = if summary.starts_with(COMPACTED_PREFIX) {
                    summary.clone()
                } else {
                    format!("{COMPACTED_PREFIX}\n{summary}")
                };
                messages.push(Message::system(content));
            }
        }
    }

    messages
}

/// Finds the node ID immediately before the Nth-from-last `User` message in `branch`
/// (or the root `Meta` node if rewinding past all user messages).
pub fn rewind_target(branch: &[SessionNode], user_turns_back: usize) -> Option<String> {
    if branch.is_empty() || user_turns_back == 0 {
        return None;
    }

    let user_indices: Vec<usize> = branch
        .iter()
        .enumerate()
        .filter_map(|(idx, node)| match &node.kind {
            SessionNodeKind::Message { message } if message.role == ChatRole::User => Some(idx),
            _ => None,
        })
        .collect();

    if user_indices.is_empty() || user_turns_back > user_indices.len() {
        return branch
            .first()
            .filter(|n| matches!(n.kind, SessionNodeKind::Meta { .. }))
            .map(|n| n.id.clone());
    }

    let target_user_pos = user_indices[user_indices.len() - user_turns_back];
    if target_user_pos > 0 {
        Some(branch[target_user_pos - 1].id.clone())
    } else {
        None
    }
}

/// Builds a numbered step-by-step replay trace from a root-to-leaf branch.
pub fn build_replay_steps(branch: &[SessionNode]) -> Vec<ReplayStep> {
    branch
        .iter()
        .enumerate()
        .map(|(idx, node)| {
            let (role, summary) = match &node.kind {
                SessionNodeKind::Meta { model, cwd, title } => {
                    let mut s = format!("model={model} cwd={cwd}");
                    if let Some(t) = title.as_deref().filter(|t| !t.trim().is_empty()) {
                        s.push_str(&format!(" title={}", truncate_single_line(t, 40)));
                    }
                    ("meta".to_string(), s)
                }
                SessionNodeKind::Message { message } => {
                    let role = match message.role {
                        ChatRole::System => "system",
                        ChatRole::User => "user",
                        ChatRole::Assistant => "assistant",
                        ChatRole::Tool => "tool",
                    };
                    let summary = summarize_message(message);
                    (role.to_string(), summary)
                }
                SessionNodeKind::Compaction {
                    summary,
                    before_messages,
                    after_messages,
                } => (
                    "compaction".to_string(),
                    format!(
                        "{before_messages} -> {after_messages} msgs: {}",
                        truncate_single_line(summary, 60)
                    ),
                ),
            };

            ReplayStep {
                step: idx + 1,
                node_id: node.id.clone(),
                parent_id: node.parent_id.clone(),
                role,
                summary,
            }
        })
        .collect()
}

fn summarize_message(message: &Message) -> String {
    let text = message
        .content
        .as_deref()
        .map(collapse_whitespace)
        .unwrap_or_default();

    if !message.tool_calls.is_empty() {
        let names: Vec<&str> = message
            .tool_calls
            .iter()
            .map(|tc| tc.name.as_str())
            .collect();
        let calls_label = format!("tool_calls: {}", names.join(", "));
        if text.is_empty() {
            return truncate_chars(&calls_label, MAX_REPLAY_SUMMARY_CHARS);
        }
        return format!(
            "{} [{}]",
            truncate_chars(&text, 50),
            calls_label
        );
    }

    if message.role == ChatRole::Tool {
        let name = message.name.as_deref().unwrap_or("tool");
        if text.is_empty() {
            return format!("{name}: (empty)");
        }
        return format!("{name}: {}", truncate_chars(&text, 64));
    }

    if text.is_empty() {
        "(empty)".to_string()
    } else {
        truncate_chars(&text, MAX_REPLAY_SUMMARY_CHARS)
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn collapse_whitespace(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn truncate_single_line(s: &str, max_chars: usize) -> String {
    truncate_chars(&collapse_whitespace(s), max_chars)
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
    use crate::ai::ToolCall;

    fn unique_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let seq = NEXT_ID.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!("ruy-session-test-{label}-{nanos}-{seq}"))
    }

    #[test]
    fn create_append_and_load_jsonl() {
        let dir = unique_temp_dir("roundtrip");
        let store = SessionStore::new(dir.clone());

        let (session_id, root) = store.create_session("openai/gpt-4o", "/tmp/work").unwrap();
        assert!(root.parent_id.is_none());

        let n1 = store
            .append_node(
                &session_id,
                Some(root.id.clone()),
                SessionNodeKind::Message {
                    message: Message::user("hello world"),
                },
            )
            .unwrap();
        let n2 = store
            .append_node(
                &session_id,
                Some(n1.id.clone()),
                SessionNodeKind::Message {
                    message: Message::assistant("hi there!"),
                },
            )
            .unwrap();

        let loaded = store.load_nodes(&session_id).unwrap();
        assert_eq!(loaded.len(), 3);
        assert_eq!(loaded[0].id, root.id);
        assert_eq!(loaded[1].id, n1.id);
        assert_eq!(loaded[1].parent_id.as_deref(), Some(root.id.as_str()));
        assert_eq!(loaded[2].id, n2.id);
        assert_eq!(loaded[2].parent_id.as_deref(), Some(n1.id.as_str()));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn list_sessions_sorts_newest_first_and_extracts_titles() {
        let dir = unique_temp_dir("list");
        let store = SessionStore::new(dir.clone());

        let (s1, r1) = store.create_session("openai/gpt-4o", "/tmp/a").unwrap();
        store
            .append_node(
                &s1,
                Some(r1.id.clone()),
                SessionNodeKind::Message {
                    message: Message::user("First session prompt"),
                },
            )
            .unwrap();

        // Ensure a strictly newer timestamp for the second session.
        std::thread::sleep(std::time::Duration::from_millis(2));

        let (s2, r2) = store
            .create_session("anthropic/claude-sonnet-4", "/tmp/b")
            .unwrap();
        let long_prompt = "a".repeat(80);
        store
            .append_node(
                &s2,
                Some(r2.id.clone()),
                SessionNodeKind::Message {
                    message: Message::user(long_prompt),
                },
            )
            .unwrap();

        std::thread::sleep(std::time::Duration::from_millis(2));

        let (s3, _r3) = store.create_session("google/gemini-2.5-pro", "/tmp/c").unwrap();

        let summaries = store.list_sessions().unwrap();
        assert_eq!(summaries.len(), 3);
        assert_eq!(summaries[0].id, s3);
        assert_eq!(summaries[0].title, "Untitled session");
        assert_eq!(summaries[0].message_count, 0);

        assert_eq!(summaries[1].id, s2);
        assert_eq!(summaries[1].model, "anthropic/claude-sonnet-4");
        assert!(summaries[1].title.ends_with("..."));
        assert_eq!(summaries[1].title.chars().count(), MAX_TITLE_CHARS + 3);
        assert_eq!(summaries[1].message_count, 1);

        assert_eq!(summaries[2].id, s1);
        assert_eq!(summaries[2].title, "First session prompt");
        assert_eq!(summaries[2].message_count, 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn reconstruct_branch_walks_parent_pointers() {
        let dir = unique_temp_dir("branch");
        let store = SessionStore::new(dir.clone());

        let (sid, root) = store.create_session("openai/gpt-4o", "/tmp").unwrap();
        let u1 = store
            .append_node(
                &sid,
                Some(root.id.clone()),
                SessionNodeKind::Message {
                    message: Message::user("u1"),
                },
            )
            .unwrap();
        let a1 = store
            .append_node(
                &sid,
                Some(u1.id.clone()),
                SessionNodeKind::Message {
                    message: Message::assistant("a1"),
                },
            )
            .unwrap();
        let u2_alt = store
            .append_node(
                &sid,
                Some(root.id.clone()),
                SessionNodeKind::Message {
                    message: Message::user("u2_alt"),
                },
            )
            .unwrap();

        let nodes = store.load_nodes(&sid).unwrap();
        let latest = reconstruct_branch(&nodes, None);
        assert_eq!(
            latest.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(),
            vec![root.id.as_str(), u2_alt.id.as_str()]
        );

        let old_branch = reconstruct_branch(&nodes, Some(&a1.id));
        assert_eq!(
            old_branch.iter().map(|n| n.id.as_str()).collect::<Vec<_>>(),
            vec![root.id.as_str(), u1.id.as_str(), a1.id.as_str()]
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rewind_and_branching_preserves_both_branches_in_jsonl() {
        let dir = unique_temp_dir("rewind");
        let store = SessionStore::new(dir.clone());

        let (sid, root) = store.create_session("openai/gpt-4o", "/tmp").unwrap();
        let u1 = store
            .append_node(
                &sid,
                Some(root.id.clone()),
                SessionNodeKind::Message {
                    message: Message::user("turn 1"),
                },
            )
            .unwrap();
        let a1 = store
            .append_node(
                &sid,
                Some(u1.id.clone()),
                SessionNodeKind::Message {
                    message: Message::assistant("reply 1"),
                },
            )
            .unwrap();
        let u2 = store
            .append_node(
                &sid,
                Some(a1.id.clone()),
                SessionNodeKind::Message {
                    message: Message::user("turn 2 old"),
                },
            )
            .unwrap();
        let a2 = store
            .append_node(
                &sid,
                Some(u2.id.clone()),
                SessionNodeKind::Message {
                    message: Message::assistant("reply 2 old"),
                },
            )
            .unwrap();

        let nodes = store.load_nodes(&sid).unwrap();
        let branch = reconstruct_branch(&nodes, None);

        assert_eq!(rewind_target(&branch, 1), Some(a1.id.clone()));
        assert_eq!(rewind_target(&branch, 2), Some(root.id.clone()));
        assert_eq!(rewind_target(&branch, 9), Some(root.id.clone()));
        assert_eq!(rewind_target(&branch, 0), None);

        let target = rewind_target(&branch, 1).unwrap();
        let u2_new = store
            .append_node(
                &sid,
                Some(target),
                SessionNodeKind::Message {
                    message: Message::user("turn 2 new"),
                },
            )
            .unwrap();
        let a2_new = store
            .append_node(
                &sid,
                Some(u2_new.id.clone()),
                SessionNodeKind::Message {
                    message: Message::assistant("reply 2 new"),
                },
            )
            .unwrap();

        // Both branches coexist inside the same JSONL file.
        let all_nodes = store.load_nodes(&sid).unwrap();
        assert_eq!(all_nodes.len(), 7);

        let old_msgs = messages_from_branch(&reconstruct_branch(&all_nodes, Some(&a2.id)));
        assert_eq!(old_msgs.len(), 4);
        assert_eq!(old_msgs[2].content.as_deref(), Some("turn 2 old"));
        assert_eq!(old_msgs[3].content.as_deref(), Some("reply 2 old"));

        let new_msgs = messages_from_branch(&reconstruct_branch(&all_nodes, Some(&a2_new.id)));
        assert_eq!(new_msgs.len(), 4);
        assert_eq!(new_msgs[2].content.as_deref(), Some("turn 2 new"));
        assert_eq!(new_msgs[3].content.as_deref(), Some("reply 2 new"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn compaction_node_replaces_prior_non_system_messages() {
        let dir = unique_temp_dir("compaction");
        let store = SessionStore::new(dir.clone());

        let (sid, root) = store.create_session("openai/gpt-4o", "/tmp").unwrap();
        let sys = store
            .append_node(
                &sid,
                Some(root.id.clone()),
                SessionNodeKind::Message {
                    message: Message::system("You are ruy."),
                },
            )
            .unwrap();
        let u1 = store
            .append_node(
                &sid,
                Some(sys.id.clone()),
                SessionNodeKind::Message {
                    message: Message::user("old question"),
                },
            )
            .unwrap();
        let a1 = store
            .append_node(
                &sid,
                Some(u1.id.clone()),
                SessionNodeKind::Message {
                    message: Message::assistant("old answer"),
                },
            )
            .unwrap();
        let comp = store
            .append_node(
                &sid,
                Some(a1.id.clone()),
                SessionNodeKind::Compaction {
                    summary: "Discussed old question.".into(),
                    before_messages: 3,
                    after_messages: 2,
                },
            )
            .unwrap();
        let _u2 = store
            .append_node(
                &sid,
                Some(comp.id.clone()),
                SessionNodeKind::Message {
                    message: Message::user("follow-up"),
                },
            )
            .unwrap();

        let branch = reconstruct_branch(&store.load_nodes(&sid).unwrap(), None);
        let msgs = messages_from_branch(&branch);

        assert_eq!(msgs.len(), 3);
        assert_eq!(msgs[0].role, ChatRole::System);
        assert_eq!(msgs[0].content.as_deref(), Some("You are ruy."));
        assert_eq!(msgs[1].role, ChatRole::System);
        assert_eq!(
            msgs[1].content.as_deref(),
            Some("[Compacted conversation summary]\nDiscussed old question.")
        );
        assert_eq!(msgs[2].role, ChatRole::User);
        assert_eq!(msgs[2].content.as_deref(), Some("follow-up"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn build_replay_steps_formats_all_node_kinds() {
        let dir = unique_temp_dir("replay");
        let store = SessionStore::new(dir.clone());

        let (sid, root) = store.create_session("openai/gpt-4o", "/tmp/proj").unwrap();
        let u1 = store
            .append_node(
                &sid,
                Some(root.id.clone()),
                SessionNodeKind::Message {
                    message: Message::user("read lib.rs"),
                },
            )
            .unwrap();
        let a1 = store
            .append_node(
                &sid,
                Some(u1.id.clone()),
                SessionNodeKind::Message {
                    message: Message::assistant_with_tool_calls(
                        None,
                        vec![ToolCall {
                            id: "c1".into(),
                            name: "read_file".into(),
                            arguments: r#"{"path":"lib.rs"}"#.into(),
                        }],
                    ),
                },
            )
            .unwrap();
        let t1 = store
            .append_node(
                &sid,
                Some(a1.id.clone()),
                SessionNodeKind::Message {
                    message: Message::tool_result("c1".into(), "read_file".into(), "pub mod ai;".into()),
                },
            )
            .unwrap();
        let _c1 = store
            .append_node(
                &sid,
                Some(t1.id.clone()),
                SessionNodeKind::Compaction {
                    summary: "Read lib.rs".into(),
                    before_messages: 4,
                    after_messages: 2,
                },
            )
            .unwrap();

        let branch = reconstruct_branch(&store.load_nodes(&sid).unwrap(), None);
        let steps = build_replay_steps(&branch);

        assert_eq!(steps.len(), 5);
        assert_eq!(steps[0].step, 1);
        assert_eq!(steps[0].role, "meta");
        assert!(steps[0].parent_id.is_none());
        assert!(steps[0].summary.contains("openai/gpt-4o"));

        assert_eq!(steps[1].step, 2);
        assert_eq!(steps[1].role, "user");
        assert_eq!(steps[1].parent_id.as_deref(), Some(root.id.as_str()));
        assert_eq!(steps[1].summary, "read lib.rs");

        assert_eq!(steps[2].role, "assistant");
        assert!(steps[2].summary.contains("read_file"));

        assert_eq!(steps[3].role, "tool");
        assert!(steps[3].summary.contains("read_file: pub mod ai;"));

        assert_eq!(steps[4].step, 5);
        assert_eq!(steps[4].role, "compaction");
        assert!(steps[4].summary.contains("4 -> 2 msgs"));

        let _ = fs::remove_dir_all(&dir);
    }
}
