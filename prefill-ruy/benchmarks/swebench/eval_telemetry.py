from __future__ import annotations
import json
from typing import Any


def iter_json_objects(text: str) -> list[dict[str, Any]]:
    """Parse JSONL lines into dicts, skipping non-JSON lines safely."""
    objs: list[dict[str, Any]] = []
    for raw_line in text.splitlines():
        line = raw_line.strip()
        if not line or not line.startswith("{"):
            continue
        try:
            parsed = json.loads(line)
        except json.JSONDecodeError:
            continue
        if isinstance(parsed, dict):
            objs.append(parsed)
    return objs


def empty_telemetry() -> dict[str, Any]:
    return {
        "turns": 0,
        "input_tokens": 0,
        "output_tokens": 0,
        "cache_read_tokens": 0,
        "cache_write_tokens": 0,
        "total_tokens": 0,
        "cache_hit_pct": 0.0,
        "tool_calls": 0,
        "tool_errors": 0,
        "tool_error_rate_pct": 0.0,
        "ttft_ms": None,
        "agent_duration_ms": None,
        "stop_reason": "",
    }


def finalize_telemetry(t: dict[str, Any]) -> dict[str, Any]:
    inp = int(t.get("input_tokens") or 0)
    out = int(t.get("output_tokens") or 0)
    cr = int(t.get("cache_read_tokens") or 0)
    cw = int(t.get("cache_write_tokens") or 0)
    tc = int(t.get("tool_calls") or 0)
    te = int(t.get("tool_errors") or 0)

    total_input = inp + cr + cw
    t["input_tokens"] = inp
    t["output_tokens"] = out
    t["cache_read_tokens"] = cr
    t["cache_write_tokens"] = cw
    t["total_tokens"] = inp + out + cr + cw
    t["cache_hit_pct"] = (cr / total_input * 100.0) if total_input > 0 else 0.0
    t["tool_calls"] = tc
    t["tool_errors"] = te
    t["tool_error_rate_pct"] = (te / tc * 100.0) if tc > 0 else 0.0
    return t


def parse_ruy_output(stdout: str) -> dict[str, Any]:
    """Parse `ruy --json` stdout telemetry."""
    t = empty_telemetry()
    objs = iter_json_objects(stdout)
    payload: dict[str, Any] | None = None
    if objs:
        for obj in reversed(objs):
            if "metrics" in obj:
                payload = obj
                break
    if payload is None:
        try:
            parsed = json.loads(stdout)
            if isinstance(parsed, dict):
                payload = parsed
        except json.JSONDecodeError:
            pass

    if not payload:
        return finalize_telemetry(t)

    metrics = payload.get("metrics") if isinstance(payload.get("metrics"), dict) else {}
    usage = metrics.get("total_usage") if isinstance(metrics.get("total_usage"), dict) else {}

    t["turns"] = int(metrics.get("turns") or 0)
    t["input_tokens"] = int(usage.get("input") or 0)
    t["output_tokens"] = int(usage.get("output") or 0)
    t["cache_read_tokens"] = int(usage.get("cache_read") or 0)
    t["cache_write_tokens"] = int(usage.get("cache_write") or 0)
    t["tool_calls"] = int(metrics.get("tool_calls") or 0)
    t["tool_errors"] = int(metrics.get("tool_errors") or 0)
    t["ttft_ms"] = metrics.get("ttft_ms")
    t["agent_duration_ms"] = metrics.get("duration_ms")
    t["stop_reason"] = str(metrics.get("stop_reason") or "")
    return finalize_telemetry(t)


def parse_pi_output(stdout: str) -> dict[str, Any]:
    """Parse `pi --mode json` JSONL telemetry."""
    t = empty_telemetry()
    for ev in iter_json_objects(stdout):
        if ev.get("type") != "turn_end":
            continue
        t["turns"] += 1
        msg = ev.get("message") if isinstance(ev.get("message"), dict) else {}
        usage = msg.get("usage") if isinstance(msg.get("usage"), dict) else {}
        t["input_tokens"] += int(usage.get("input") or 0)
        t["output_tokens"] += int(usage.get("output") or 0)
        t["cache_read_tokens"] += int(usage.get("cacheRead") or 0)
        t["cache_write_tokens"] += int(usage.get("cacheWrite") or 0)
        if msg.get("stopReason"):
            t["stop_reason"] = str(msg["stopReason"])

        tool_results = ev.get("toolResults")
        if isinstance(tool_results, list):
            t["tool_calls"] += len(tool_results)
            t["tool_errors"] += sum(
                1 for tr in tool_results if isinstance(tr, dict) and tr.get("isError")
            )
    return finalize_telemetry(t)


def parse_opencode_output(stdout: str) -> dict[str, Any]:
    """Parse `opencode run --format json` JSONL telemetry."""
    t = empty_telemetry()
    seen_tools: dict[str, bool] = {}
    anon_tool_calls = 0
    anon_tool_errors = 0

    for ev in iter_json_objects(stdout):
        ev_type = ev.get("type")
        part = ev.get("part") if isinstance(ev.get("part"), dict) else {}

        if ev_type == "step_finish":
            t["turns"] += 1
            tokens = part.get("tokens") if isinstance(part.get("tokens"), dict) else {}
            cache = tokens.get("cache") if isinstance(tokens.get("cache"), dict) else {}
            t["input_tokens"] += int(tokens.get("input") or 0)
            t["output_tokens"] += int(tokens.get("output") or 0)
            t["cache_read_tokens"] += int(cache.get("read") or 0)
            t["cache_write_tokens"] += int(cache.get("write") or 0)
            if part.get("reason"):
                t["stop_reason"] = str(part["reason"])

        if ev_type == "tool_use" or part.get("type") == "tool":
            state = part.get("state") if isinstance(part.get("state"), dict) else {}
            status = str(state.get("status") or ev.get("status") or "").lower()
            is_err = (
                status == "error"
                or bool(state.get("error"))
                or bool(ev.get("is_error"))
                or bool(ev.get("error"))
            )
            call_id = part.get("callID") or part.get("id") or ev.get("id")
            if isinstance(call_id, str) and call_id:
                seen_tools[call_id] = seen_tools.get(call_id, False) or is_err
            else:
                anon_tool_calls += 1
                if is_err:
                    anon_tool_errors += 1

        if ev_type == "error" and not t["stop_reason"]:
            t["stop_reason"] = "error"

    t["tool_calls"] = len(seen_tools) + anon_tool_calls
    t["tool_errors"] = sum(1 for err in seen_tools.values() if err) + anon_tool_errors
    return finalize_telemetry(t)


def parse_codex_output(stdout: str) -> dict[str, Any]:
    """Parse `codex exec --json` JSONL telemetry."""
    t = empty_telemetry()
    for ev in iter_json_objects(stdout):
        ev_type = ev.get("type")
        if ev_type == "turn.completed":
            t["turns"] += 1
            usage = ev.get("usage") if isinstance(ev.get("usage"), dict) else {}
            raw_inp = int(usage.get("input_tokens") or 0)
            cached = int(usage.get("cached_input_tokens") or 0)
            cw = int(usage.get("cache_write_input_tokens") or 0)
            t["input_tokens"] += max(0, raw_inp - cached)
            t["output_tokens"] += int(usage.get("output_tokens") or 0)
            t["cache_read_tokens"] += cached
            t["cache_write_tokens"] += cw
            t["stop_reason"] = "stop"
        elif ev_type == "item.completed":
            item = ev.get("item") if isinstance(ev.get("item"), dict) else {}
            item_type = item.get("type")
            if item_type in ("command_execution", "mcp_tool_call", "file_change", "web_search"):
                t["tool_calls"] += 1
                exit_code = item.get("exit_code")
                status = str(item.get("status") or "").lower()
                is_err = (
                    status == "failed"
                    or bool(item.get("error"))
                    or (isinstance(exit_code, int) and exit_code != 0)
                )
                if is_err:
                    t["tool_errors"] += 1
        elif ev_type == "turn.failed":
            t["stop_reason"] = "error"
    return finalize_telemetry(t)


def parse_fx_output(stdout: str) -> dict[str, Any]:
    """Parse `fx ask --json` JSON telemetry."""
    t = empty_telemetry()
    payload: dict[str, Any] | None = None
    try:
        parsed = json.loads(stdout)
        if isinstance(parsed, dict):
            payload = parsed
    except json.JSONDecodeError:
        objs = iter_json_objects(stdout)
        if objs:
            payload = objs[-1]

    if not payload:
        return finalize_telemetry(t)

    usage = payload.get("usage") if isinstance(payload.get("usage"), dict) else {}
    t["input_tokens"] = int(usage.get("input_tokens") or 0)
    t["output_tokens"] = int(usage.get("output_tokens") or 0)
    t["cache_read_tokens"] = int(usage.get("cache_read_tokens") or 0)
    t["cache_write_tokens"] = int(usage.get("cache_write_tokens") or 0)
    steps = int(payload.get("steps") or 0)
    t["turns"] = steps if steps > 0 else (1 if usage else 0)

    tool_calls = payload.get("tool_calls")
    if isinstance(tool_calls, list):
        t["tool_calls"] = len(tool_calls)
        errs = 0
        for tc in tool_calls:
            if not isinstance(tc, dict):
                continue
            res = tc.get("result") if isinstance(tc.get("result"), dict) else {}
            cmd_res = tc.get("command_result") if isinstance(tc.get("command_result"), dict) else {}
            status = str(tc.get("status") or res.get("status") or "").lower()
            exit_code = cmd_res.get("exit_code")
            if (
                bool(tc.get("error"))
                or bool(res.get("is_error"))
                or bool(res.get("error"))
                or status == "error"
                or (isinstance(exit_code, int) and exit_code != 0)
            ):
                errs += 1
        t["tool_errors"] = errs

    rc = payload.get("exit_code")
    if rc == 0:
        t["stop_reason"] = "stop"
    elif rc is not None:
        t["stop_reason"] = "error"
    return finalize_telemetry(t)


def merge_proxy_telemetry(
    harness_telemetry: dict[str, Any],
    proxy_metrics: dict[str, Any],
) -> dict[str, Any]:
    """Merge exact wire-level metrics from OpenCodeGoProxy into harness telemetry."""
    merged = dict(harness_telemetry)
    if int(proxy_metrics.get("turns") or 0) > 0:
        merged["turns"] = int(proxy_metrics["turns"])
        merged["input_tokens"] = int(proxy_metrics.get("input_tokens") or 0)
        merged["output_tokens"] = int(proxy_metrics.get("output_tokens") or 0)
        merged["cache_read_tokens"] = int(proxy_metrics.get("cache_read_tokens") or 0)
        merged["cache_write_tokens"] = int(proxy_metrics.get("cache_write_tokens") or 0)
        merged["tool_calls"] = int(proxy_metrics.get("tool_calls") or 0)
        if proxy_metrics.get("ttft_ms") is not None:
            merged["ttft_ms"] = proxy_metrics["ttft_ms"]
    merged["http_errors"] = int(proxy_metrics.get("http_errors") or 0)
    return finalize_telemetry(merged)


def parse_telemetry(harness: str, stdout: str) -> dict[str, Any]:
    if harness == "ruy":
        return parse_ruy_output(stdout)
    if harness == "pi":
        return parse_pi_output(stdout)
    if harness == "opencode":
        return parse_opencode_output(stdout)
    if harness == "codex":
        return parse_codex_output(stdout)
    if harness == "fx":
        return parse_fx_output(stdout)
    return empty_telemetry()
