use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use anyhow::{anyhow, Context, Result};
use ruy::ai::{
    build_provider_for_kind, build_provider_from_env, LlmProvider, MockProvider, ProviderKind,
    ReasoningEffort,
};
use ruy::core::{run_headless_prompt, AgentOptions, HeadlessRunResult, PermissionPolicy};
use ruy::telemetry::{TelemetrySink, TelemetrySummary};
use ruy::tools::{LocalSandbox, LocalToolExecutor};
use serde::{Deserialize, Serialize};
use tokio::process::Command;

const OUTPUT_PREVIEW_CHARS: usize = 160;
const VERIFY_SNIPPET_CHARS: usize = 240;
const DEFAULT_TIMEOUT_SECS: u64 = 180;
const VERIFY_TIMEOUT_SECS: u64 = 60;
const DEFAULT_HARNESS_NAME: &str = "ruy";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvalTask {
    pub id: String,
    pub prompt: String,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub setup_files: Vec<(String, String)>,
    #[serde(default)]
    pub expected_substrings: Vec<String>,
    #[serde(default)]
    pub expected_files: Vec<(String, String)>,
    #[serde(default)]
    pub verify_cmd: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EvalCaseResult {
    pub id: String,
    pub category: Option<String>,
    pub passed: bool,
    pub failure_reasons: Vec<String>,
    pub duration_ms: u64,
    pub ttft_ms: Option<u64>,
    pub cost_usd: f64,
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    pub cached_tokens: u64,
    pub total_tokens: u64,
    pub turns: usize,
    pub tool_calls: usize,
    pub tool_errors: usize,
    pub verify_passed: Option<bool>,
    pub output_preview: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct EvalReport {
    pub harness: String,
    pub model: String,
    pub total: usize,
    pub passed: usize,
    pub pass_rate: f64,
    pub total_cost_usd: f64,
    pub cost_per_solved_usd: Option<f64>,
    pub total_prompt_tokens: u64,
    pub total_completion_tokens: u64,
    pub total_cached_tokens: u64,
    pub total_tokens: u64,
    pub tokens_per_solved: Option<f64>,
    pub cache_hit_ratio: f64,
    pub avg_turns: f64,
    pub avg_tool_calls: f64,
    pub avg_duration_ms: f64,
    pub telemetry: TelemetrySummary,
    pub cases: Vec<EvalCaseResult>,
}

#[derive(Debug, PartialEq, Eq)]
struct CliArgs {
    suite: Option<PathBuf>,
    mock: bool,
    provider: Option<String>,
    model: Option<String>,
    reasoning: Option<ReasoningEffort>,
    harness_name: String,
    external_cmd: Option<String>,
    timeout_secs: u64,
    output: Option<PathBuf>,
    json: bool,
    help: bool,
}

impl Default for CliArgs {
    fn default() -> Self {
        Self {
            suite: None,
            mock: false,
            provider: None,
            model: None,
            reasoning: None,
            harness_name: DEFAULT_HARNESS_NAME.to_string(),
            external_cmd: None,
            timeout_secs: DEFAULT_TIMEOUT_SECS,
            output: None,
            json: false,
            help: false,
        }
    }
}

fn parse_args<I: IntoIterator<Item = String>>(args: I) -> Result<CliArgs> {
    let mut parsed = CliArgs::default();
    let mut iter = args.into_iter();

    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--suite" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for --suite"))?;
                parsed.suite = Some(PathBuf::from(value));
            }
            "--mock" => parsed.mock = true,
            "--provider" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for --provider"))?;
                parsed.provider = Some(value);
            }
            "--model" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for --model"))?;
                parsed.model = Some(value);
            }
            "--reasoning" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for --reasoning"))?;
                let effort = ReasoningEffort::from_str_lossy(&value).ok_or_else(|| {
                    anyhow!("invalid --reasoning value '{value}': expected off|low|medium|high")
                })?;
                parsed.reasoning = Some(effort);
            }
            "--harness-name" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for --harness-name"))?;
                parsed.harness_name = value;
            }
            "--external-cmd" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for --external-cmd"))?;
                parsed.external_cmd = Some(value);
            }
            "--timeout-secs" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for --timeout-secs"))?;
                let secs: u64 = value
                    .parse()
                    .with_context(|| format!("invalid --timeout-secs value '{value}'"))?;
                parsed.timeout_secs = secs;
            }
            "--output" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for --output"))?;
                parsed.output = Some(PathBuf::from(value));
            }
            "--json" => parsed.json = true,
            "-h" | "--help" => parsed.help = true,
            other => return Err(anyhow!("unknown argument: {other}")),
        }
    }

    Ok(parsed)
}

fn print_usage() {
    println!(
        "\
ruy-evals - benchmark harness for ruy

Usage:
  ruy-evals [OPTIONS]

Options:
      --suite <PATH>             Path to a JSON file containing EvalTask entries
      --mock                     Force MockProvider (offline evaluation)
      --provider <ID>            Provider ID (e.g. opencode-go, openai, anthropic, gateway)
      --model <ID>               Override the model ID for this run
      --reasoning <LEVEL>        Reasoning effort: off|low|medium|high
      --harness-name <NAME>      Harness name recorded in EvalReport (default: ruy)
      --external-cmd <TEMPLATE>  External CLI command template (uses EVAL_PROMPT/EVAL_WORKDIR and {{prompt}}/{{workdir}})
      --timeout-secs <SECS>      Per-task timeout in seconds (default: 180)
      --output <PATH>            Write pretty JSON EvalReport to PATH
      --json                     Emit JSON EvalReport instead of human-readable summary
  -h, --help                     Print help and exit"
    );
}

fn default_suite() -> Vec<EvalTask> {
    vec![
        EvalTask {
            id: "summarize-readme".into(),
            prompt: "Summarize README.md and mention Demo Project.".into(),
            category: Some("reading".into()),
            setup_files: vec![(
                "README.md".into(),
                "# Demo Project\nA small utility crate for ruy evals.\n".into(),
            )],
            expected_substrings: vec!["Demo Project".into()],
            expected_files: Vec::new(),
            verify_cmd: None,
        },
        EvalTask {
            id: "read-and-explain".into(),
            prompt: "Inspect src/lib.rs and explain what add returns.".into(),
            category: Some("reading".into()),
            setup_files: vec![(
                "src/lib.rs".into(),
                "pub fn add(a: i32, b: i32) -> i32 {\n    a + b\n}\n".into(),
            )],
            expected_substrings: vec!["add".into()],
            expected_files: Vec::new(),
            verify_cmd: None,
        },
        EvalTask {
            id: "create-hello-file".into(),
            prompt: "Create hello.txt containing hello world.".into(),
            category: Some("editing".into()),
            setup_files: Vec::new(),
            expected_substrings: Vec::new(),
            expected_files: vec![("hello.txt".into(), "hello".into())],
            verify_cmd: None,
        },
    ]
}

fn truncate_single_line(text: &str, max_chars: usize) -> String {
    let single_line = text.trim().replace(['\r', '\n'], " ");
    let mut chars = single_line.chars();
    let head: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{head}...")
    } else {
        head
    }
}

fn preview_text(text: &str) -> String {
    truncate_single_line(text, OUTPUT_PREVIEW_CHARS)
}

async fn run_verify_cmd(workspace: &Path, verify_cmd: &str) -> (bool, Option<String>) {
    let fut = Command::new("sh")
        .arg("-c")
        .arg(verify_cmd)
        .current_dir(workspace)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .output();

    match tokio::time::timeout(Duration::from_secs(VERIFY_TIMEOUT_SECS), fut).await {
        Ok(Ok(output)) if output.status.success() => (true, None),
        Ok(Ok(output)) => {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let stdout = String::from_utf8_lossy(&output.stdout);
            let raw = if !stderr.trim().is_empty() {
                stderr.as_ref()
            } else {
                stdout.as_ref()
            };
            let snippet = truncate_single_line(raw, VERIFY_SNIPPET_CHARS);
            let code = output
                .status
                .code()
                .map(|c| c.to_string())
                .unwrap_or_else(|| "signal".into());
            let reason = if snippet.is_empty() {
                format!("verify_cmd failed (exit {code})")
            } else {
                format!("verify_cmd failed (exit {code}): {snippet}")
            };
            (false, Some(reason))
        }
        Ok(Err(err)) => (false, Some(format!("verify_cmd spawn error: {err}"))),
        Err(_) => (
            false,
            Some(format!("verify_cmd timed out after {VERIFY_TIMEOUT_SECS}s")),
        ),
    }
}

fn score_task(
    task: &EvalTask,
    workspace: &Path,
    result: &HeadlessRunResult,
    verify_outcome: Option<(bool, Option<String>)>,
) -> EvalCaseResult {
    let mut failure_reasons = Vec::new();

    if let Some(ref err) = result.error {
        failure_reasons.push(format!("run error: {err}"));
    }

    for expected in &task.expected_substrings {
        if !result.final_text.contains(expected) {
            failure_reasons.push(format!("missing expected substring: {expected:?}"));
        }
    }

    for (rel_path, expected_content) in &task.expected_files {
        let full_path = workspace.join(rel_path);
        match fs::read_to_string(&full_path) {
            Ok(content) => {
                if !content.contains(expected_content) {
                    failure_reasons.push(format!(
                        "file {rel_path:?} missing expected content {expected_content:?}"
                    ));
                }
            }
            Err(err) => {
                failure_reasons.push(format!("expected file {rel_path:?} unreadable: {err}"));
            }
        }
    }

    let verify_passed = match verify_outcome {
        Some((ok, reason)) => {
            if let Some(r) = reason {
                failure_reasons.push(r);
            }
            Some(ok)
        }
        None => None,
    };

    EvalCaseResult {
        id: task.id.clone(),
        category: task.category.clone(),
        passed: failure_reasons.is_empty(),
        failure_reasons,
        duration_ms: result.duration_ms,
        ttft_ms: result.ttft_ms,
        cost_usd: result.cost_usd,
        prompt_tokens: result.prompt_tokens,
        completion_tokens: result.completion_tokens,
        cached_tokens: result.cached_tokens,
        total_tokens: result.prompt_tokens.saturating_add(result.completion_tokens),
        turns: result.turns,
        tool_calls: result.tool_calls.len(),
        tool_errors: result.tool_errors,
        verify_passed,
        output_preview: preview_text(&result.final_text),
    }
}

fn build_report(
    harness: String,
    model: String,
    cases: Vec<EvalCaseResult>,
    telemetry: TelemetrySummary,
) -> EvalReport {
    let total = cases.len();
    let passed = cases.iter().filter(|c| c.passed).count();
    let pass_rate = if total == 0 {
        0.0
    } else {
        passed as f64 / total as f64
    };
    let case_cost: f64 = cases.iter().map(|c| c.cost_usd).sum();
    let total_cost_usd = case_cost.max(telemetry.total_cost_usd);
    let cost_per_solved_usd = (passed > 0).then(|| total_cost_usd / passed as f64);

    let total_prompt_tokens: u64 = cases.iter().map(|c| c.prompt_tokens).sum();
    let total_completion_tokens: u64 = cases.iter().map(|c| c.completion_tokens).sum();
    let total_cached_tokens: u64 = cases.iter().map(|c| c.cached_tokens).sum();
    let total_tokens: u64 = cases.iter().map(|c| c.total_tokens).sum();
    let tokens_per_solved = (passed > 0).then(|| total_tokens as f64 / passed as f64);
    let cache_hit_ratio = if total_prompt_tokens == 0 {
        0.0
    } else {
        total_cached_tokens as f64 / total_prompt_tokens as f64
    };
    let avg_turns = if total == 0 {
        0.0
    } else {
        cases.iter().map(|c| c.turns as f64).sum::<f64>() / total as f64
    };
    let avg_tool_calls = if total == 0 {
        0.0
    } else {
        cases.iter().map(|c| c.tool_calls as f64).sum::<f64>() / total as f64
    };
    let avg_duration_ms = if total == 0 {
        0.0
    } else {
        cases.iter().map(|c| c.duration_ms as f64).sum::<f64>() / total as f64
    };

    EvalReport {
        harness,
        model,
        total,
        passed,
        pass_rate,
        total_cost_usd,
        cost_per_solved_usd,
        total_prompt_tokens,
        total_completion_tokens,
        total_cached_tokens,
        total_tokens,
        tokens_per_solved,
        cache_hit_ratio,
        avg_turns,
        avg_tool_calls,
        avg_duration_ms,
        telemetry,
        cases,
    }
}

fn create_task_workspace(task_id: &str) -> Result<PathBuf> {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let sanitized: String = task_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let dir = std::env::temp_dir().join(format!(
        "ruy-eval-{sanitized}-{}-{nanos}",
        std::process::id()
    ));
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn setup_task_files(workspace: &Path, task: &EvalTask) -> Result<()> {
    for (rel_path, content) in &task.setup_files {
        let full_path = workspace.join(rel_path);
        if let Some(parent) = full_path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&full_path, content)?;
    }
    Ok(())
}

fn failure_case(task: &EvalTask, reason: String, duration_ms: u64) -> EvalCaseResult {
    EvalCaseResult {
        id: task.id.clone(),
        category: task.category.clone(),
        passed: false,
        failure_reasons: vec![reason],
        duration_ms,
        ttft_ms: None,
        cost_usd: 0.0,
        prompt_tokens: 0,
        completion_tokens: 0,
        cached_tokens: 0,
        total_tokens: 0,
        turns: 0,
        tool_calls: 0,
        tool_errors: 0,
        verify_passed: None,
        output_preview: String::new(),
    }
}

async fn run_external_command(
    template: &str,
    prompt: &str,
    workspace: &Path,
    timeout_secs: u64,
) -> HeadlessRunResult {
    let workdir_str = workspace.to_string_lossy();
    let cmd_str = template
        .replace("{prompt}", prompt)
        .replace("{workdir}", &workdir_str);

    let started = Instant::now();
    let fut = Command::new("sh")
        .arg("-c")
        .arg(&cmd_str)
        .current_dir(workspace)
        .env("EVAL_PROMPT", prompt)
        .env("EVAL_WORKDIR", workspace)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .output();

    match tokio::time::timeout(Duration::from_secs(timeout_secs), fut).await {
        Ok(Ok(output)) => {
            let duration_ms = started.elapsed().as_millis() as u64;
            let final_text = String::from_utf8_lossy(&output.stdout).into_owned();
            let error = if output.status.success() {
                None
            } else {
                let stderr = String::from_utf8_lossy(&output.stderr);
                let raw = if !stderr.trim().is_empty() {
                    stderr.as_ref()
                } else {
                    final_text.as_str()
                };
                let snippet = truncate_single_line(raw, VERIFY_SNIPPET_CHARS);
                let code = output
                    .status
                    .code()
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| "signal".into());
                if snippet.is_empty() {
                    Some(format!("external command exited with {code}"))
                } else {
                    Some(format!("external command exited with {code}: {snippet}"))
                }
            };

            HeadlessRunResult {
                final_text,
                tool_calls: Vec::new(),
                tool_errors: 0,
                ttft_ms: None,
                prompt_tokens: 0,
                completion_tokens: 0,
                cached_tokens: 0,
                turns: 0,
                cost_usd: 0.0,
                duration_ms,
                error,
            }
        }
        Ok(Err(err)) => HeadlessRunResult {
            final_text: String::new(),
            tool_calls: Vec::new(),
            tool_errors: 0,
            ttft_ms: None,
            prompt_tokens: 0,
            completion_tokens: 0,
            cached_tokens: 0,
            turns: 0,
            cost_usd: 0.0,
            duration_ms: started.elapsed().as_millis() as u64,
            error: Some(format!("failed to spawn external command: {err}")),
        },
        Err(_) => HeadlessRunResult {
            final_text: String::new(),
            tool_calls: Vec::new(),
            tool_errors: 0,
            ttft_ms: None,
            prompt_tokens: 0,
            completion_tokens: 0,
            cached_tokens: 0,
            turns: 0,
            cost_usd: 0.0,
            duration_ms: started.elapsed().as_millis() as u64,
            error: Some(format!("timed out after {timeout_secs}s")),
        },
    }
}

async fn run_suite(
    tasks: &[EvalTask],
    provider: Arc<dyn LlmProvider>,
    harness_name: &str,
    timeout_secs: u64,
) -> Result<EvalReport> {
    let telemetry = Arc::new(TelemetrySink::in_memory());
    let mut cases = Vec::with_capacity(tasks.len());

    for task in tasks {
        let workspace = create_task_workspace(&task.id)?;
        setup_task_files(&workspace, task)?;

        let sandbox = Arc::new(LocalSandbox::new(workspace.clone())?);
        let tools = Arc::new(LocalToolExecutor::new(sandbox));
        let options = AgentOptions {
            policy: PermissionPolicy::allow_all(),
            telemetry: Some(Arc::clone(&telemetry)),
            ..AgentOptions::default()
        };

        let started = Instant::now();
        let fut = run_headless_prompt(
            task.prompt.clone(),
            Arc::clone(&provider),
            tools,
            options,
            false,
        );
        let case_result = match tokio::time::timeout(Duration::from_secs(timeout_secs), fut).await {
            Ok(Ok(run_result)) => {
                let verify_outcome = match task.verify_cmd.as_deref() {
                    Some(cmd) => Some(run_verify_cmd(&workspace, cmd).await),
                    None => None,
                };
                score_task(task, &workspace, &run_result, verify_outcome)
            }
            Ok(Err(err)) => failure_case(
                task,
                format!("harness error: {err}"),
                started.elapsed().as_millis() as u64,
            ),
            Err(_) => failure_case(
                task,
                format!("timed out after {timeout_secs}s"),
                started.elapsed().as_millis() as u64,
            ),
        };

        let _ = fs::remove_dir_all(&workspace);
        cases.push(case_result);
    }

    Ok(build_report(
        harness_name.to_string(),
        provider.model().to_string(),
        cases,
        telemetry.summary(),
    ))
}

async fn run_suite_external(
    tasks: &[EvalTask],
    cmd_template: &str,
    harness_name: &str,
    model_label: &str,
    timeout_secs: u64,
) -> Result<EvalReport> {
    let mut cases = Vec::with_capacity(tasks.len());

    for task in tasks {
        let workspace = create_task_workspace(&task.id)?;
        setup_task_files(&workspace, task)?;

        let run_result =
            run_external_command(cmd_template, &task.prompt, &workspace, timeout_secs).await;
        let verify_outcome = match task.verify_cmd.as_deref() {
            Some(cmd) => Some(run_verify_cmd(&workspace, cmd).await),
            None => None,
        };
        let case_result = score_task(task, &workspace, &run_result, verify_outcome);

        let _ = fs::remove_dir_all(&workspace);
        cases.push(case_result);
    }

    Ok(build_report(
        harness_name.to_string(),
        model_label.to_string(),
        cases,
        TelemetrySummary::default(),
    ))
}

fn fmt_opt_ms(value: Option<u64>) -> String {
    value
        .map(|ms| format!("{ms}ms"))
        .unwrap_or_else(|| "n/a".into())
}

fn format_report(report: &EvalReport) -> String {
    let mut out = String::new();
    out.push_str(&format!(
        "Eval Report (harness: {}, model: {})\n",
        report.harness, report.model
    ));
    out.push_str(&format!(
        "Pass rate: {}/{} ({:.1}%)\n",
        report.passed,
        report.total,
        report.pass_rate * 100.0
    ));
    let cost_per_solved = report
        .cost_per_solved_usd
        .map(|c| format!("${c:.6}"))
        .unwrap_or_else(|| "n/a".into());
    out.push_str(&format!(
        "Cost: ${:.6} total | {} per solved\n",
        report.total_cost_usd, cost_per_solved
    ));
    let tokens_per_solved = report
        .tokens_per_solved
        .map(|t| format!("{t:.0}"))
        .unwrap_or_else(|| "n/a".into());
    out.push_str(&format!(
        "Tokens: {} total (prompt={}, completion={}, cached={}, cache hit={:.1}%) | {} per solved\n",
        report.total_tokens,
        report.total_prompt_tokens,
        report.total_completion_tokens,
        report.total_cached_tokens,
        report.cache_hit_ratio * 100.0,
        tokens_per_solved,
    ));
    out.push_str(&format!(
        "Averages: turns={:.2} | tools={:.2} | duration={:.0}ms\n",
        report.avg_turns, report.avg_tool_calls, report.avg_duration_ms
    ));
    out.push_str(&format!(
        "TTFT: p50={} p95={} | Latency: p50={} p95={}\n",
        fmt_opt_ms(report.telemetry.ttft_p50_ms),
        fmt_opt_ms(report.telemetry.ttft_p95_ms),
        fmt_opt_ms(report.telemetry.latency_p50_ms),
        fmt_opt_ms(report.telemetry.latency_p95_ms),
    ));
    out.push_str(&format!(
        "Tools: {} calls, {} errors ({:.1}%)\n",
        report.telemetry.tool_calls,
        report.telemetry.tool_errors,
        report.telemetry.tool_error_rate() * 100.0
    ));

    out.push_str("\nCases:\n");
    for case in &report.cases {
        let status = if case.passed { "PASS" } else { "FAIL" };
        out.push_str(&format!(
            "  [{status}] {} ({}ms, turns={}, tools={}, tool_errors={}, tokens={})\n",
            case.id,
            case.duration_ms,
            case.turns,
            case.tool_calls,
            case.tool_errors,
            case.total_tokens
        ));
        if !case.passed {
            for reason in &case.failure_reasons {
                out.push_str(&format!("    - {reason}\n"));
            }
            if !case.output_preview.is_empty() {
                out.push_str(&format!("    output: {}\n", case.output_preview));
            }
        }
    }

    out
}

fn build_provider(args: &CliArgs) -> Result<Arc<dyn LlmProvider>> {
    if args.mock {
        return Ok(match &args.model {
            Some(model) => Arc::new(MockProvider::with_model(model.clone())),
            None => Arc::new(MockProvider::default()),
        });
    }

    if let Some(provider_id) = args.provider.as_deref() {
        let kind = ProviderKind::from_id(provider_id)
            .ok_or_else(|| anyhow!("unknown --provider '{provider_id}'"))?;
        let reasoning = args.reasoning.unwrap_or_default();
        return build_provider_for_kind(kind, args.model.as_deref(), reasoning);
    }

    build_provider_from_env(args.model.as_deref(), args.reasoning)
}

#[tokio::main]
async fn main() -> Result<()> {
    let args = parse_args(std::env::args().skip(1))?;
    if args.help {
        print_usage();
        return Ok(());
    }

    ruy::config::load_dotenv();

    let tasks: Vec<EvalTask> = match &args.suite {
        Some(path) => {
            let content = fs::read_to_string(path)
                .with_context(|| format!("failed to read suite {}", path.display()))?;
            serde_json::from_str(&content)
                .with_context(|| format!("failed to parse suite {}", path.display()))?
        }
        None => default_suite(),
    };

    let report = if let Some(cmd_template) = args.external_cmd.as_deref() {
        let model_label = args.model.as_deref().unwrap_or("external");
        run_suite_external(
            &tasks,
            cmd_template,
            &args.harness_name,
            model_label,
            args.timeout_secs,
        )
        .await?
    } else {
        let provider = build_provider(&args)?;
        run_suite(&tasks, provider, &args.harness_name, args.timeout_secs).await?
    };

    if let Some(output_path) = &args.output {
        if let Some(parent) = output_path.parent()
            && !parent.as_os_str().is_empty()
        {
            fs::create_dir_all(parent)?;
        }
        let pretty = serde_json::to_string_pretty(&report)?;
        fs::write(output_path, pretty)
            .with_context(|| format!("failed to write report to {}", output_path.display()))?;
    }

    if args.json {
        println!("{}", serde_json::to_string_pretty(&report)?);
    } else {
        print!("{}", format_report(&report));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_run_result(final_text: &str, error: Option<String>) -> HeadlessRunResult {
        HeadlessRunResult {
            final_text: final_text.into(),
            tool_calls: vec!["read_file".into()],
            tool_errors: 0,
            ttft_ms: Some(12),
            prompt_tokens: 10,
            completion_tokens: 5,
            cached_tokens: 4,
            turns: 1,
            cost_usd: 0.02,
            duration_ms: 40,
            error,
        }
    }

    #[test]
    fn cli_flag_parsing() {
        let args = parse_args(
            [
                "--suite",
                "bench.json",
                "--provider",
                "opencode-go",
                "--model",
                "deepseek/deepseek-v3",
                "--reasoning",
                "high",
                "--harness-name",
                "ruy-v2",
                "--external-cmd",
                "echo {prompt}",
                "--timeout-secs",
                "90",
                "--output",
                "out/report.json",
                "--json",
            ]
            .into_iter()
            .map(String::from),
        )
        .unwrap();

        assert_eq!(args.suite, Some(PathBuf::from("bench.json")));
        assert_eq!(args.provider.as_deref(), Some("opencode-go"));
        assert_eq!(args.model.as_deref(), Some("deepseek/deepseek-v3"));
        assert_eq!(args.reasoning, Some(ReasoningEffort::High));
        assert_eq!(args.harness_name, "ruy-v2");
        assert_eq!(args.external_cmd.as_deref(), Some("echo {prompt}"));
        assert_eq!(args.timeout_secs, 90);
        assert_eq!(args.output, Some(PathBuf::from("out/report.json")));
        assert!(args.json);

        let err = parse_args(["--reasoning", "extreme"].into_iter().map(String::from));
        assert!(err.is_err());

        let defaults = parse_args(Vec::<String>::new()).unwrap();
        assert_eq!(defaults.harness_name, "ruy");
        assert_eq!(defaults.timeout_secs, 180);
    }

    #[test]
    fn task_scoring_pass_and_fail() {
        let workspace = create_task_workspace("scoring").unwrap();
        fs::write(workspace.join("out.txt"), "hello world").unwrap();

        let passing_task = EvalTask {
            id: "pass-case".into(),
            prompt: "do it".into(),
            category: Some("unit".into()),
            setup_files: Vec::new(),
            expected_substrings: vec!["completed".into()],
            expected_files: vec![("out.txt".into(), "hello".into())],
            verify_cmd: None,
        };
        let pass_res = score_task(
            &passing_task,
            &workspace,
            &sample_run_result("task completed ok", None),
            None,
        );
        assert!(pass_res.passed);
        assert!(pass_res.failure_reasons.is_empty());
        assert_eq!(pass_res.total_tokens, 15);
        assert_eq!(pass_res.cached_tokens, 4);
        assert_eq!(pass_res.turns, 1);

        let failing_task = EvalTask {
            id: "fail-case".into(),
            prompt: "do it".into(),
            category: None,
            setup_files: Vec::new(),
            expected_substrings: vec!["missing-token".into()],
            expected_files: vec![
                ("out.txt".into(), "wrong-content".into()),
                ("nope.txt".into(), "x".into()),
            ],
            verify_cmd: None,
        };
        let fail_res = score_task(
            &failing_task,
            &workspace,
            &sample_run_result("something else", Some("boom".into())),
            None,
        );
        assert!(!fail_res.passed);
        assert_eq!(fail_res.failure_reasons.len(), 4);

        let _ = fs::remove_dir_all(&workspace);
    }

    #[tokio::test]
    async fn verify_cmd_pass_and_fail() {
        let workspace = create_task_workspace("verify-cmd").unwrap();
        fs::write(workspace.join("ok.txt"), "yes").unwrap();

        let (ok, reason) = run_verify_cmd(&workspace, "test -f ok.txt").await;
        assert!(ok);
        assert!(reason.is_none());

        let (fail_ok, fail_reason) =
            run_verify_cmd(&workspace, "echo 'bad state' >&2; exit 42").await;
        assert!(!fail_ok);
        let msg = fail_reason.unwrap();
        assert!(msg.contains("exit 42"));
        assert!(msg.contains("bad state"));

        let task = EvalTask {
            id: "verify-fail".into(),
            prompt: "do it".into(),
            category: Some("verify".into()),
            setup_files: Vec::new(),
            expected_substrings: Vec::new(),
            expected_files: Vec::new(),
            verify_cmd: Some("exit 1".into()),
        };
        let scored = score_task(
            &task,
            &workspace,
            &sample_run_result("ok", None),
            Some((false, Some(msg))),
        );
        assert!(!scored.passed);
        assert_eq!(scored.verify_passed, Some(false));

        let _ = fs::remove_dir_all(&workspace);
    }

    #[tokio::test]
    async fn external_cmd_execution_creates_file() {
        let tasks = vec![EvalTask {
            id: "ext-create".into(),
            prompt: "hello from external".into(),
            category: Some("editing".into()),
            setup_files: Vec::new(),
            expected_substrings: vec!["wrote".into()],
            expected_files: vec![("created.txt".into(), "hello from external".into())],
            verify_cmd: Some("grep -q 'hello from external' created.txt".into()),
        }];

        let report = run_suite_external(
            &tasks,
            "printf '%s' \"$EVAL_PROMPT\" > \"$EVAL_WORKDIR/created.txt\" && echo wrote",
            "mock-cli",
            "sh",
            30,
        )
        .await
        .unwrap();

        assert_eq!(report.harness, "mock-cli");
        assert_eq!(report.model, "sh");
        assert_eq!(report.passed, 1);
        assert_eq!(report.cases[0].verify_passed, Some(true));
        assert!(report.cases[0].passed);
    }

    #[test]
    fn report_aggregation_with_cost_per_solved() {
        let cases = vec![
            EvalCaseResult {
                id: "a".into(),
                category: Some("cat1".into()),
                passed: true,
                failure_reasons: Vec::new(),
                duration_ms: 100,
                ttft_ms: Some(10),
                cost_usd: 0.02,
                prompt_tokens: 100,
                completion_tokens: 20,
                cached_tokens: 50,
                total_tokens: 120,
                turns: 2,
                tool_calls: 1,
                tool_errors: 0,
                verify_passed: Some(true),
                output_preview: "ok".into(),
            },
            EvalCaseResult {
                id: "b".into(),
                category: Some("cat1".into()),
                passed: false,
                failure_reasons: vec!["nope".into()],
                duration_ms: 200,
                ttft_ms: Some(20),
                cost_usd: 0.04,
                prompt_tokens: 200,
                completion_tokens: 40,
                cached_tokens: 100,
                total_tokens: 240,
                turns: 4,
                tool_calls: 2,
                tool_errors: 1,
                verify_passed: Some(false),
                output_preview: "err".into(),
            },
            EvalCaseResult {
                id: "c".into(),
                category: None,
                passed: true,
                failure_reasons: Vec::new(),
                duration_ms: 150,
                ttft_ms: Some(15),
                cost_usd: 0.06,
                prompt_tokens: 100,
                completion_tokens: 40,
                cached_tokens: 50,
                total_tokens: 140,
                turns: 3,
                tool_calls: 0,
                tool_errors: 0,
                verify_passed: None,
                output_preview: "ok".into(),
            },
        ];

        let telemetry = TelemetrySummary {
            total_turns: 3,
            ttft_p50_ms: Some(15),
            ttft_p95_ms: Some(20),
            latency_p50_ms: Some(150),
            latency_p95_ms: Some(200),
            total_cost_usd: 0.05,
            tool_calls: 3,
            tool_errors: 1,
            ..TelemetrySummary::default()
        };

        let report = build_report("ruy".into(), "mock/test".into(), cases, telemetry);
        assert_eq!(report.harness, "ruy");
        assert_eq!(report.total, 3);
        assert_eq!(report.passed, 2);
        assert!((report.pass_rate - (2.0 / 3.0)).abs() < 1e-9);
        assert!((report.total_cost_usd - 0.12).abs() < 1e-9);
        assert!((report.cost_per_solved_usd.unwrap() - 0.06).abs() < 1e-9);
        assert_eq!(report.total_prompt_tokens, 400);
        assert_eq!(report.total_completion_tokens, 100);
        assert_eq!(report.total_cached_tokens, 200);
        assert_eq!(report.total_tokens, 500);
        assert!((report.tokens_per_solved.unwrap() - 250.0).abs() < 1e-9);
        assert!((report.cache_hit_ratio - 0.5).abs() < 1e-9);
        assert!((report.avg_turns - 3.0).abs() < 1e-9);
        assert!((report.avg_tool_calls - 1.0).abs() < 1e-9);
        assert!((report.avg_duration_ms - 150.0).abs() < 1e-9);

        let zero_pass = build_report(
            "ruy".into(),
            "mock/test".into(),
            vec![EvalCaseResult {
                id: "only-fail".into(),
                category: None,
                passed: false,
                failure_reasons: vec!["fail".into()],
                duration_ms: 10,
                ttft_ms: None,
                cost_usd: 0.01,
                prompt_tokens: 10,
                completion_tokens: 5,
                cached_tokens: 0,
                total_tokens: 15,
                turns: 1,
                tool_calls: 0,
                tool_errors: 0,
                verify_passed: None,
                output_preview: String::new(),
            }],
            TelemetrySummary::default(),
        );
        assert_eq!(zero_pass.cost_per_solved_usd, None);
        assert_eq!(zero_pass.tokens_per_solved, None);
    }

    #[tokio::test]
    async fn end_to_end_mock_eval_run() {
        let provider = Arc::new(MockProvider::new("mock/eval", Duration::ZERO));
        let tasks = vec![
            EvalTask {
                id: "echo-pass".into(),
                prompt: "mention magic-phrase".into(),
                category: Some("echo".into()),
                setup_files: vec![("note.txt".into(), "hello".into())],
                expected_substrings: vec!["magic-phrase".into()],
                expected_files: Vec::new(),
                verify_cmd: None,
            },
            EvalTask {
                id: "file-fail".into(),
                prompt: "create missing.txt".into(),
                category: Some("editing".into()),
                setup_files: Vec::new(),
                expected_substrings: Vec::new(),
                expected_files: vec![("missing.txt".into(), "data".into())],
                verify_cmd: None,
            },
        ];

        let report = run_suite(&tasks, provider, "ruy-test", 30).await.unwrap();
        assert_eq!(report.harness, "ruy-test");
        assert_eq!(report.model, "mock/eval");
        assert_eq!(report.total, 2);
        assert_eq!(report.passed, 1);
        assert!((report.pass_rate - 0.5).abs() < 1e-9);
        assert_eq!(report.telemetry.total_turns, 2);
        assert!(report.cases[0].passed);
        assert!(!report.cases[1].passed);

        let rendered = format_report(&report);
        assert!(rendered.contains("Eval Report (harness: ruy-test, model: mock/eval)"));
        assert!(rendered.contains("Tokens:"));
        assert!(rendered.contains("cache hit="));
        assert!(rendered.contains("per solved"));
        assert!(rendered.contains("[PASS] echo-pass"));
        assert!(rendered.contains("[FAIL] file-fail"));
    }
}
