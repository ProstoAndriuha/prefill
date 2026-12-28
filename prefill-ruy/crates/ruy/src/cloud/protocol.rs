use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::engine::permissions::{PermissionMode, RiskLevel};
use crate::engine::state::{AgentEvent, AgentState, RunSummary, UserCommand};
use crate::error::RuyError;
use crate::metrics::TurnMetrics;
use crate::types::ReasoningEffort;

/// Frames sent from `ruy daemon` / `ruy runner` to `code-api`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RunnerToServer {
    Hello {
        thread_id: String,
        ruy_version: String,
        os_arch: String,
        cwd: String,
    },
    Event {
        thread_id: String,
        event: WireAgentEvent,
    },
    RpcResponse {
        req_id: String,
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        data: Option<Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    Heartbeat {
        ts: u64,
    },
}

/// Frames sent from `code-api` to `ruy daemon` / `ruy runner`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerToRunner {
    Cmd {
        thread_id: String,
        cmd: WireUserCommand,
    },
    TokenRefresh {
        #[serde(default)]
        llm_jwt: Option<String>,
        #[serde(default)]
        git_token: Option<String>,
    },
    RpcRequest {
        req_id: String,
        method: String,
        #[serde(default)]
        params: Value,
    },
}

/// Wire representation of `AgentEvent`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum WireAgentEvent {
    StateChanged {
        state: AgentState,
    },
    TextDelta {
        text: String,
    },
    ThinkingDelta {
        text: String,
    },
    ToolStart {
        id: String,
        name: String,
    },
    ToolOutputDelta {
        id: String,
        chunk: String,
    },
    ApprovalRequired {
        id: String,
        name: String,
        risk: RiskLevel,
        preview: String,
    },
    ToolFinished {
        tool_use_id: String,
        content: String,
        is_error: bool,
    },
    TurnFinished {
        metrics: TurnMetrics,
    },
    Compacted {
        before_tokens: usize,
        after_tokens: usize,
    },
    Rewound {
        steps: usize,
        files_restored: usize,
        files_removed: usize,
    },
    SteerApplied {
        text: String,
    },
    Error {
        message: String,
    },
    Done {
        summary: RunSummary,
    },
}

impl From<AgentEvent> for WireAgentEvent {
    fn from(ev: AgentEvent) -> Self {
        match ev {
            AgentEvent::StateChanged(state) => Self::StateChanged { state },
            AgentEvent::TextDelta(text) => Self::TextDelta { text },
            AgentEvent::ThinkingDelta(text) => Self::ThinkingDelta { text },
            AgentEvent::ToolStart { id, name } => Self::ToolStart { id, name },
            AgentEvent::ToolOutputDelta { id, chunk } => Self::ToolOutputDelta { id, chunk },
            AgentEvent::ApprovalRequired {
                id,
                name,
                risk,
                preview,
            } => Self::ApprovalRequired {
                id,
                name,
                risk,
                preview,
            },
            AgentEvent::ToolFinished(out) => Self::ToolFinished {
                tool_use_id: out.tool_use_id,
                content: out.content,
                is_error: out.is_error,
            },
            AgentEvent::TurnFinished(metrics) => Self::TurnFinished { metrics },
            AgentEvent::Compacted {
                before_tokens,
                after_tokens,
            } => Self::Compacted {
                before_tokens,
                after_tokens,
            },
            AgentEvent::Rewound {
                steps,
                files_restored,
                files_removed,
            } => Self::Rewound {
                steps,
                files_restored,
                files_removed,
            },
            AgentEvent::SteerApplied(text) => Self::SteerApplied { text },
            AgentEvent::Error(message) => Self::Error { message },
            AgentEvent::Done(summary) => Self::Done { summary },
        }
    }
}

/// Wire representation of `UserCommand`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum WireUserCommand {
    Prompt {
        text: String,
    },
    Steer {
        text: String,
    },
    Approve {
        tool_use_id: String,
    },
    ApproveSession {
        tool_use_id: String,
    },
    Deny {
        tool_use_id: String,
        #[serde(default)]
        reason: Option<String>,
    },
    Rewind {
        steps: usize,
    },
    Compact,
    Clear,
    Cancel,
    SetReasoning {
        effort: String,
    },
    SetPermissionMode {
        mode: String,
    },
}

impl TryFrom<WireUserCommand> for UserCommand {
    type Error = RuyError;

    fn try_from(cmd: WireUserCommand) -> Result<Self, Self::Error> {
        match cmd {
            WireUserCommand::Prompt { text } => Ok(Self::Prompt(text)),
            WireUserCommand::Steer { text } => Ok(Self::Steer(text)),
            WireUserCommand::Approve { tool_use_id } => Ok(Self::Approve { tool_use_id }),
            WireUserCommand::ApproveSession { tool_use_id } => {
                Ok(Self::ApproveSession { tool_use_id })
            }
            WireUserCommand::Deny {
                tool_use_id,
                reason,
            } => Ok(Self::Deny {
                tool_use_id,
                reason,
            }),
            WireUserCommand::Rewind { steps } => Ok(Self::Rewind(steps)),
            WireUserCommand::Compact => Ok(Self::Compact),
            WireUserCommand::Clear => Ok(Self::Clear),
            WireUserCommand::Cancel => Ok(Self::Cancel),
            WireUserCommand::SetReasoning { effort } => {
                Ok(Self::SetReasoning(ReasoningEffort::parse(&effort)?))
            }
            WireUserCommand::SetPermissionMode { mode } => {
                Ok(Self::SetPermissionMode(PermissionMode::parse(&mode)?))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_runner_event_and_server_cmd() {
        let ev = RunnerToServer::Event {
            thread_id: "t-1".into(),
            event: WireAgentEvent::from(AgentEvent::ApprovalRequired {
                id: "tu_1".into(),
                name: "bash".into(),
                risk: RiskLevel::Destructive,
                preview: "git push origin main".into(),
            }),
        };
        let raw = serde_json::to_string(&ev).unwrap();
        let back: RunnerToServer = serde_json::from_str(&raw).unwrap();
        assert_eq!(back, ev);

        let cmd_json =
            r#"{"type":"cmd","thread_id":"t-1","cmd":{"kind":"set_reasoning","effort":"high"}}"#;
        let parsed: ServerToRunner = serde_json::from_str(cmd_json).unwrap();
        match parsed {
            ServerToRunner::Cmd { cmd, .. } => {
                let converted = UserCommand::try_from(cmd).unwrap();
                assert_eq!(converted, UserCommand::SetReasoning(ReasoningEffort::High));
            }
            other => panic!("unexpected frame: {other:?}"),
        }
    }
}
