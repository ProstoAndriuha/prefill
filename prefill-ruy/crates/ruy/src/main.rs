use anyhow::Result;

#[tokio::main]
async fn main() -> Result<()> {
    ruy::config::load_dotenv();

    #[cfg(feature = "tui")]
    {
        use std::path::PathBuf;
        use std::sync::Arc;
        use ruy::ai::{LlmProvider, MockProvider, VercelGatewayProvider};
        use ruy::core::{AgentBudget, AgentOptions, ToolExecutor};
        use ruy::extensions::{
            default_skill_dirs, format_skills_for_system_prompt, load_hooks_from_config,
            load_mcp_configs, load_skills_from_dirs, CompositeToolExecutor, McpStdioClient,
        };
        use ruy::tools::{LocalSandbox, LocalToolExecutor};

        let provider: Arc<dyn LlmProvider> = match VercelGatewayProvider::from_env() {
            Ok(gateway) => Arc::new(gateway),
            Err(_) => Arc::new(MockProvider::default()),
        };

        let cwd = std::env::current_dir()?;
        let home_ruy_dir = std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .map(|h| PathBuf::from(h).join(".config").join("ruy"));

        let skills = load_skills_from_dirs(&default_skill_dirs(&cwd));
        let skills_prompt = format_skills_for_system_prompt(&skills);

        let mut hook_paths = vec![cwd.join(".ruy").join("hooks.json")];
        if let Some(ref dir) = home_ruy_dir {
            hook_paths.push(dir.join("hooks.json"));
        }
        let hook_registry = load_hooks_from_config(&hook_paths);
        let hooks = (!hook_registry.is_empty()).then(|| Arc::new(hook_registry));

        let mut mcp_paths = Vec::new();
        if let Some(ref dir) = home_ruy_dir {
            mcp_paths.push(dir.join("mcp.json"));
        }
        mcp_paths.push(cwd.join(".ruy").join("mcp.json"));
        let mcp_configs = load_mcp_configs(&mcp_paths);
        let mut mcp_clients = Vec::new();
        for (name, cfg) in mcp_configs {
            match McpStdioClient::connect(name.clone(), &cfg).await {
                Ok(client) => mcp_clients.push(Arc::new(client)),
                Err(err) => eprintln!("Warning: failed to connect MCP server '{name}': {err}"),
            }
        }

        let sandbox = Arc::new(LocalSandbox::new(cwd)?);
        let local_tools: Arc<dyn ToolExecutor> = Arc::new(LocalToolExecutor::new(sandbox.clone()));
        let tools: Arc<dyn ToolExecutor> = if mcp_clients.is_empty() {
            local_tools
        } else {
            Arc::new(CompositeToolExecutor::new(local_tools, mcp_clients))
        };

        let session_store = ruy::session::SessionStore::default_dir()
            .ok()
            .map(|dir| Arc::new(ruy::session::SessionStore::new(dir)));

        let options = AgentOptions {
            session_store,
            skills_prompt,
            hooks,
            ..AgentOptions::default()
        };

        ruy::tui::run(provider, tools, sandbox, AgentBudget::default(), options).await?;
    }

    #[cfg(not(feature = "tui"))]
    {
        println!("ruy built in headless mode (TUI feature disabled)");
    }

    Ok(())
}
