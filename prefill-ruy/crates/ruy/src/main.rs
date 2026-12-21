use anyhow::Result;

#[tokio::main]
async fn main() -> Result<()> {
    ruy::config::load_dotenv();

    #[cfg(feature = "tui")]
    {
        use std::sync::Arc;
        use ruy::ai::{LlmProvider, MockProvider, VercelGatewayProvider};
        use ruy::core::{AgentBudget, NoopToolExecutor};

        let provider: Arc<dyn LlmProvider> = match VercelGatewayProvider::from_env() {
            Ok(gateway) => Arc::new(gateway),
            Err(_) => Arc::new(MockProvider::default()),
        };

        ruy::tui::run(provider, Arc::new(NoopToolExecutor), AgentBudget::default()).await?;
    }

    #[cfg(not(feature = "tui"))]
    {
        println!("ruy built in headless mode (TUI feature disabled)");
    }

    Ok(())
}
