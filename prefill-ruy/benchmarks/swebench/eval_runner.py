from __future__ import annotations
import argparse
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from proxy import OpenCodeGoProxy
from eval_config import (
    DEFAULT_HARNESSES,
    DEFAULT_MODEL,
    DEFAULT_REPORT,
    DEFAULT_RESULTS,
    DEFAULT_TASKS,
    DEFAULT_TIMEOUT,
    SCRIPT_DIR,
)
from eval_process import (
    extract_testbed,
    fmt_tokens,
    remove_tree,
    resolve_docker_image,
)
from eval_execution import (
    build_harness_command,
    build_prompt,
    run_with_timeout,
)
from eval_telemetry import (
    empty_telemetry,
    merge_proxy_telemetry,
    parse_telemetry,
)
from eval_grading import (
    capture_git_diff,
    grade_patch,
)
from eval_report import (
    append_result,
    generate_report,
    load_existing_results,
)


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Run sequential SWE-bench Verified evaluation.")
    parser.add_argument("--tasks", type=Path, default=DEFAULT_TASKS)
    parser.add_argument("--results", type=Path, default=DEFAULT_RESULTS)
    parser.add_argument("--report", type=Path, default=DEFAULT_REPORT)
    parser.add_argument("--harnesses", type=str, default=DEFAULT_HARNESSES)
    parser.add_argument("--model", type=str, default=DEFAULT_MODEL)
    parser.add_argument("--timeout", type=int, default=DEFAULT_TIMEOUT)
    parser.add_argument("--limit", type=int, default=None)
    parser.add_argument(
        "--resume",
        action=argparse.BooleanOptionalAction,
        default=True,
        help="Skip (instance_id, harness) pairs already in results.jsonl (default: True)",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    harnesses = [h.strip() for h in args.harnesses.split(",") if h.strip()]
    if not harnesses:
        print("No harnesses specified.", file=sys.stderr)
        return 1

    if not args.tasks.exists():
        print(f"Tasks file not found: {args.tasks}", file=sys.stderr)
        return 1

    tasks: list[dict[str, Any]] = json.loads(args.tasks.read_text(encoding="utf-8"))
    if args.limit is not None:
        tasks = tasks[: max(args.limit, 0)]

    records = load_existing_results(args.results) if args.resume else []
    done_keys = {(r["instance_id"], r["harness"]) for r in records}

    # Always write initial report state when resuming.
    generate_report(args.report, tasks, harnesses, records, args.model)

    total_tasks = len(tasks)
    for task_idx, task in enumerate(tasks, start=1):
        iid = task["instance_id"]
        pending_harnesses = [h for h in harnesses if (iid, h) not in done_keys]
        if not pending_harnesses:
            print(f"[{task_idx}/{total_tasks}] {iid} | all harnesses complete (skipped)")
            continue

        try:
            image, platform_args = resolve_docker_image(iid)
        except Exception as exc:
            print(f"[{task_idx}/{total_tasks}] {iid} | IMAGE ERROR: {exc}", file=sys.stderr)
            for h in pending_harnesses:
                rec = {
                    "instance_id": iid,
                    "repo": task["repo"],
                    "harness": h,
                    "model": args.model,
                    "image": None,
                    "resolved": False,
                    "grade_reason": "image_pull_failed",
                    "grade_exit_code": None,
                    "grade_duration_ms": 0,
                    "timed_out": False,
                    "exit_code": None,
                    "duration_ms": 0,
                    "patch_bytes": 0,
                    "error": str(exc),
                    **empty_telemetry(),
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                }
                append_result(args.results, rec)
                records.append(rec)
                done_keys.add((iid, h))
                generate_report(args.report, tasks, harnesses, records, args.model)
            continue

        prompt = build_prompt(task)
        task_tmp = Path(tempfile.mkdtemp(prefix=f"swebench_{iid}_"))
        base_dir = task_tmp / "base_testbed"
        try:
            extract_testbed(image, platform_args, base_dir)
            for h in pending_harnesses:
                ws_dir = task_tmp / f"ws_{h}"
                remove_tree(ws_dir)
                shutil.copytree(base_dir, ws_dir, symlinks=True)
                logs_dir = SCRIPT_DIR / "logs"
                logs_dir.mkdir(parents=True, exist_ok=True)
                cfg_home: Path | None = None
                try:
                    session_path = logs_dir / f"{iid}_ruy.jsonl" if h == "ruy" else None
                    if session_path is not None and session_path.exists():
                        session_path.unlink()
                    cmd = build_harness_command(
                        h,
                        args.model,
                        prompt,
                        session_path=session_path,
                        cwd=ws_dir,
                    )
                    if h in ("codex", "fx"):
                        cfg_home = Path(tempfile.mkdtemp(prefix=f"swebench_{h}_home_"))
                        proxy_session = f"{iid}-{h}-{int(time.time())}"
                        with OpenCodeGoProxy(
                            session_id=proxy_session,
                            timeout=max(args.timeout, 180),
                        ) as proxy:
                            env = dict(os.environ)
                            if h == "codex":
                                cfg_toml = (
                                    'model_provider = "opencode-go"\n'
                                    f'model = "{args.model}"\n\n'
                                    "[model_providers.opencode-go]\n"
                                    'name = "OpenCode Go"\n'
                                    f'base_url = "{proxy.base_url}"\n'
                                    'wire_api = "responses"\n'
                                    'env_key = "OPENAI_API_KEY"\n'
                                )
                                (cfg_home / "config.toml").write_text(cfg_toml, encoding="utf-8")
                                env["CODEX_HOME"] = str(cfg_home)
                                env["OPENAI_API_KEY"] = "proxy-handled"
                            else:
                                settings_json = {
                                    "provider": "opencode-go",
                                    "providers": {
                                        "opencode-go": {
                                            "protocol": "openai-chat-completions",
                                            "base_url": proxy.base_url,
                                            "auth": {"type": "none"},
                                        }
                                    },
                                }
                                (cfg_home / "settings.json").write_text(
                                    json.dumps(settings_json), encoding="utf-8"
                                )
                                env["FX_HOME"] = str(cfg_home)
                            rc, stdout, stderr, wall_ms, timed_out = run_with_timeout(
                                cmd,
                                cwd=ws_dir,
                                timeout=args.timeout,
                                env=env,
                            )
                            proxy_metrics = proxy.metrics()
                        (logs_dir / f"{iid}_{h}.out").write_text(stdout, encoding="utf-8")
                        (logs_dir / f"{iid}_{h}.err").write_text(stderr, encoding="utf-8")
                        telemetry = merge_proxy_telemetry(
                            parse_telemetry(h, stdout),
                            proxy_metrics,
                        )
                    else:
                        rc, stdout, stderr, wall_ms, timed_out = run_with_timeout(
                            cmd,
                            cwd=ws_dir,
                            timeout=args.timeout,
                        )
                        (logs_dir / f"{iid}_{h}.out").write_text(stdout, encoding="utf-8")
                        (logs_dir / f"{iid}_{h}.err").write_text(stderr, encoding="utf-8")
                        telemetry = parse_telemetry(h, stdout)
                    model_patch = capture_git_diff(ws_dir)
                    resolved, grade_reason, grade_rc, grade_ms = grade_patch(
                        task,
                        image,
                        platform_args,
                        model_patch,
                        args.timeout,
                    )
                finally:
                    if cfg_home is not None:
                        remove_tree(cfg_home)
                    remove_tree(ws_dir)

                rec = {
                    "instance_id": iid,
                    "repo": task["repo"],
                    "harness": h,
                    "model": args.model,
                    "image": image,
                    "resolved": resolved,
                    "grade_reason": grade_reason,
                    "grade_exit_code": grade_rc,
                    "grade_duration_ms": grade_ms,
                    "timed_out": timed_out,
                    "exit_code": rc,
                    "duration_ms": wall_ms,
                    "patch_bytes": len(model_patch.encode("utf-8")),
                    "stderr_tail": stderr[-500:] if stderr else "",
                    **telemetry,
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                }
                append_result(args.results, rec)
                records.append(rec)
                done_keys.add((iid, h))
                generate_report(args.report, tasks, harnesses, records, args.model)

                status = "PASS" if resolved else ("TIMEOUT" if timed_out else "FAIL")
                dur_s = wall_ms / 1000.0
                tok_str = fmt_tokens(rec["total_tokens"])
                errs = rec["tool_errors"]
                print(
                    f"[{task_idx}/{total_tasks}] {iid} | {h}: {status} | "
                    f"{dur_s:.1f}s | {tok_str} tok | {errs} err"
                )
        finally:
            remove_tree(task_tmp)
            subprocess.run(
                ["docker", "rmi", "-f", image],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )

    generate_report(args.report, tasks, harnesses, records, args.model)
    print(f"\nReport written to {args.report}")
    return 0
