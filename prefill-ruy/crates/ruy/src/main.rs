use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{anyhow, Result};
use ruy::ai::{
    build_provider_for_kind, build_provider_from_env, reasoning_effort_from_env, LlmProvider,
    MockProvider, ProviderKind, ReasoningEffort,
};
use ruy::core::{run_headless_prompt, AgentOptions, PermissionPolicy, ToolExecutor};
use ruy::extensions::{
    default_skill_dirs, format_skills_for_system_prompt, load_hooks_from_config, load_mcp_configs,
    load_skills_from_dirs, CompositeToolExecutor, McpStdioClient,
};
use ruy::telemetry::TelemetrySink;
use ruy::tools::{LocalSandbox, LocalToolExecutor};

#[derive(Debug, Default)]
struct CliArgs {
    prompt: Option<String>,
    model: Option<String>,
    provider: Option<String>,
    reasoning: Option<ReasoningEffort>,
    json: bool,
    auto_approve: bool,
    help: bool,
}

fn parse_args<I: IntoIterator<Item = String>>(args: I) -> Result<CliArgs> {
    let mut parsed = CliArgs::default();
    let mut iter = args.into_iter();

    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "-p" | "--prompt" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for {arg}"))?;
                parsed.prompt = Some(value);
            }
            "--model" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for --model"))?;
                parsed.model = Some(value);
            }
            "--provider" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for --provider"))?;
                parsed.provider = Some(value);
            }
            "--reasoning" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for --reasoning"))?;
                let effort = ReasoningEffort::from_str_lossy(&value).ok_or_else(|| {
                    anyhow!(
                        "invalid --reasoning value '{value}' (expected off, low, medium, or high)"
                    )
                })?;
                parsed.reasoning = Some(effort);
            }
            "--json" => parsed.json = true,
            "--auto-approve" | "--yolo" => parsed.auto_approve = true,
            "-h" | "--help" => parsed.help = true,
            other => return Err(anyhow!("unknown argument: {other}")),
        }
    }

    Ok(parsed)
}

fn print_usage() {
    println!(
        "\
ruy - minimal terminal coding agent

Usage:
  ruy [OPTIONS]

Options:
  -p, --prompt <TEXT>      Run a single prompt headlessly and exit
      --provider <ID>      Override LLM provider (anthropic, openai, gemini, mistral, openrouter, deepseek, xai, gateway, opencode, opencode-go, ollama)
      --model <ID>         Override the model ID for this run
      --reasoning <LEVEL>  Set reasoning effort (off, low, medium, high)
      --json               Emit JSON result in --prompt mode
      --auto-approve       Auto-approve all tool calls (--yolo alias)
  -h, --help               Print help and exit"
    );
}

#[tokio::main]
async fn main() -> Result<()> {
    let args = parse_args(std::env::args().skip(1))?;
    if args.help {
        print_usage();
        return Ok(());
    }

    ruy::config::load_dotenv();

    let provider: Arc<dyn LlmProvider> = if let Some(ref raw_provider) = args.provider {
        let kind = ProviderKind::from_id(raw_provider).ok_or_else(|| {
            anyhow!(
                "unknown --provider '{raw_provider}' (expected anthropic, openai, gemini, mistral, openrouter, deepseek, xai, gateway, opencode, opencode-go, or ollama)"
            )
        })?;
        let reasoning = args.reasoning.unwrap_or_else(reasoning_effort_from_env);
        build_provider_for_kind(kind, args.model.as_deref(), reasoning)?
    } else {
        match build_provider_from_env(args.model.as_deref(), args.reasoning) {
            Ok(provider) => provider,
            Err(_) => match args.model {
                Some(model) => Arc::new(MockProvider::with_model(model)),
                None => Arc::new(MockProvider::default()),
            },
        }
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
    let telemetry = TelemetrySink::default_path()
        .ok()
        .map(|path| Arc::new(TelemetrySink::with_jsonl(path)));

    if let Some(prompt) = args.prompt {
        let options = AgentOptions {
            policy: PermissionPolicy::allow_all(),
            session_store,
            skills_prompt,
            hooks,
            telemetry,
            ..AgentOptions::default()
        };

        let result = run_headless_prompt(prompt, provider, tools, options, !args.json).await?;
        if args.json {
            use std::io::Write;
            let mut stdout = std::io::stdout().lock();
            writeln!(stdout, "{}", serde_json::to_string_pretty(&result)?)?;
            stdout.flush()?;
        } else if let Some(ref err) = result.error {
            eprintln!("Error: {err}");
        }
        return Ok(());
    }

    #[cfg(feature = "tui")]
    {
        let policy = if args.auto_approve {
            PermissionPolicy::allow_all()
        } else {
            PermissionPolicy::default()
        };
        let options = AgentOptions {
            policy,
            session_store,
            skills_prompt,
            hooks,
            telemetry,
            ..AgentOptions::default()
        };

        ruy::tui::run(
            provider,
            tools,
            sandbox,
            ruy::core::AgentBudget::default(),
            options,
        )
        .await?;
    }

    #[cfg(not(feature = "tui"))]
    {
        let _ = (sandbox, session_store, skills_prompt, hooks, telemetry, provider, tools);
        println!("ruy built in headless mode (TUI feature disabled); pass -p <prompt> or --help");
    }

    Ok(())
}
