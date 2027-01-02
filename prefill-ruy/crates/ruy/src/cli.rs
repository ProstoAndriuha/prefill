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
mod tests;
