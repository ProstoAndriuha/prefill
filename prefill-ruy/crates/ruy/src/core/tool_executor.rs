use async_trait::async_trait;

use crate::ai::{ToolCall, ToolDefinition};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ToolOutput {
    pub content: String,
    pub is_error: bool,
}

#[async_trait]
pub trait ToolExecutor: Send + Sync {
    fn definitions(&self) -> Vec<ToolDefinition>;

    async fn execute(&self, call: &ToolCall) -> ToolOutput;

    async fn execute_streaming(
        &self,
        call: &ToolCall,
        _on_output: Option<tokio::sync::mpsc::UnboundedSender<String>>,
    ) -> ToolOutput {
        self.execute(call).await
    }
}

/// Placeholder tool executor with no registered tools.
#[derive(Debug, Default, Clone, Copy)]
pub struct NoopToolExecutor;

#[async_trait]
impl ToolExecutor for NoopToolExecutor {
    fn definitions(&self) -> Vec<ToolDefinition> {
        Vec::new()
    }

    async fn execute(&self, call: &ToolCall) -> ToolOutput {
        ToolOutput {
            content: format!("Tool '{}' is not available.", call.name),
            is_error: true,
        }
    }
}
