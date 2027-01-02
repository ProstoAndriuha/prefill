from __future__ import annotations
import json
import os
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from eval_process import (
    fmt_tokens,
)


def load_existing_results(results_path: Path) -> list[dict[str, Any]]:
    """Load JSONL results, keeping the latest record for each `(instance_id, harness)`."""
    if not results_path.exists():
        return []
    latest: dict[tuple[str, str], dict[str, Any]] = {}
    order: list[tuple[str, str]] = []
    for raw_line in results_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line:
            continue
        try:
            rec = json.loads(line)
        except json.JSONDecodeError:
            continue
        iid = rec.get("instance_id")
        h = rec.get("harness")
        if not (isinstance(iid, str) and isinstance(h, str)):
            continue
        key = (iid, h)
        if key not in latest:
            order.append(key)
        latest[key] = rec
    return [latest[k] for k in order]


def append_result(results_path: Path, record: dict[str, Any]) -> None:
    """Append a single JSONL record immediately and flush to disk."""
    results_path.parent.mkdir(parents=True, exist_ok=True)
    with results_path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(record) + "\n")
        fh.flush()
        os.fsync(fh.fileno())


def generate_report(
    report_path: Path,
    tasks: list[dict[str, Any]],
    harnesses: list[str],
    records: list[dict[str, Any]],
    model: str,
) -> None:
    """Regenerate `REPORT.md` with per-harness summary and per-task matrix."""
    by_key: dict[tuple[str, str], dict[str, Any]] = {
        (r["instance_id"], r["harness"]): r for r in records
    }
    now = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")

    lines: list[str] = [
        "# SWE-bench Verified Benchmark Report",
        "",
        f"- **Provider / Model:** `opencode-go` / `{model}`",
        f"- **Tasks:** {len(tasks)}",
        f"- **Harnesses:** {', '.join(f'`{h}`' for h in harnesses)}",
        f"- **Updated:** {now}",
        "",
        "## Per-Harness Summary",
        "",
        "| Harness | Resolved | Resolve Rate | Avg Duration | Avg Total Tokens | Cache Hit % | Tool Calls | Tool Error Rate |",
        "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]

    for h in harnesses:
        h_recs = [r for r in records if r.get("harness") == h]
        n = len(h_recs)
        if n == 0:
            lines.append(f"| `{h}` | 0/0 | — | — | — | — | 0 | — |")
            continue
        resolved_count = sum(1 for r in h_recs if r.get("resolved"))
        resolve_rate = resolved_count / n * 100.0
        avg_dur_s = sum(float(r.get("duration_ms") or 0) for r in h_recs) / n / 1000.0
        avg_tok = sum(float(r.get("total_tokens") or 0) for r in h_recs) / n
        tot_input = sum(
            int(r.get("input_tokens") or 0)
            + int(r.get("cache_read_tokens") or 0)
            + int(r.get("cache_write_tokens") or 0)
            for r in h_recs
        )
        tot_cache_read = sum(int(r.get("cache_read_tokens") or 0) for r in h_recs)
        cache_hit = (tot_cache_read / tot_input * 100.0) if tot_input > 0 else 0.0
        tot_calls = sum(int(r.get("tool_calls") or 0) for r in h_recs)
        tot_errors = sum(int(r.get("tool_errors") or 0) for r in h_recs)
        err_rate = (tot_errors / tot_calls * 100.0) if tot_calls > 0 else 0.0

        lines.append(
            f"| `{h}` | {resolved_count}/{n} | {resolve_rate:.1f}% | {avg_dur_s:.1f}s "
            f"| {fmt_tokens(avg_tok)} | {cache_hit:.1f}% | {tot_calls} | {err_rate:.1f}% |"
        )

    header_cols = ["#", "Instance ID", "Repo", *[f"`{h}`" for h in harnesses]]
    sep_cols = ["---:", "---", "---", *["---" for _ in harnesses]]
    lines.extend(
        [
            "",
            "## Per-Task Matrix",
            "",
            "| " + " | ".join(header_cols) + " |",
            "| " + " | ".join(sep_cols) + " |",
        ]
    )

    for idx, task in enumerate(tasks, start=1):
        iid = task["instance_id"]
        repo = task["repo"]
        cells = [str(idx), f"`{iid}`", repo]
        for h in harnesses:
            rec = by_key.get((iid, h))
            if not rec:
                cells.append("—")
                continue
            status = "PASS" if rec.get("resolved") else ("TIMEOUT" if rec.get("timed_out") else "FAIL")
            dur_s = float(rec.get("duration_ms") or 0) / 1000.0
            tok = fmt_tokens(int(rec.get("total_tokens") or 0))
            errs = int(rec.get("tool_errors") or 0)
            reason = rec.get("grade_reason") or ""
            if rec.get("resolved"):
                cells.append(f"**{status}** ({dur_s:.1f}s, {tok}, {errs} err)")
            else:
                suffix = f", {reason}" if reason and reason != "tests_failed" else ""
                cells.append(f"{status} ({dur_s:.1f}s, {tok}, {errs} err{suffix})")
        lines.append("| " + " | ".join(cells) + " |")

    lines.append("")
    report_path.parent.mkdir(parents=True, exist_ok=True)
    report_path.write_text("\n".join(lines), encoding="utf-8")
