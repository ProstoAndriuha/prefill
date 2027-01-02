from __future__ import annotations
import os
import ssl
from pathlib import Path


UPSTREAM_HOST = "opencode.ai"
UPSTREAM_PORT = 443
UPSTREAM_CHAT_PATH = "/zen/go/v1/chat/completions"
UPSTREAM_RESPONSES_PATH = "/zen/go/v1/responses"
DOTENV_PATH = Path.home() / ".config" / "ruy" / ".env"
MACOS_CA_BUNDLE = Path("/etc/ssl/cert.pem")


def _strip_quotes(value: str) -> str:
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        return value[1:-1]
    return value


def load_opencode_api_key() -> str:
    """Read OPENCODE_API_KEY from environment or ~/.config/ruy/.env."""
    env_val = os.environ.get("OPENCODE_API_KEY", "").strip()
    if env_val:
        return env_val

    if DOTENV_PATH.exists():
        for raw_line in DOTENV_PATH.read_text(encoding="utf-8", errors="replace").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[len("export ") :].strip()
            if "=" not in line:
                continue
            key, val = line.split("=", 1)
            if key.strip() == "OPENCODE_API_KEY":
                cleaned = _strip_quotes(val.strip())
                if cleaned:
                    return cleaned

    raise RuntimeError(
        "OPENCODE_API_KEY not found in environment or ~/.config/ruy/.env"
    )


def build_ssl_context() -> ssl.SSLContext:
    """Build an SSL context with macOS /etc/ssl/cert.pem fallback."""
    if MACOS_CA_BUNDLE.exists():
        try:
            return ssl.create_default_context(cafile=str(MACOS_CA_BUNDLE))
        except (OSError, ssl.SSLError):
            pass
    return ssl.create_default_context()
