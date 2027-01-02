use super::*;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub input: Value,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolOutput {
    pub tool_use_id: String,
    pub content: String,
    pub is_error: bool,
}

impl ToolOutput {
    pub fn ok(tool_use_id: impl Into<String>, content: impl Into<String>) -> Self {
        Self {
            tool_use_id: tool_use_id.into(),
            content: content.into(),
            is_error: false,
        }
    }

    pub fn err(tool_use_id: impl Into<String>, content: impl Into<String>) -> Self {
        Self {
            tool_use_id: tool_use_id.into(),
            content: content.into(),
            is_error: true,
        }
    }
}

#[derive(Deserialize)]
pub(super) struct ReadFileArgs {
    pub(super) path: String,
    pub(super) offset: Option<usize>,
    pub(super) limit: Option<usize>,
}

#[derive(Deserialize)]
pub(super) struct WriteFileArgs {
    pub(super) path: String,
    pub(super) content: String,
}

#[derive(Deserialize)]
pub(super) struct EditFileArgs {
    pub(super) path: String,
    pub(super) old_str: String,
    pub(super) new_str: String,
    pub(super) replace_all: Option<bool>,
}

#[derive(Deserialize)]
pub(super) struct SearchArgs {
    pub(super) pattern: String,
    pub(super) path: Option<String>,
    pub(super) glob: Option<String>,
    pub(super) max_results: Option<usize>,
}

#[derive(Deserialize)]
pub(super) struct ListDirArgs {
    pub(super) path: Option<String>,
    pub(super) depth: Option<usize>,
}

#[derive(Deserialize)]
pub(super) struct BashArgs {
    pub(super) command: String,
    pub(super) timeout_secs: Option<u64>,
}

#[derive(Deserialize)]
pub(super) struct WebSearchArgs {
    pub(super) query: String,
    pub(super) max_results: Option<usize>,
}

#[derive(Deserialize)]
pub(super) struct WebFetchArgs {
    pub(super) url: String,
}

#[derive(Deserialize)]
pub(super) struct SubagentArgs {
    pub(super) task: String,
    pub(super) max_turns: Option<u32>,
}
