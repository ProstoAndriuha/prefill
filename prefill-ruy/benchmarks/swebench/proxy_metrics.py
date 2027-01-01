from __future__ import annotations
import json
import threading
import time
from typing import Any


class _MetricsStore:
    """Thread-safe accumulator for exact wire-level request/token/tool metrics."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.turns = 0
        self.input_tokens = 0
        self.output_tokens = 0
        self.cache_read_tokens = 0
        self.cache_write_tokens = 0
        self.tool_calls = 0
        self.ttft_ms: int | None = None
        self.http_errors = 0
        self._seen_first_turn_ttft = False

    def next_turn(self) -> int:
        with self._lock:
            self.turns += 1
            return self.turns

    def record_error(self) -> None:
        with self._lock:
            self.http_errors += 1

    def record_ttft(self, turn_index: int, elapsed_ms: int) -> None:
        with self._lock:
            if turn_index == 1 and not self._seen_first_turn_ttft:
                self._seen_first_turn_ttft = True
                self.ttft_ms = elapsed_ms

    def record_usage(self, usage: dict[str, Any]) -> None:
        if not isinstance(usage, dict):
            return
        prompt_tokens = int(usage.get("prompt_tokens") or usage.get("input_tokens") or 0)
        completion_tokens = int(
            usage.get("completion_tokens") or usage.get("output_tokens") or 0
        )

        details = usage.get("prompt_tokens_details") or usage.get("input_tokens_details")
        cached = 0
        if isinstance(details, dict):
            cached = int(details.get("cached_tokens") or 0)
        if cached == 0:
            cached = int(
                usage.get("prompt_cache_hit_tokens")
                or usage.get("cache_read_input_tokens")
                or usage.get("cache_read_tokens")
                or 0
            )
        cache_write = int(
            usage.get("cache_creation_input_tokens")
            or usage.get("cache_write_tokens")
            or 0
        )

        uncached_input = max(0, prompt_tokens - cached)
        with self._lock:
            self.input_tokens += uncached_input
            self.output_tokens += completion_tokens
            self.cache_read_tokens += cached
            self.cache_write_tokens += cache_write

    def record_tool_calls(self, count: int) -> None:
        if count <= 0:
            return
        with self._lock:
            self.tool_calls += count

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            total = (
                self.input_tokens
                + self.output_tokens
                + self.cache_read_tokens
                + self.cache_write_tokens
            )
            return {
                "turns": self.turns,
                "input_tokens": self.input_tokens,
                "output_tokens": self.output_tokens,
                "cache_read_tokens": self.cache_read_tokens,
                "cache_write_tokens": self.cache_write_tokens,
                "total_tokens": total,
                "tool_calls": self.tool_calls,
                "ttft_ms": self.ttft_ms,
                "http_errors": self.http_errors,
            }


def _extract_non_stream_metrics(
    metrics: _MetricsStore,
    turn_index: int,
    elapsed_ms: int,
    payload_bytes: bytes,
    *,
    is_responses: bool = False,
) -> None:
    metrics.record_ttft(turn_index, elapsed_ms)
    try:
        obj = json.loads(payload_bytes.decode("utf-8", errors="replace"))
    except json.JSONDecodeError:
        return
    if not isinstance(obj, dict):
        return
    usage = obj.get("usage")
    if isinstance(usage, dict):
        metrics.record_usage(usage)
    if is_responses:
        output = obj.get("output")
        if isinstance(output, list):
            calls = sum(
                1
                for item in output
                if isinstance(item, dict)
                and item.get("type") in ("function_call", "custom_tool_call", "local_shell_call")
            )
            metrics.record_tool_calls(calls)
        return
    choices = obj.get("choices")
    if isinstance(choices, list) and choices:
        first = choices[0]
        if isinstance(first, dict):
            msg = first.get("message")
            if isinstance(msg, dict) and isinstance(msg.get("tool_calls"), list):
                metrics.record_tool_calls(len(msg["tool_calls"]))


class _SseMetricsTracker:
    """Incrementally parses SSE data lines without buffering the full response."""

    def __init__(
        self,
        metrics: _MetricsStore,
        turn_index: int,
        start_time: float,
        *,
        is_responses: bool = False,
    ) -> None:
        self._metrics = metrics
        self._turn_index = turn_index
        self._start_time = start_time
        self._is_responses = is_responses
        self._buf = b""
        self._tool_ids: set[str] = set()
        self._tool_indices: set[int] = set()
        self._usage_recorded = False
        self._last_usage: dict[str, Any] | None = None
        self._ttft_recorded = False

    def push(self, chunk: bytes) -> None:
        self._buf += chunk
        while b"\n" in self._buf:
            raw_line, self._buf = self._buf.split(b"\n", 1)
            self._handle_line(raw_line)

    def finish(self) -> None:
        if self._buf.strip():
            self._handle_line(self._buf)
        self._buf = b""
        if self._last_usage is not None and not self._usage_recorded:
            self._metrics.record_usage(self._last_usage)
            self._usage_recorded = True
        self._metrics.record_tool_calls(self.count_tool_calls())

    def _record_ttft_once(self) -> None:
        if not self._ttft_recorded:
            self._ttft_recorded = True
            elapsed_ms = int(round((time.monotonic() - self._start_time) * 1000.0))
            self._metrics.record_ttft(self._turn_index, elapsed_ms)

    def _handle_line(self, raw_line: bytes) -> None:
        line = raw_line.rstrip(b"\r").decode("utf-8", errors="replace")
        if not line.startswith("data:"):
            return
        data = line[5:].strip()
        if not data or data == "[DONE]":
            return
        try:
            obj = json.loads(data)
        except json.JSONDecodeError:
            return
        if not isinstance(obj, dict):
            return

        if self._is_responses:
            ev_type = str(obj.get("type") or "")
            if ev_type in (
                "response.output_text.delta",
                "response.reasoning_summary_text.delta",
                "response.reasoning_text.delta",
                "response.function_call_arguments.delta",
            ):
                if obj.get("delta"):
                    self._record_ttft_once()
            elif ev_type == "response.output_item.added":
                item = obj.get("item")
                if isinstance(item, dict) and item.get("type") in (
                    "function_call",
                    "custom_tool_call",
                    "local_shell_call",
                ):
                    self._record_ttft_once()
                    item_id = item.get("call_id") or item.get("id")
                    if isinstance(item_id, str) and item_id:
                        self._tool_ids.add(item_id)
            elif ev_type in ("response.completed", "response.done"):
                resp = obj.get("response")
                if isinstance(resp, dict):
                    usage = resp.get("usage")
                    if isinstance(usage, dict) and usage:
                        self._last_usage = usage
                    output = resp.get("output")
                    if isinstance(output, list) and not self._tool_ids:
                        for item in output:
                            if isinstance(item, dict) and item.get("type") in (
                                "function_call",
                                "custom_tool_call",
                                "local_shell_call",
                            ):
                                item_id = item.get("call_id") or item.get("id")
                                if isinstance(item_id, str) and item_id:
                                    self._tool_ids.add(item_id)
            return

        if not self._ttft_recorded:
            choices = obj.get("choices")
            if isinstance(choices, list) and choices:
                delta = choices[0].get("delta") if isinstance(choices[0], dict) else None
                if isinstance(delta, dict) and (
                    delta.get("content")
                    or delta.get("reasoning_content")
                    or delta.get("reasoning")
                    or delta.get("tool_calls")
                ):
                    self._record_ttft_once()

        choices = obj.get("choices")
        if isinstance(choices, list) and choices and isinstance(choices[0], dict):
            delta = choices[0].get("delta")
            if isinstance(delta, dict):
                tcs = delta.get("tool_calls")
                if isinstance(tcs, list):
                    for tc in tcs:
                        if not isinstance(tc, dict):
                            continue
                        tc_id = tc.get("id")
                        if isinstance(tc_id, str) and tc_id:
                            self._tool_ids.add(tc_id)
                        if tc.get("index") is not None:
                            self._tool_indices.add(int(tc["index"]))

        usage = obj.get("usage")
        if isinstance(usage, dict) and usage:
            self._last_usage = usage

    def count_tool_calls(self) -> int:
        if self._tool_ids:
            return len(self._tool_ids)
        return len(self._tool_indices)
