from __future__ import annotations
from proxy_config import (
    UPSTREAM_HOST,
    UPSTREAM_PORT,
    UPSTREAM_CHAT_PATH,
    UPSTREAM_RESPONSES_PATH,
    DOTENV_PATH,
    MACOS_CA_BUNDLE,
    load_opencode_api_key,
    build_ssl_context,
)
from proxy_server import (
    OpenCodeGoProxy,
)
import time


if __name__ == "__main__":
    with OpenCodeGoProxy() as proxy:
        print(f"OpenCode Go proxy listening on {proxy.base_url} (session={proxy.session_id})")
        try:
            while True:
                time.sleep(1)
        except KeyboardInterrupt:
            pass
