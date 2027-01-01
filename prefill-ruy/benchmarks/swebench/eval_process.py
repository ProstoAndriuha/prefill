from __future__ import annotations
import os
import shutil
import stat
import subprocess
import sys
from pathlib import Path
from typing import Any


def fmt_tokens(n: int | float) -> str:
    """Format token count concisely (e.g. 18.2k)."""
    if n >= 1000:
        return f"{n / 1000.0:.1f}k"
    return f"{int(round(n))}"


def remove_tree(path: Path) -> None:
    """Remove a directory tree even if some files are read-only."""
    if not path.exists() and not path.is_symlink():
        return

    def _on_error(func: Any, target: str, _exc_info: Any) -> None:
        try:
            parent = os.path.dirname(target)
            if parent:
                os.chmod(parent, os.stat(parent).st_mode | stat.S_IWUSR)
            os.chmod(target, os.stat(target).st_mode | stat.S_IWUSR)
            func(target)
        except OSError:
            pass

    shutil.rmtree(path, onerror=_on_error)


def run_cmd(
    cmd: list[str],
    *,
    cwd: Path | None = None,
    timeout: int = 300,
) -> subprocess.CompletedProcess[str]:
    """Run a command with UTF-8 decoding and safe replacement."""
    return subprocess.run(
        cmd,
        cwd=str(cwd) if cwd else None,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
    )


def resolve_docker_image(instance_id: str) -> tuple[str, list[str]]:
    """Resolve and pull the official SWE-bench Docker image for an instance.

    Prefers arm64; falls back to x86_64 with `--platform linux/amd64`.
    Returns `(image_tag, platform_args)`.
    """
    repo_part, rest = instance_id.split("__", 1)
    slug = f"{repo_part}_1776_{rest}".lower()

    candidates = [
        (f"swebench/sweb.eval.arm64.{slug}:latest", []),
        (f"swebench/sweb.eval.x86_64.{slug}:latest", ["--platform", "linux/amd64"]),
    ]

    # Reuse already-pulled image if available locally.
    for image, platform_args in candidates:
        inspect = run_cmd(["docker", "image", "inspect", image], timeout=30)
        if inspect.returncode == 0:
            return image, platform_args

    errors: list[str] = []
    for image, platform_args in candidates:
        print(f"  pulling {image} ...", file=sys.stderr)
        pull_cmd = ["docker", "pull", *platform_args, image]
        proc = run_cmd(pull_cmd, timeout=900)
        if proc.returncode == 0:
            return image, platform_args
        errors.append(f"{image}: {proc.stderr.strip() or proc.stdout.strip()}")

    raise RuntimeError(f"Failed to pull Docker image for {instance_id}: {'; '.join(errors)}")


def extract_testbed(image: str, platform_args: list[str], dest_dir: Path) -> None:
    """Extract `/testbed` from the task's Docker image into `dest_dir`."""
    create_cmd = ["docker", "create", *platform_args, image]
    created = run_cmd(create_cmd, timeout=120)
    if created.returncode != 0:
        raise RuntimeError(f"docker create failed for {image}: {created.stderr.strip()}")
    container_id = created.stdout.strip()
    try:
        copied = run_cmd(["docker", "cp", f"{container_id}:/testbed", str(dest_dir)], timeout=300)
        if copied.returncode != 0:
            raise RuntimeError(f"docker cp failed for {image}: {copied.stderr.strip()}")
    finally:
        run_cmd(["docker", "rm", "-f", container_id], timeout=60)
