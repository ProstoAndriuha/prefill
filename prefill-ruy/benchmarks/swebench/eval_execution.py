from __future__ import annotations
import os
import signal
import subprocess
import time
from pathlib import Path
from typing import Any
from eval_config import (
    CODEX_BIN,
    FX_BIN,
    OPENCODE_BIN,
    PI_BIN,
    RUY_BIN,
)


def build_prompt(task: dict[str, Any]) -> str:
    """Build a clear, concise SWE-bench prompt for the agent."""
    return (
        "Fix the following issue in this repository directly. "
        "Make the minimal necessary changes, do not modify unrelated files, "
        "and keep changes focused on resolving the issue. "
        "Do not modify existing test files (evaluation tests are applied separately).\n\n"
        f"Repository: {task['repo']}\n"
        f"Issue ({task['instance_id']}):\n\n"
        f"{task['problem_statement'].strip()}\n"
    )


def build_harness_command(
    harness: str,
    model: str,
    prompt: str,
    session_path: Path | None = None,
    cwd: Path | None = None,
) -> list[str]:
    """Return the CLI invocation for the requested harness."""
    if harness == "ruy":
        cmd = [
            str(RUY_BIN),
            "--provider",
            "opencode-go",
            "--model",
            model,
            "--no-instructions",
            "--prompt",
            prompt,
            "--json",
        ]
        if session_path is not None:
            cmd.extend(["--session", str(session_path)])
        return cmd
    if harness == "pi":
        return [
            PI_BIN,
            "--provider",
            "opencode-go",
            "--model",
            model,
            "-p",
            "--no-session",
            "--mode",
            "json",
            prompt,
        ]
    if harness == "opencode":
        return [
            OPENCODE_BIN,
            "run",
            "--model",
            f"opencode-go/{model}",
            "--auto",
            "--archived",
            "--standalone",
            "--format",
            "json",
            prompt,
        ]
    if harness == "codex":
        cmd = [
            CODEX_BIN,
            "exec",
            "--ephemeral",
            "--skip-git-repo-check",
            "--dangerously-bypass-approvals-and-sandbox",
            "--json",
        ]
        if cwd is not None:
            cmd.extend(["-C", str(cwd)])
        cmd.extend(["-m", model, prompt])
        return cmd
    if harness == "fx":
        return [
            FX_BIN,
            "ask",
            "--no-save",
            "--full-access",
            "--provider",
            "opencode-go",
            "--model",
            model,
            "--json",
            prompt,
        ]
    raise ValueError(f"Unknown harness: {harness}")


def run_with_timeout(
    cmd: list[str],
    cwd: Path,
    timeout: int,
    env: dict[str, str] | None = None,
) -> tuple[int | None, str, str, int, bool]:
    """Execute a subprocess in its own process group with a strict timeout.

    Returns `(returncode, stdout, stderr, wall_duration_ms, timed_out)`.
    """
    start = time.monotonic()
    timed_out = False
    stdout = ""
    stderr = ""
    returncode: int | None = None

    proc = subprocess.Popen(
        cmd,
        cwd=str(cwd),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        start_new_session=True,
    )
    try:
        stdout, stderr = proc.communicate(timeout=timeout)
        returncode = proc.returncode
    except subprocess.TimeoutExpired:
        timed_out = True
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            stdout, stderr = proc.communicate(timeout=5)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            stdout, stderr = proc.communicate()
        returncode = proc.returncode
    except KeyboardInterrupt:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        raise

    duration_ms = int(round((time.monotonic() - start) * 1000.0))
    return returncode, stdout or "", stderr or "", duration_ms, timed_out
