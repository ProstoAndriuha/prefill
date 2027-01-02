use super::*;

pub(super) async fn run_task(
    task: &EvalTask,
    args: &CliArgs,
) -> (EvalCaseResult, Option<String>, (u64, u64)) {
    let started = Instant::now();
    let dir = match tempdir() {
        Ok(d) => d,
        Err(err) => {
            return (
                fail_case(task, format!("tempdir error: {err}"), 0),
                None,
                (0, 0),
            );
        }
    };
    if let Err(err) = setup_files(dir.path(), task) {
        return (fail_case(task, err, 0), None, (0, 0));
    }

    let mut cmd = if let Some(template) = &args.external_cmd {
        let rendered = template
            .replace("{prompt}", &task.prompt)
            .replace("{workdir}", &dir.path().to_string_lossy());
        let mut c = Command::new("sh");
        c.arg("-c")
            .arg(rendered)
            .env("EVAL_PROMPT", &task.prompt)
            .env("EVAL_WORKDIR", dir.path());
        c
    } else {
        let mut c = Command::new(&args.ruy_bin);
        c.arg("--prompt").arg(&task.prompt).arg("--json");
        if let Some(p) = &args.provider {
            c.arg("--provider").arg(p);
        }
        if let Some(m) = &args.model {
            c.arg("--model").arg(m);
        }
        if let Some(r) = &args.reasoning {
            c.arg("--reasoning").arg(r);
        }
        c
    };

    let fut = cmd
        .current_dir(dir.path())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .output();

    let output = match tokio::time::timeout(Duration::from_secs(args.timeout_secs), fut).await {
        Ok(Ok(o)) => o,
        Ok(Err(err)) => {
            let ms = started.elapsed().as_millis() as u64;
            return (
                fail_case(task, format!("spawn error: {err}"), ms),
                None,
                (0, 0),
            );
        }
        Err(_) => {
            let ms = started.elapsed().as_millis() as u64;
            let msg = format!("timed out after {}s", args.timeout_secs);
            return (fail_case(task, msg, ms), None, (0, 0));
        }
    };

    let elapsed_ms = started.elapsed().as_millis() as u64;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut failure_reasons = Vec::new();
    if !output.status.success() {
        failure_reasons.push(format!("subprocess exited with {}", output.status));
    }

    let (final_text, model, turns, usage, cache_ratio, tool_calls, tool_errors, duration_ms) =
        match parse_headless_output(&stdout) {
            Ok(parsed) => {
                let m = parsed.metrics;
                (
                    parsed.final_text,
                    Some(parsed.model),
                    m.turns,
                    m.total_usage,
                    m.cache_hit_ratio,
                    m.tool_calls,
                    m.tool_errors,
                    m.duration_ms.max(elapsed_ms),
                )
            }
            Err(err) if args.external_cmd.is_none() => {
                failure_reasons.push(err);
                (
                    stdout.into_owned(),
                    None,
                    0,
                    TokenUsage::default(),
                    0.0,
                    0,
                    0,
                    elapsed_ms,
                )
            }
            Err(_) => (
                stdout.into_owned(),
                None,
                0,
                TokenUsage::default(),
                0.0,
                0,
                0,
                elapsed_ms,
            ),
        };

    failure_reasons.extend(verify_task_outputs(task, dir.path(), &final_text));
    if let Some(verify_cmd) = task.verify_cmd.as_deref()
        && let Err(err) = run_verify_cmd(dir.path(), verify_cmd).await
    {
        failure_reasons.push(err);
    }

    let input_total = usage
        .input
        .saturating_add(usage.cache_read)
        .saturating_add(usage.cache_write);
    let case = EvalCaseResult {
        id: task.id.clone(),
        passed: failure_reasons.is_empty(),
        failure_reasons,
        turns,
        total_tokens: usage.total(),
        cache_hit_ratio: cache_ratio,
        tool_calls,
        tool_errors,
        duration_ms,
    };
    (case, model, (usage.cache_read, input_total))
}

pub(super) fn fail_case(task: &EvalTask, reason: String, duration_ms: u64) -> EvalCaseResult {
    EvalCaseResult {
        id: task.id.clone(),
        passed: false,
        failure_reasons: vec![reason],
        turns: 0,
        total_tokens: 0,
        cache_hit_ratio: 0.0,
        tool_calls: 0,
        tool_errors: 0,
        duration_ms,
    }
}
