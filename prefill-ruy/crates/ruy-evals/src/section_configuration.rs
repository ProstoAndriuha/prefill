use super::*;

pub(super) const DEFAULT_RUY_BIN: &str = "./target/release/ruy";

pub(super) const DEFAULT_HARNESS: &str = "ruy";

pub(super) const DEFAULT_TIMEOUT_SECS: u64 = 180;

pub(super) const VERIFY_TIMEOUT_SECS: u64 = 60;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EvalTask {
    pub id: String,
    pub prompt: String,
    #[serde(default)]
    pub setup_files: Vec<(String, String)>,
    #[serde(default)]
    pub expected_substrings: Vec<String>,
    #[serde(default)]
    pub expected_files: Vec<(String, String)>,
    #[serde(default)]
    pub verify_cmd: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TokenUsage {
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write: u64,
}

impl TokenUsage {
    pub(super) fn total(&self) -> u64 {
        self.input
            .saturating_add(self.output)
            .saturating_add(self.cache_read)
            .saturating_add(self.cache_write)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HeadlessMetrics {
    pub turns: u32,
    pub total_usage: TokenUsage,
    pub cache_hit_ratio: f64,
    pub tool_calls: u32,
    pub tool_errors: u32,
    pub tool_error_rate: f64,
    pub ttft_ms: Option<u64>,
    pub duration_ms: u64,
    pub compactions: u32,
    pub stop_reason: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HeadlessOutput {
    pub version: String,
    pub provider: String,
    pub model: String,
    pub final_text: String,
    pub metrics: HeadlessMetrics,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EvalCaseResult {
    pub id: String,
    pub passed: bool,
    pub failure_reasons: Vec<String>,
    pub turns: u32,
    pub total_tokens: u64,
    pub cache_hit_ratio: f64,
    pub tool_calls: u32,
    pub tool_errors: u32,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EvalReport {
    pub harness: String,
    pub model: String,
    pub total: usize,
    pub passed: usize,
    pub pass_rate: f64,
    pub total_tokens: u64,
    pub cache_hit_ratio: f64,
    pub tool_calls: u32,
    pub tool_errors: u32,
    pub tool_error_rate: f64,
    pub avg_duration_ms: f64,
    pub cases: Vec<EvalCaseResult>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct CliArgs {
    pub(super) suite: Option<PathBuf>,
    pub(super) ruy_bin: PathBuf,
    pub(super) external_cmd: Option<String>,
    pub(super) harness: String,
    pub(super) provider: Option<String>,
    pub(super) model: Option<String>,
    pub(super) reasoning: Option<String>,
    pub(super) timeout_secs: u64,
    pub(super) json: bool,
    pub(super) output: Option<PathBuf>,
    pub(super) help: bool,
}

impl Default for CliArgs {
    fn default() -> Self {
        Self {
            suite: None,
            ruy_bin: PathBuf::from(DEFAULT_RUY_BIN),
            external_cmd: None,
            harness: DEFAULT_HARNESS.to_string(),
            provider: None,
            model: None,
            reasoning: None,
            timeout_secs: DEFAULT_TIMEOUT_SECS,
            json: false,
            output: None,
            help: false,
        }
    }
}

pub(super) fn next_val(
    iter: &mut impl Iterator<Item = String>,
    flag: &str,
) -> Result<String, String> {
    iter.next()
        .ok_or_else(|| format!("missing value for {flag}"))
}

pub(super) fn parse_args<I: IntoIterator<Item = String>>(args: I) -> Result<CliArgs, String> {
    let mut parsed = CliArgs::default();
    let mut iter = args.into_iter();
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--suite" => parsed.suite = Some(PathBuf::from(next_val(&mut iter, "--suite")?)),
            "--ruy-bin" => parsed.ruy_bin = PathBuf::from(next_val(&mut iter, "--ruy-bin")?),
            "--external-cmd" => parsed.external_cmd = Some(next_val(&mut iter, "--external-cmd")?),
            "--harness" => parsed.harness = next_val(&mut iter, "--harness")?,
            "--provider" => parsed.provider = Some(next_val(&mut iter, "--provider")?),
            "--model" => parsed.model = Some(next_val(&mut iter, "--model")?),
            "--reasoning" => parsed.reasoning = Some(next_val(&mut iter, "--reasoning")?),
            "--timeout" => {
                let raw = next_val(&mut iter, "--timeout")?;
                parsed.timeout_secs = raw
                    .parse::<u64>()
                    .map_err(|_| format!("invalid --timeout '{raw}'"))?;
            }
            "--json" => parsed.json = true,
            "--output" => parsed.output = Some(PathBuf::from(next_val(&mut iter, "--output")?)),
            "-h" | "--help" => parsed.help = true,
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    Ok(parsed)
}

pub(super) fn usage() -> &'static str {
    "\
Usage: ruy-evals [OPTIONS]

Options:
      --suite <JSON_PATH>     Path to a JSON file containing EvalTask entries
      --ruy-bin <PATH>        Path to ruy binary (default: ./target/release/ruy)
      --external-cmd <CMD>    Shell command template ({prompt}, {workdir} substituted)
      --harness <NAME>        Harness label for report (default: ruy)
      --provider <NAME>       Provider override forwarded to ruy
      --model <NAME>          Model override forwarded to ruy
      --reasoning <LEVEL>     Reasoning level forwarded to ruy
      --timeout <SECS>        Per-task timeout in seconds (default: 180)
      --json                  Emit JSON EvalReport to stdout
      --output <PATH>         Write pretty JSON EvalReport to PATH
  -h, --help                  Print help"
}

pub(super) fn default_suite() -> Vec<EvalTask> {
    vec![
        EvalTask {
            id: "reply-ok".to_string(),
            prompt: "Reply with OK".to_string(),
            setup_files: Vec::new(),
            expected_substrings: vec!["OK".to_string()],
            expected_files: Vec::new(),
            verify_cmd: None,
        },
        EvalTask {
            id: "read-note".to_string(),
            prompt: "Read note.txt and repeat its secret word.".to_string(),
            setup_files: vec![("note.txt".to_string(), "cobalt\n".to_string())],
            expected_substrings: vec!["cobalt".to_string()],
            expected_files: Vec::new(),
            verify_cmd: None,
        },
    ]
}

pub(super) fn parse_headless_output(stdout: &str) -> Result<HeadlessOutput, String> {
    let trimmed = stdout.trim();
    if let Ok(parsed) = serde_json::from_str::<HeadlessOutput>(trimmed) {
        return Ok(parsed);
    }
    for line in trimmed.lines().rev() {
        let candidate = line.trim();
        if candidate.starts_with('{')
            && let Ok(parsed) = serde_json::from_str::<HeadlessOutput>(candidate)
        {
            return Ok(parsed);
        }
    }
    Err("stdout did not contain valid HeadlessOutput JSON".to_string())
}

pub(super) fn setup_files(workspace: &Path, task: &EvalTask) -> Result<(), String> {
    for (rel, content) in &task.setup_files {
        let target = workspace.join(rel);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)
                .map_err(|err| format!("failed to create {}: {err}", parent.display()))?;
        }
        fs::write(&target, content)
            .map_err(|err| format!("failed to write {}: {err}", target.display()))?;
    }
    Ok(())
}

pub(super) fn verify_task_outputs(
    task: &EvalTask,
    workspace: &Path,
    final_text: &str,
) -> Vec<String> {
    let mut reasons = Vec::new();
    for expected in &task.expected_substrings {
        if !final_text.contains(expected) {
            reasons.push(format!("missing substring {expected:?}"));
        }
    }
    for (rel, expected_content) in &task.expected_files {
        match fs::read_to_string(workspace.join(rel)) {
            Ok(actual) if actual.contains(expected_content) => {}
            Ok(_) => reasons.push(format!("file {rel:?} missing {expected_content:?}")),
            Err(err) => reasons.push(format!("file {rel:?} unreadable: {err}")),
        }
    }
    reasons
}

pub(super) async fn run_verify_cmd(workspace: &Path, cmd: &str) -> Result<(), String> {
    let fut = Command::new("sh")
        .arg("-c")
        .arg(cmd)
        .current_dir(workspace)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .output();
    match tokio::time::timeout(Duration::from_secs(VERIFY_TIMEOUT_SECS), fut).await {
        Ok(Ok(out)) if out.status.success() => Ok(()),
        Ok(Ok(out)) => Err(format!("verify_cmd failed with status {}", out.status)),
        Ok(Err(err)) => Err(format!("verify_cmd spawn failed: {err}")),
        Err(_) => Err(format!("verify_cmd timed out after {VERIFY_TIMEOUT_SECS}s")),
    }
}
