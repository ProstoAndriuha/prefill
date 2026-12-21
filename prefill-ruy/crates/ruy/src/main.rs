use anyhow::Result;

#[tokio::main]
async fn main() -> Result<()> {
    ruy::config::load_dotenv();

    #[cfg(feature = "tui")]
    {
        use std::sync::Arc;
        use ruy::ai::{LlmProvider, MockProvider, VercelGatewayProvider};
        use ruy::core::AgentBudget;
        use ruy::tools::{LocalSandbox, LocalToolExecutor};

        let provider: Arc<dyn LlmProvider> = match VercelGatewayProvider::from_env() {
            Ok(gateway) => Arc::new(gateway),
            Err(_) => Arc::new(MockProvider::default()),
        };

        let sandbox = Arc::new(LocalSandbox::new(std::env::current_dir()?)?);
        let tools = Arc::new(LocalToolExecutor::new(sandbox.clone()));
        let session_store = ruy::session::SessionStore::default_dir()
            .ok()
            .map(|dir| Arc::new(ruy::session::SessionStore::new(dir)));

        ruy::tui::run(provider, tools, sandbox, AgentBudget::default(), session_store).await?;
    }

    #[cfg(not(feature = "tui"))]
    {
        println!("ruy built in headless mode (TUI feature disabled)");
    }

    Ok(())
}
