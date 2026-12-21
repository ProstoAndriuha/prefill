use std::fs;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Duration;

use async_trait::async_trait;
use serde::Deserialize;
use tokio::process::Command;

use crate::ai::{Message, ToolCall};
use crate::core::{CompactionHook, ToolOutput};

const SHELL_HOOK_TIMEOUT: Duration = Duration::from_secs(10);

/// Decision returned by a [`LifecycleHook::before_tool`] invocation.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum HookAction {
    /// Proceed with tool execution unchanged.
    Continue,
    /// Abort tool execution and return this reason as an error result.
    Block(String),
    /// Replace the tool call's JSON arguments string and continue to subsequent hooks.
    ModifyArgs(String),
}

/// Extension point for observing or modifying agent lifecycle events.
#[async_trait]
pub trait LifecycleHook: Send + Sync {
    async fn before_tool(&self, _call: &ToolCall) -> HookAction {
        HookAction::Continue
    }

    async fn after_tool(&self, _call: &ToolCall, _output: &mut ToolOutput) {}

    async fn on_compact(&self, _messages: &[Message], _summary: &str) -> Option<String> {
        None
    }
}

/// Ordered registry of [`LifecycleHook`] implementations.
#[derive(Default)]
pub struct HookRegistry {
    hooks: Vec<Arc<dyn LifecycleHook>>,
}

impl HookRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&mut self, hook: Arc<dyn LifecycleHook>) {
        self.hooks.push(hook);
    }

    pub fn is_empty(&self) -> bool {
        self.hooks.is_empty()
    }

    /// Runs all registered `before_tool` hooks in order.
    ///
    /// Applies [`HookAction::ModifyArgs`] sequentially and stops immediately with
    /// `Err(reason)` if any hook returns [`HookAction::Block`].
    pub async fn run_before_tool(&self, call: &mut ToolCall) -> Result<(), String> {
        for hook in &self.hooks {
            match hook.before_tool(call).await {
                HookAction::Continue => {}
                HookAction::ModifyArgs(new_args) => {
                    call.arguments = new_args;
                }
                HookAction::Block(reason) => return Err(reason),
            }
        }
        Ok(())
    }

    /// Runs all registered `after_tool` hooks in order.
    pub async fn run_after_tool(&self, call: &ToolCall, output: &mut ToolOutput) {
        for hook in &self.hooks {
            hook.after_tool(call, output).await;
        }
    }
}

#[async_trait]
impl CompactionHook for HookRegistry {
    async fn on_compact(&self, compacted_messages: &[Message], summary: &str) -> Option<String> {
        let mut current = summary.to_string();
        let mut changed = false;
        for hook in &self.hooks {
            if let Some(updated) = hook.on_compact(compacted_messages, &current).await {
                current = updated;
                changed = true;
            }
        }
        changed.then_some(current)
    }
}

#[derive(Debug, Deserialize, Default)]
struct HooksFileConfig {
    #[serde(default)]
    before_tool: Vec<String>,
    #[serde(default)]
    after_tool: Vec<String>,
}

/// Lifecycle hook backed by shell commands configured via JSON.
///
/// Each command executes via `sh -c` with `RUY_TOOL_NAME` and `RUY_TOOL_ARGS` set in
/// the environment and a 10-second timeout. A non-zero exit (or timeout/spawn failure)
/// during `before_tool` blocks tool execution with the command's stderr/stdout message.
pub struct ShellHook {
    before_tool: Vec<String>,
    after_tool: Vec<String>,
}

impl ShellHook {
    pub fn new(before_tool: Vec<String>, after_tool: Vec<String>) -> Self {
        Self {
            before_tool,
            after_tool,
        }
    }
}

async fn run_shell_command(cmd: &str, call: &ToolCall) -> Result<std::process::Output, String> {
    let child = Command::new("sh")
        .arg("-c")
        .arg(cmd)
        .env("RUY_TOOL_NAME", &call.name)
        .env("RUY_TOOL_ARGS", &call.arguments)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|err| format!("failed to spawn hook command: {err}"))?;

    match tokio::time::timeout(SHELL_HOOK_TIMEOUT, child.wait_with_output()).await {
        Ok(Ok(output)) => Ok(output),
        Ok(Err(err)) => Err(format!("hook command I/O error: {err}")),
        Err(_) => Err(format!(
            "hook command timed out after {}s",
            SHELL_HOOK_TIMEOUT.as_secs()
        )),
    }
}

#[async_trait]
impl LifecycleHook for ShellHook {
    async fn before_tool(&self, call: &ToolCall) -> HookAction {
        for cmd in &self.before_tool {
            let output = match run_shell_command(cmd, call).await {
                Ok(out) => out,
                Err(reason) => return HookAction::Block(reason),
            };
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
                let message = if !stderr.is_empty() {
                    stderr
                } else if !stdout.is_empty() {
                    stdout
                } else {
                    format!("hook exited with status {}", output.status)
                };
                return HookAction::Block(message);
            }
        }
        HookAction::Continue
    }

    async fn after_tool(&self, call: &ToolCall, _output: &mut ToolOutput) {
        for cmd in &self.after_tool {
            let _ = run_shell_command(cmd, call).await;
        }
    }
}

/// Loads shell hooks from the given JSON config paths (e.g. `.ruy/hooks.json` and
/// `~/.config/ruy/hooks.json`). Missing or invalid files are skipped.
pub fn load_hooks_from_config(paths: &[PathBuf]) -> HookRegistry {
    let mut registry = HookRegistry::new();

    for path in paths {
        let Ok(raw) = fs::read_to_string(path) else {
            continue;
        };
        let Ok(cfg) = serde_json::from_str::<HooksFileConfig>(&raw) else {
            continue;
        };
        if !cfg.before_tool.is_empty() || !cfg.after_tool.is_empty() {
            registry.register(Arc::new(ShellHook::new(cfg.before_tool, cfg.after_tool)));
        }
    }

    registry
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn sample_call(name: &str, arguments: &str) -> ToolCall {
        ToolCall {
            id: "call_1".into(),
            name: name.into(),
            arguments: arguments.into(),
        }
    }

    struct BlockHook {
        reason: String,
    }

    #[async_trait]
    impl LifecycleHook for BlockHook {
        async fn before_tool(&self, _call: &ToolCall) -> HookAction {
            HookAction::Block(self.reason.clone())
        }
    }

    struct RecordingModifyHook {
        next_args: String,
        called: Arc<Mutex<bool>>,
    }

    #[async_trait]
    impl LifecycleHook for RecordingModifyHook {
        async fn before_tool(&self, _call: &ToolCall) -> HookAction {
            *self.called.lock().unwrap() = true;
            HookAction::ModifyArgs(self.next_args.clone())
        }
    }

    struct AppendOutputHook {
        suffix: String,
    }

    #[async_trait]
    impl LifecycleHook for AppendOutputHook {
        async fn after_tool(&self, _call: &ToolCall, output: &mut ToolOutput) {
            output.content.push_str(&self.suffix);
        }
    }

    struct TagCompactHook {
        tag: String,
    }

    #[async_trait]
    impl LifecycleHook for TagCompactHook {
        async fn on_compact(&self, _messages: &[Message], summary: &str) -> Option<String> {
            Some(format!("{summary} [{}]", self.tag))
        }
    }

    #[tokio::test]
    async fn before_tool_block_stops_subsequent_hooks() {
        let called = Arc::new(Mutex::new(false));
        let mut registry = HookRegistry::new();
        registry.register(Arc::new(BlockHook {
            reason: "forbidden".into(),
        }));
        registry.register(Arc::new(RecordingModifyHook {
            next_args: "{}".into(),
            called: Arc::clone(&called),
        }));

        let mut call = sample_call("bash", r#"{"command":"rm -rf /"}"#);
        let result = registry.run_before_tool(&mut call).await;
        assert_eq!(result, Err("forbidden".into()));
        assert!(!*called.lock().unwrap());
    }

    #[tokio::test]
    async fn before_tool_modify_args_applies_in_order() {
        let mut registry = HookRegistry::new();
        registry.register(Arc::new(RecordingModifyHook {
            next_args: r#"{"step":1}"#.into(),
            called: Arc::new(Mutex::new(false)),
        }));
        registry.register(Arc::new(RecordingModifyHook {
            next_args: r#"{"step":2}"#.into(),
            called: Arc::new(Mutex::new(false)),
        }));

        let mut call = sample_call("echo", r#"{"step":0}"#);
        registry.run_before_tool(&mut call).await.unwrap();
        assert_eq!(call.arguments, r#"{"step":2}"#);
    }

    #[tokio::test]
    async fn after_tool_transforms_output() {
        let mut registry = HookRegistry::new();
        registry.register(Arc::new(AppendOutputHook {
            suffix: " [a]".into(),
        }));
        registry.register(Arc::new(AppendOutputHook {
            suffix: " [b]".into(),
        }));

        let call = sample_call("read_file", r#"{"path":"lib.rs"}"#);
        let mut output = ToolOutput {
            content: "hello".into(),
            is_error: false,
        };
        registry.run_after_tool(&call, &mut output).await;
        assert_eq!(output.content, "hello [a] [b]");
    }

    #[tokio::test]
    async fn on_compact_chains_across_hooks() {
        let mut registry = HookRegistry::new();
        registry.register(Arc::new(TagCompactHook { tag: "first".into() }));
        registry.register(Arc::new(TagCompactHook {
            tag: "second".into(),
        }));

        let updated = registry
            .on_compact(&[Message::user("hi")], "base summary")
            .await;
        assert_eq!(updated, Some("base summary [first] [second]".into()));
    }
}
