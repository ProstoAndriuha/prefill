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
            let (flag, inline_value) = if arg.starts_with("--") {
                match arg.split_once('=') {
                    Some((k, v)) => (k, Some(v)),
                    None => (arg.as_str(), None),
                }
            } else {
                (arg.as_str(), None)
            };
            match flag {
                "--connect" => {
                    parsed.connect_url = Some(take_value(&mut iter, "--connect", inline_value)?)
                }
                "--token" => {
                    parsed.runner_token = Some(take_value(&mut iter, "--token", inline_value)?)
                }
                "--thread-id" => {
                    parsed.thread_id = Some(take_value(&mut iter, "--thread-id", inline_value)?)
                }
                "--workspace" => {
                    parsed.workspace = Some(take_value(&mut iter, "--workspace", inline_value)?)
                }
                "--prompt" | "-p" => {
                    parsed.prompt = Some(take_value(&mut iter, "--prompt", inline_value)?)
                }
                "--json" => {
                    reject_inline_value("--json", inline_value)?;
                    parsed.json = true;
                }
                "--provider" => {
                    parsed.provider = Some(take_value(&mut iter, "--provider", inline_value)?)
                }
                "--model" => parsed.model = Some(take_value(&mut iter, "--model", inline_value)?),
                "--base-url" => {
                    parsed.base_url = Some(take_value(&mut iter, "--base-url", inline_value)?)
                }
                "--reasoning" => {
                    let raw = take_value(&mut iter, "--reasoning", inline_value)?;
                    parsed.reasoning = ReasoningEffort::parse(&raw)?;
                }
                "--max-turns" => {
                    let raw = take_value(&mut iter, "--max-turns", inline_value)?;
                    let turns = raw.parse::<usize>().ok().filter(|&n| n > 0).ok_or_else(|| {
                        RuyError::InvalidArg(format!(
                            "invalid --max-turns value '{raw}': expected a positive whole number (for example, --max-turns 5)"
                        ))
                    })?;
                    parsed.max_turns = turns;
                }
                "--session" => {
                    parsed.session = Some(take_value(&mut iter, "--session", inline_value)?)
                }
                "--continue" | "-c" => {
                    reject_inline_value(flag, inline_value)?;
                    parsed.continue_session = true;
                }
                "--resume" | "-r" => {
                    parsed.resume = Some(take_value(&mut iter, "--resume", inline_value)?)
                }
                "--image" | "-i" => {
                    parsed
                        .images
                        .push(take_value(&mut iter, "--image", inline_value)?)
                }
                "--permission-mode" | "--mode" => {
                    parsed.permission_mode =
                        Some(take_value(&mut iter, "--permission-mode", inline_value)?)
                }
                "--sandbox" => {
                    reject_inline_value("--sandbox", inline_value)?;
                    parsed.sandbox = true;
                }
                "--no-instructions" => {
                    reject_inline_value("--no-instructions", inline_value)?;
                    parsed.no_instructions = true;
                }
                "--version" | "-V" => {
                    reject_inline_value(flag, inline_value)?;
                    parsed.version = true;
                }
                "--help" | "-h" => {
                    reject_inline_value(flag, inline_value)?;
                    parsed.help = true;
                }
                _ => return Err(RuyError::InvalidArg(arg)),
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

fn take_value(
    iter: &mut impl Iterator<Item = String>,
    flag: &str,
    inline_value: Option<&str>,
) -> Result<String, RuyError> {
    if let Some(value) = inline_value {
        if value.is_empty() {
            return Err(RuyError::InvalidArg(format!("missing value for {flag}")));
        }
        return Ok(value.to_string());
    }
    next_value(iter, flag)
}

fn reject_inline_value(flag: &str, inline_value: Option<&str>) -> Result<(), RuyError> {
    if inline_value.is_some() {
        return Err(RuyError::InvalidArg(format!(
            "{flag} does not take a value"
        )));
    }
    Ok(())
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

    #[test]
    fn parses_inline_equals_flags_and_values_containing_equals() {
        let args = CliArgs::parse_from([
            "--connect=https://host.example/ws?a=1&b=2",
            "--token=tok=en",
            "--thread-id=th_123",
            "--workspace=/tmp/my=ws",
            "--prompt=a=b",
            "--provider=anthropic",
            "--model=claude-sonnet-4-6",
            "--base-url=https://example.com?a=1",
            "--reasoning=medium",
            "--max-turns=5",
            "--session=/tmp/s.jsonl",
            "--resume=sess=1",
            "--image=/tmp/img=1.png",
            "--mode=plan",
        ])
        .unwrap();

        assert_eq!(
            args.connect_url.as_deref(),
            Some("https://host.example/ws?a=1&b=2")
        );
        assert_eq!(args.runner_token.as_deref(), Some("tok=en"));
        assert_eq!(args.thread_id.as_deref(), Some("th_123"));
        assert_eq!(args.workspace.as_deref(), Some("/tmp/my=ws"));
        assert_eq!(args.prompt.as_deref(), Some("a=b"));
        assert_eq!(args.provider.as_deref(), Some("anthropic"));
        assert_eq!(args.model.as_deref(), Some("claude-sonnet-4-6"));
        assert_eq!(args.base_url.as_deref(), Some("https://example.com?a=1"));
        assert_eq!(args.reasoning, ReasoningEffort::Medium);
        assert_eq!(args.max_turns, 5);
        assert_eq!(args.session.as_deref(), Some("/tmp/s.jsonl"));
        assert_eq!(args.resume.as_deref(), Some("sess=1"));
        assert_eq!(args.images, vec!["/tmp/img=1.png"]);
        assert_eq!(args.permission_mode.as_deref(), Some("plan"));
    }

    #[test]
    fn rejects_invalid_inline_equals_values() {
        let zero_turns = CliArgs::parse_from(["--max-turns=0"])
            .unwrap_err()
            .to_string();
        assert!(zero_turns.contains("invalid --max-turns value '0'"), "{zero_turns}");
        assert!(zero_turns.contains("positive whole number"), "{zero_turns}");

        let empty_val = CliArgs::parse_from(["--model="]).unwrap_err().to_string();
        assert!(empty_val.contains("missing value for --model"), "{empty_val}");

        for bool_flag in [
            "--json=foo",
            "--continue=true",
            "--sandbox=1",
            "--no-instructions=yes",
            "--version=1",
            "--help=1",
        ] {
            let err = CliArgs::parse_from([bool_flag]).unwrap_err().to_string();
            assert!(
                err.contains("does not take a value"),
                "unexpected error for {bool_flag}: {err}"
            );
        }

        assert!(CliArgs::parse_from(["--unknown=value"]).is_err());
    }
}
