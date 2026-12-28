use crate::error::RuyError;
use crate::types::ReasoningEffort;

pub const DEFAULT_MAX_TURNS: usize = 40;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CliArgs {
    pub daemon: bool,
    pub runner: bool,
    pub connect_url: Option<String>,
    pub runner_token: Option<String>,
    pub thread_id: Option<String>,
    pub workspace: Option<String>,
    pub prompt: Option<String>,
    pub json: bool,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub base_url: Option<String>,
    pub reasoning: ReasoningEffort,
    pub max_turns: usize,
    pub session: Option<String>,
    pub continue_session: bool,
    pub resume: Option<String>,
    pub images: Vec<String>,
    pub permission_mode: Option<String>,
    pub sandbox: bool,
    pub no_instructions: bool,
    pub version: bool,
    pub help: bool,
}

impl Default for CliArgs {
    fn default() -> Self {
        Self {
            daemon: false,
            runner: false,
            connect_url: None,
            runner_token: None,
            thread_id: None,
            workspace: None,
            prompt: None,
            json: false,
            provider: None,
            model: None,
            base_url: None,
            reasoning: ReasoningEffort::default(),
            max_turns: DEFAULT_MAX_TURNS,
            session: None,
            continue_session: false,
            resume: None,
            images: Vec::new(),
            permission_mode: None,
            sandbox: false,
            no_instructions: false,
            version: false,
            help: false,
        }
    }
}

impl CliArgs {
    pub fn parse_from<I, S>(args: I) -> Result<Self, RuyError>
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        let mut parsed = Self::default();
        let mut iter = args.into_iter().map(Into::into);
        let mut first = true;

        while let Some(arg) = iter.next() {
            if first && arg == "daemon" {
                parsed.daemon = true;
                first = false;
                continue;
            }
            if first && arg == "runner" {
                parsed.runner = true;
                first = false;
                continue;
            }
            first = false;
            match arg.as_str() {
                "--connect" => parsed.connect_url = Some(next_value(&mut iter, "--connect")?),
                "--token" => parsed.runner_token = Some(next_value(&mut iter, "--token")?),
                "--thread-id" => parsed.thread_id = Some(next_value(&mut iter, "--thread-id")?),
                "--workspace" => parsed.workspace = Some(next_value(&mut iter, "--workspace")?),
                "--prompt" | "-p" => parsed.prompt = Some(next_value(&mut iter, "--prompt")?),
                "--json" => parsed.json = true,
                "--provider" => parsed.provider = Some(next_value(&mut iter, "--provider")?),
                "--model" => parsed.model = Some(next_value(&mut iter, "--model")?),
                "--base-url" => parsed.base_url = Some(next_value(&mut iter, "--base-url")?),
                "--reasoning" => {
                    let raw = next_value(&mut iter, "--reasoning")?;
                    parsed.reasoning = ReasoningEffort::parse(&raw)?;
                }
                "--max-turns" => {
                    let raw = next_value(&mut iter, "--max-turns")?;
                    let turns = raw.parse::<usize>().ok().filter(|&n| n > 0).ok_or_else(|| {
                        RuyError::InvalidArg(format!(
                            "invalid --max-turns value '{raw}': expected a positive whole number (for example, --max-turns 5)"
                        ))
                    })?;
                    parsed.max_turns = turns;
                }
                "--session" => parsed.session = Some(next_value(&mut iter, "--session")?),
                "--continue" | "-c" => parsed.continue_session = true,
                "--resume" | "-r" => parsed.resume = Some(next_value(&mut iter, "--resume")?),
                "--image" | "-i" => parsed.images.push(next_value(&mut iter, "--image")?),
                "--permission-mode" | "--mode" => {
                    parsed.permission_mode = Some(next_value(&mut iter, "--permission-mode")?)
                }
                "--sandbox" => parsed.sandbox = true,
                "--no-instructions" => parsed.no_instructions = true,
                "--version" | "-V" => parsed.version = true,
                "--help" | "-h" => parsed.help = true,
                other => return Err(RuyError::InvalidArg(other.to_string())),
            }
        }

        Ok(parsed)
    }

    pub fn usage() -> &'static str {
        "\
Usage: ruy [OPTIONS]

Options:
  -p, --prompt <TEXT>          Run a single prompt in headless mode (reads piped stdin too)
      --json                   Emit structured JSON output
      --provider <NAME>        Provider (anthropic | openai | gemini | mistral | openrouter |
                                         deepseek | xai | gateway | opencode | opencode-go | ollama)
      --model <NAME>           Model identifier
      --base-url <URL>         Custom OpenAI-compatible base URL
      --reasoning <LEVEL>      Reasoning effort: off | low | medium | high (default: low)
      --max-turns <N>          Maximum agent turns (default: 40)
      --session <PATH>         Write JSONL session log to PATH
  -c, --continue               Resume the most recent saved session
  -r, --resume <ID|PATH>       Resume a specific saved session by ID or path
  -i, --image <PATH>           Attach an image (png/jpg/gif/webp); repeatable
      --mode <MODE>            Permission mode: plan | ask | build | auto
      --sandbox                Run bash commands inside OS sandbox (Seatbelt/bwrap)
      --no-instructions        Skip loading AGENTS.md / CLAUDE.md and skills
  -V, --version                Print version
  -h, --help                   Print help"
    }
}

fn next_value(iter: &mut impl Iterator<Item = String>, flag: &str) -> Result<String, RuyError> {
    iter.next()
        .ok_or_else(|| RuyError::InvalidArg(format!("missing value for {flag}")))
}

#[cfg(test)]
mod tests {
    use super::{CliArgs, DEFAULT_MAX_TURNS};
    use crate::types::ReasoningEffort;

    #[test]
    fn parses_all_supported_flags() {
        let args = CliArgs::parse_from([
            "--prompt",
            "fix the bug",
            "--json",
            "--provider",
            "anthropic",
            "--model",
            "claude-sonnet-4-6",
            "--base-url",
            "https://api.example.com/v1",
            "--reasoning",
            "high",
            "--max-turns",
            "12",
            "--session",
            "/tmp/ruy-session.jsonl",
        ])
        .unwrap();

        assert_eq!(args.prompt.as_deref(), Some("fix the bug"));
        assert!(args.json);
        assert_eq!(args.provider.as_deref(), Some("anthropic"));
        assert_eq!(args.model.as_deref(), Some("claude-sonnet-4-6"));
        assert_eq!(args.base_url.as_deref(), Some("https://api.example.com/v1"));
        assert_eq!(args.reasoning, ReasoningEffort::High);
        assert_eq!(args.max_turns, 12);
        assert_eq!(args.session.as_deref(), Some("/tmp/ruy-session.jsonl"));
    }

    #[test]
    fn defaults_when_no_args_given() {
        let args = CliArgs::parse_from(Vec::<String>::new()).unwrap();
        assert_eq!(args.prompt, None);
        assert!(!args.json);
        assert_eq!(args.reasoning, ReasoningEffort::Low);
        assert_eq!(args.max_turns, DEFAULT_MAX_TURNS);
    }

    #[test]
    fn rejects_unknown_flag_missing_value_and_invalid_max_turns() {
        assert!(CliArgs::parse_from(["--nope"]).is_err());
        assert!(CliArgs::parse_from(["--prompt"]).is_err());

        let missing = CliArgs::parse_from(["--max-turns"])
            .unwrap_err()
            .to_string();
        assert!(
            missing.contains("missing value for --max-turns"),
            "{missing}"
        );

        for bad in ["0", "-1", "1.5", "abc"] {
            let err = CliArgs::parse_from(["--max-turns", bad])
                .unwrap_err()
                .to_string();
            assert!(
                err.contains("--max-turns"),
                "missing flag name for {bad}: {err}"
            );
            assert!(err.contains(bad), "missing rejected value for {bad}: {err}");
            assert!(
                err.contains("positive whole number"),
                "missing constraint explanation for {bad}: {err}"
            );
            assert!(
                err.contains("--max-turns 5"),
                "missing example for {bad}: {err}"
            );
        }
    }

    #[test]
    fn accepts_minimum_valid_max_turns() {
        let args = CliArgs::parse_from(["--max-turns", "1"]).unwrap();
        assert_eq!(args.max_turns, 1);
    }
}
