from __future__ import annotations
import re
import sys
from pathlib import Path


SCRIPT_DIR = Path(__file__).resolve().parent
REPO_ROOT = SCRIPT_DIR.parent.parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from proxy import OpenCodeGoProxy  # noqa: E402

DEFAULT_TASKS = SCRIPT_DIR / "tasks_20.json"
DEFAULT_RESULTS = SCRIPT_DIR / "results.jsonl"
DEFAULT_REPORT = SCRIPT_DIR / "REPORT.md"
DEFAULT_HARNESSES = "ruy,pi,opencode,codex,fx"
DEFAULT_MODEL = "deepseek-v4.1-flash"
DEFAULT_TIMEOUT = 300

PI_BIN = "/Users/introvertedbot/.local/bin/pi"
OPENCODE_BIN = "/Users/introvertedbot/.opencode/bin/opencode"
CODEX_BIN = "/Users/introvertedbot/.local/share/vite-plus/bin/codex"
FX_BIN = "/Users/introvertedbot/.local/bin/fx"
RUY_BIN = (REPO_ROOT / "target" / "release" / "ruy").resolve()

DJANGO_TEST_RE = re.compile(r"^(?P<method>\S+)\s+\((?P<qual>[^)]+)\)$")
