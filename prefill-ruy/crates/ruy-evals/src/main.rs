use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{anyhow, Context, Result};
use ruy::ai::{LlmProvider, MockProvider, VercelGatewayProvider};
use ruy::core::{run_headless_prompt, AgentOptions, HeadlessRunResult, PermissionPolicy};
use ruy::telemetry::{TelemetrySink, TelemetrySummary};
use ruy::tools::{LocalSandbox, LocalToolExecutor};
use serde::{Deserialize, Serialize};

const OUTPUT_PREVIEW_CHARS: usize = 160;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EvalTask {
    pub id: String,
    pub prompt: String,
    #[serde(default)]
    pub setup_files: Vec<(String, String)>,
    #[serde(default)]
    pub expected_substrings: Vec<String>,
    #[serde(default)]
    pub expected_files: Vec<(String, String)>,
}

#[derive(Debug, Clone, Serialize)]
pub struct EvalCaseResult {
    pub id: String,
    pub passed: bool,
    pub failure_reasons: Vec<String>,
    pub duration_ms: u64,
    pub ttft_ms: Option<u64>,
    pub cost_usd: f64,
    pub tool_calls: usize,
    pub tool_errors: usize,
    pub output_preview: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct EvalReport {
    pub model: String,
    pub total: usize,
    pub passed: usize,
    pub pass_rate: f64,
    pub total_cost_usd: f64,
    pub cost_per_solved_usd: Option<f64>,
    pub telemetry: TelemetrySummary,
    pub cases: Vec<EvalCaseResult>,
}

#[derive(Debug, Default)]
struct CliArgs {
    suite: Option<PathBuf>,
    mock: bool,
    model: Option<String>,
    json: bool,
    help: bool,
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
            "--model" => {
                let value = iter
                    .next()
                    .ok_or_else(|| anyhow!("missing value for --model"))?;
                parsed.model = Some(value);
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
      --suite <PATH>    Path to a JSON file containing EvalTask entries
      --mock            Force MockProvider (offline evaluation)
      --model <ID>      Override the model ID for this run
      --json            Emit JSON EvalReport instead of human-readable summary
  -h, --help            Print help and exit"
    );
}

fn default_suite() -> Vec<EvalTask> {
    vec![
        EvalTask {
            id: "summarize-readme".into(),
            prompt: "Summarize README.md and mention Demo Project.".into(),
            setup_files: vec![(
                "README.md".into(),
                "# Demo Project\nA small utility crate for ruy evals.\n".into(),
            )],
            expected_substrings: vec!["Demo Project".into()],
            expected_files: Vec::new(),
        },
        EvalTask {
            id: "read-and-explain".into(),
            prompt: "Inspect src/lib.rs and explain what add returns.".into(),
            setup_files: vec![(
                "src/lib.rs".into(),
                "pub fn add(a: i32, b: i32) -> i32 {\n    a + b\n}\n".into(),
            )],
            expected_substrings: vec!["add".into()],
            expected_files: Vec::new(),
        },
        EvalTask {
            id: "create-hello-file".into(),
            prompt: "Create hello.txt containing hello world.".into(),
            setup_files: Vec::new(),
            expected_substrings: Vec::new(),
            expected_files: vec![("hello.txt".into(), "hello".into())],
        },
    ]
}

fn preview_text(text: &str) -> String {
    let single_line = text.replace(['\r', '\n'], " ");
    let mut chars = single_line.chars();
    let head: String = chars.by_ref().take(OUTPUT_PREVIEW_CHARS).collect();
    if chars.next().is_some() {
        format!("{head}...")
    } else {
        head
    }
}

fn score_task(task: &EvalTask, workspace: &Path, result: &HeadlessRunResult) -> EvalCaseResult {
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

    EvalCaseResult {
        id: task.id.clone(),
        passed: failure_reasons.is_empty(),
        failure_reasons,
        duration_ms: result.duration_ms,
        ttft_ms: result.ttft_ms,
        cost_usd: result.cost_usd,
        tool_calls: result.tool_calls.len(),
        tool_errors: result.tool_errors,
        output_preview: preview_text(&result.final_text),
    }
}

fn build_report(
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

    EvalReport {
        model,
        total,
        passed,
        pass_rate,
        total_cost_usd,
        cost_per_solved_usd,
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

async fn run_suite(tasks: &[EvalTask], provider: Arc<dyn LlmProvider>) -> Result<EvalReport> {
    let telemetry = Arc::new(TelemetrySink::in_memory());
    let mut cases = Vec::with_capacity(tasks.len());

    for task in tasks {
        let workspace = create_task_workspace(&task.id)?;
        for (rel_path, content) in &task.setup_files {
            let full_path = workspace.join(rel_path);
            if let Some(parent) = full_path.parent() {
                fs::create_dir_all(parent)?;
            }
            fs::write(&full_path, content)?;
        }

        let sandbox = Arc::new(LocalSandbox::new(workspace.clone())?);
        let tools = Arc::new(LocalToolExecutor::new(sandbox));
        let options = AgentOptions {
            policy: PermissionPolicy::allow_all(),
            telemetry: Some(Arc::clone(&telemetry)),
            ..AgentOptions::default()
        };

        let result = run_headless_prompt(
            task.prompt.clone(),
            Arc::clone(&provider),
            tools,
            options,
            false,
        )
        .await;

        let case_result = match result {
            Ok(run_result) => score_task(task, &workspace, &run_result),
            Err(err) => EvalCaseResult {
                id: task.id.clone(),
                passed: false,
                failure_reasons: vec![format!("harness error: {err}")],
                duration_ms: 0,
                ttft_ms: None,
                cost_usd: 0.0,
                tool_calls: 0,
                tool_errors: 0,
                output_preview: String::new(),
            },
        };

        let _ = fs::remove_dir_all(&workspace);
        cases.push(case_result);
    }

    Ok(build_report(
        provider.model().to_string(),
        cases,
        telemetry.summary(),
    ))
}

fn fmt_opt_ms(value: Option<u64>) -> String {
    value
        .map(|ms| format!("{ms}ms"))
        .unwrap_or_else(|| "n/a".into())
}

fn format_report(report: &EvalReport) -> String {
    let mut out = String::new();
    out.push_str(&format!("Eval Report (model: {})\n", report.model));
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
            "  [{status}] {} ({}ms, tools={}, tool_errors={})\n",
            case.id, case.duration_ms, case.tool_calls, case.tool_errors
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

#[tokio::main]
async fn main() -> Result<()> {
    let args = parse_args(std::env::args().skip(1))?;
    if args.help {
        print_usage();
        return Ok(());
    }

    ruy::config::load_dotenv();

    let tasks: Vec<EvalTask> = match args.suite {
        Some(path) => {
            let content = fs::read_to_string(&path)
                .with_context(|| format!("failed to read suite {}", path.display()))?;
            serde_json::from_str(&content)
                .with_context(|| format!("failed to parse suite {}", path.display()))?
        }
        None => default_suite(),
    };

    let provider: Arc<dyn LlmProvider> = if args.mock {
        match args.model {
            Some(model) => Arc::new(MockProvider::with_model(model)),
            None => Arc::new(MockProvider::default()),
        }
    } else {
        match VercelGatewayProvider::from_env() {
            Ok(gateway) => {
                let gateway = match args.model {
                    Some(model) => gateway.with_model(model),
                    None => gateway,
                };
                Arc::new(gateway)
            }
            Err(_) => match args.model {
                Some(model) => Arc::new(MockProvider::with_model(model)),
                None => Arc::new(MockProvider::default()),
            },
        }
    };

    let report = run_suite(&tasks, provider).await?;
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
    use std::time::Duration;

    fn sample_run_result(final_text: &str, error: Option<String>) -> HeadlessRunResult {
        HeadlessRunResult {
            final_text: final_text.into(),
            tool_calls: vec!["read_file".into()],
            tool_errors: 0,
            ttft_ms: Some(12),
            prompt_tokens: 10,
            completion_tokens: 5,
            cost_usd: 0.02,
            duration_ms: 40,
            error,
        }
    }

    #[test]
    fn task_scoring_pass_and_fail() {
        let workspace = create_task_workspace("scoring").unwrap();
        fs::write(workspace.join("out.txt"), "hello world").unwrap();

        let passing_task = EvalTask {
            id: "pass-case".into(),
            prompt: "do it".into(),
            setup_files: Vec::new(),
            expected_substrings: vec!["completed".into()],
            expected_files: vec![("out.txt".into(), "hello".into())],
        };
        let pass_res = score_task(
            &passing_task,
            &workspace,
            &sample_run_result("task completed ok", None),
        );
        assert!(pass_res.passed);
        assert!(pass_res.failure_reasons.is_empty());

        let failing_task = EvalTask {
            id: "fail-case".into(),
            prompt: "do it".into(),
            setup_files: Vec::new(),
            expected_substrings: vec!["missing-token".into()],
            expected_files: vec![
                ("out.txt".into(), "wrong-content".into()),
                ("nope.txt".into(), "x".into()),
            ],
        };
        let fail_res = score_task(
            &failing_task,
            &workspace,
            &sample_run_result("something else", Some("boom".into())),
        );
        assert!(!fail_res.passed);
        assert_eq!(fail_res.failure_reasons.len(), 4);

        let _ = fs::remove_dir_all(&workspace);
    }

    #[test]
    fn report_aggregation_with_cost_per_solved() {
        let cases = vec![
            EvalCaseResult {
                id: "a".into(),
                passed: true,
                failure_reasons: Vec::new(),
                duration_ms: 100,
                ttft_ms: Some(10),
                cost_usd: 0.02,
                tool_calls: 1,
                tool_errors: 0,
                output_preview: "ok".into(),
            },
            EvalCaseResult {
                id: "b".into(),
                passed: false,
                failure_reasons: vec!["nope".into()],
                duration_ms: 200,
                ttft_ms: Some(20),
                cost_usd: 0.04,
                tool_calls: 2,
                tool_errors: 1,
                output_preview: "err".into(),
            },
            EvalCaseResult {
                id: "c".into(),
                passed: true,
                failure_reasons: Vec::new(),
                duration_ms: 150,
                ttft_ms: Some(15),
                cost_usd: 0.06,
                tool_calls: 0,
                tool_errors: 0,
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

        let report = build_report("mock/test".into(), cases, telemetry);
        assert_eq!(report.total, 3);
        assert_eq!(report.passed, 2);
        assert!((report.pass_rate - (2.0 / 3.0)).abs() < 1e-9);
        assert!((report.total_cost_usd - 0.12).abs() < 1e-9);
        assert!((report.cost_per_solved_usd.unwrap() - 0.06).abs() < 1e-9);

        let zero_pass = build_report(
            "mock/test".into(),
            vec![EvalCaseResult {
                id: "only-fail".into(),
                passed: false,
                failure_reasons: vec!["fail".into()],
                duration_ms: 10,
                ttft_ms: None,
                cost_usd: 0.01,
                tool_calls: 0,
                tool_errors: 0,
                output_preview: String::new(),
            }],
            TelemetrySummary::default(),
        );
        assert_eq!(zero_pass.cost_per_solved_usd, None);
    }

    #[tokio::test]
    async fn end_to_end_mock_eval_run() {
        let provider = Arc::new(MockProvider::new("mock/eval", Duration::ZERO));
        let tasks = vec![
            EvalTask {
                id: "echo-pass".into(),
                prompt: "mention magic-phrase".into(),
                setup_files: vec![("note.txt".into(), "hello".into())],
                expected_substrings: vec!["magic-phrase".into()],
                expected_files: Vec::new(),
            },
            EvalTask {
                id: "file-fail".into(),
                prompt: "create missing.txt".into(),
                setup_files: Vec::new(),
                expected_substrings: Vec::new(),
                expected_files: vec![("missing.txt".into(), "data".into())],
            },
        ];

        let report = run_suite(&tasks, provider).await.unwrap();
        assert_eq!(report.model, "mock/eval");
        assert_eq!(report.total, 2);
        assert_eq!(report.passed, 1);
        assert!((report.pass_rate - 0.5).abs() < 1e-9);
        assert_eq!(report.telemetry.total_turns, 2);
        assert!(report.cases[0].passed);
        assert!(!report.cases[1].passed);

        let rendered = format_report(&report);
        assert!(rendered.contains("Eval Report (model: mock/eval)"));
        assert!(rendered.contains("[PASS] echo-pass"));
        assert!(rendered.contains("[FAIL] file-fail"));
    }
}
