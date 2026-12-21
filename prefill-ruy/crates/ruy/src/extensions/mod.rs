pub mod hooks;
pub mod mcp;
pub mod skills;

pub use hooks::{load_hooks_from_config, HookAction, HookRegistry, LifecycleHook, ShellHook};
pub use mcp::{
    load_mcp_configs, parse_mcp_config, CompositeToolExecutor, McpServerConfig, McpStdioClient,
};
pub use skills::{
    default_skill_dirs, format_skills_for_system_prompt, load_skills_from_dirs,
    parse_skill_markdown, Skill,
};
