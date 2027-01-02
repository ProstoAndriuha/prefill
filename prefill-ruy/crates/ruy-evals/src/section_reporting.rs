use super::*;

pub(super) fn build_report(
    harness: String,
    model: String,
    cases: Vec<EvalCaseResult>,
    cache_read_total: u64,
    input_total: u64,
) -> EvalReport {
    let total = cases.len();
    let passed = cases.iter().filter(|c| c.passed).count();
    let total_tokens: u64 = cases.iter().map(|c| c.total_tokens).sum();
    let tool_calls: u32 = cases.iter().map(|c| c.tool_calls).sum();
    let tool_errors: u32 = cases.iter().map(|c| c.tool_errors).sum();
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
        pass_rate: if total == 0 {
            0.0
        } else {
            passed as f64 / total as f64
        },
        total_tokens,
        cache_hit_ratio: if input_total == 0 {
            0.0
        } else {
            cache_read_total as f64 / input_total as f64
        },
        tool_calls,
        tool_errors,
        tool_error_rate: if tool_calls == 0 {
            0.0
        } else {
            tool_errors as f64 / tool_calls as f64
        },
        avg_duration_ms,
        cases,
    }
}

pub(super) fn format_summary(report: &EvalReport) -> String {
    let mut out = format!(
        "ruy-evals: harness={} model={} pass={}/{} ({:.1}%) tokens={} cache={:.1}% tool_err={:.1}% avg={}ms\n",
        report.harness,
        report.model,
        report.passed,
        report.total,
        report.pass_rate * 100.0,
        report.total_tokens,
        report.cache_hit_ratio * 100.0,
        report.tool_error_rate * 100.0,
        report.avg_duration_ms.round() as u64,
    );
    for c in &report.cases {
        let tag = if c.passed { "PASS" } else { "FAIL" };
        out.push_str(&format!(
            "  [{tag}] {} ({}ms, turns={}, tools={}/{})\n",
            c.id, c.duration_ms, c.turns, c.tool_calls, c.tool_errors
        ));
        for reason in &c.failure_reasons {
            out.push_str(&format!("    - {reason}\n"));
        }
    }
    out
}

pub(super) async fn run() -> Result<(), String> {
    let args = parse_args(std::env::args().skip(1))?;
    if args.help {
        print!("{}", usage());
        return Ok(());
    }

    let tasks: Vec<EvalTask> = match &args.suite {
        Some(path) => {
            let text = fs::read_to_string(path)
                .map_err(|err| format!("failed to read suite {}: {err}", path.display()))?;
            serde_json::from_str(&text)
                .map_err(|err| format!("failed to parse suite {}: {err}", path.display()))?
        }
        None => default_suite(),
    };

    let mut cases = Vec::with_capacity(tasks.len());
    let mut model = args.model.clone().unwrap_or_else(|| "unknown".to_string());
    let (mut cache_read_total, mut input_total) = (0_u64, 0_u64);

    for task in &tasks {
        let (case, detected_model, (cr, inp)) = run_task(task, &args).await;
        if let Some(m) = detected_model {
            model = m;
        }
        cache_read_total = cache_read_total.saturating_add(cr);
        input_total = input_total.saturating_add(inp);
        cases.push(case);
    }

    let report = build_report(
        args.harness.clone(),
        model,
        cases,
        cache_read_total,
        input_total,
    );
    let pretty = serde_json::to_string_pretty(&report)
        .map_err(|err| format!("failed to serialize report: {err}"))?;
    if let Some(path) = &args.output {
        fs::write(path, &pretty)
            .map_err(|err| format!("failed to write {}: {err}", path.display()))?;
    }
    if args.json {
        println!("{pretty}");
    } else {
        print!("{}", format_summary(&report));
    }
    Ok(())
}

#[tokio::main]
pub(super) async fn main() -> ExitCode {
    match run().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("error: {err}");
            ExitCode::FAILURE
        }
    }
}
