from __future__ import annotations
import os
import shlex
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Any
from eval_config import (
    DJANGO_TEST_RE,
)
from eval_process import (
    remove_tree,
    run_cmd,
)


def capture_git_diff(ws_dir: Path) -> str:
    """Capture `git diff` from the harness workspace."""
    proc = run_cmd(["git", "diff"], cwd=ws_dir, timeout=60)
    if proc.returncode != 0:
        return ""
    return proc.stdout


def format_django_target(raw: str) -> str:
    """Convert SWE-bench Django test name to `./tests/runtests.py` label."""
    text = raw.strip()
    match = DJANGO_TEST_RE.match(text)
    if match:
        method = match.group("method")
        qual = match.group("qual")
        if qual.endswith(f".{method}"):
            return qual
        return f"{qual}.{method}"
    return text


def format_sympy_targets(fail_to_pass: list[str]) -> list[str]:
    """Convert SWE-bench SymPy FAIL_TO_PASS entries into `bin/test` arguments."""
    files: list[str] = []
    funcs: list[str] = []
    for raw in fail_to_pass:
        item = raw.strip()
        if not item:
            continue
        if "::" in item:
            fpath, fn = item.split("::", 1)
            if fpath and fpath not in files:
                files.append(fpath)
            if fn and fn not in funcs:
                funcs.append(fn)
        elif item.endswith(".py") or "/" in item:
            if item not in files:
                files.append(item)
        else:
            if item not in funcs:
                funcs.append(item)
    if files:
        if funcs:
            # Prefer running exact test functions when known to keep grading fast.
            return [*(f"-k {shlex.quote(fn)}" for fn in funcs), *(shlex.quote(f) for f in files)]
        return [shlex.quote(f) for f in files]
    return [shlex.quote(fn) for fn in funcs]


def build_test_command(task: dict[str, Any]) -> str:
    """Build the appropriate shell test command for `FAIL_TO_PASS` targets."""
    repo = task["repo"].lower()
    f2p = [str(x).strip() for x in task.get("FAIL_TO_PASS", []) if str(x).strip()]
    if not f2p:
        return "pytest --no-header -rA --tb=short -o addopts=\"\""

    if repo == "django/django":
        targets = " ".join(shlex.quote(format_django_target(t)) for t in f2p)
        return f"./tests/runtests.py --verbosity 2 --settings=test_sqlite --parallel 1 {targets}"

    if repo == "sympy/sympy":
        args = " ".join(format_sympy_targets(f2p))
        return f"PYTHONWARNINGS='ignore::UserWarning,ignore::SyntaxWarning' bin/test -C --verbose {args}"

    targets = " ".join(shlex.quote(t) for t in f2p)
    return f"pytest --no-header -rA --tb=short -o addopts=\"\" {targets}"


def grade_patch(
    task: dict[str, Any],
    image: str,
    platform_args: list[str],
    model_patch: str,
    timeout: int,
) -> tuple[bool, str, int | None, int]:
    """Apply model.patch + test.patch in a fresh container and run FAIL_TO_PASS tests.

    Returns `(resolved, grade_reason, exit_code, grade_duration_ms)`.
    """
    if not model_patch.strip():
        return False, "empty_patch", None, 0

    test_patch = task.get("test_patch", "")
    test_cmd = build_test_command(task)
    container_name = f"ruy-swebench-grade-{os.getpid()}-{int(time.time() * 1000)}"

    grade_script = (
        "set -eo pipefail\n"
        "cd /testbed\n"
        "git apply -v /patches/model.patch || exit 11\n"
        "git apply -v /patches/test.patch || exit 12\n"
        "source /opt/miniconda3/etc/profile.d/conda.sh && conda activate testbed\n"
        f"{test_cmd}\n"
    )

    patches_dir = Path(tempfile.mkdtemp(prefix="swebench_patches_"))
    start = time.monotonic()
    try:
        (patches_dir / "model.patch").write_text(model_patch, encoding="utf-8")
        (patches_dir / "test.patch").write_text(test_patch, encoding="utf-8")

        cmd = [
            "docker",
            "run",
            "--rm",
            "--name",
            container_name,
            *platform_args,
            "-v",
            f"{patches_dir}:/patches:ro",
            image,
            "bash",
            "-c",
            grade_script,
        ]
        try:
            proc = run_cmd(cmd, timeout=max(timeout, 300))
        except subprocess.TimeoutExpired:
            run_cmd(["docker", "rm", "-f", container_name], timeout=60)
            dur_ms = int(round((time.monotonic() - start) * 1000.0))
            return False, "grade_timeout", None, dur_ms

        dur_ms = int(round((time.monotonic() - start) * 1000.0))
        if proc.returncode == 0:
            return True, "passed", 0, dur_ms
        if proc.returncode == 11:
            return False, "model_patch_apply_failed", 11, dur_ms
        if proc.returncode == 12:
            return False, "test_patch_apply_failed", 12, dur_ms
        return False, "tests_failed", proc.returncode, dur_ms
    finally:
        remove_tree(patches_dir)
