from __future__ import annotations
import threading
import uuid
from typing import Any
from proxy_config import (
    build_ssl_context,
    load_opencode_api_key,
)
from proxy_metrics import (
    _MetricsStore,
)
from proxy_http import (
    _OpenCodeProxyHandler,
    _OpenCodeProxyServer,
)


class OpenCodeGoProxy:
    """Context manager running a loopback OpenCode Go proxy in a daemon thread."""

    def __init__(
        self,
        session_id: str | None = None,
        *,
        api_key: str | None = None,
        timeout: float = 180.0,
    ) -> None:
        self.session_id = session_id or f"swebench-{uuid.uuid4().hex}"
        self._api_key = api_key if api_key is not None else load_opencode_api_key()
        self._timeout = timeout
        self._ssl_context = build_ssl_context()
        self._metrics = _MetricsStore()
        self._server: _OpenCodeProxyServer | None = None
        self._thread: threading.Thread | None = None
        self.port: int = 0

    @property
    def base_url(self) -> str:
        return f"http://127.0.0.1:{self.port}/v1"

    def start(self) -> OpenCodeGoProxy:
        if self._server is not None:
            return self
        self._server = _OpenCodeProxyServer(
            ("127.0.0.1", 0),
            _OpenCodeProxyHandler,
            api_key=self._api_key,
            session_id=self.session_id,
            ssl_context=self._ssl_context,
            metrics=self._metrics,
            timeout=self._timeout,
        )
        self.port = int(self._server.server_address[1])
        self._thread = threading.Thread(
            target=self._server.serve_forever,
            kwargs={"poll_interval": 0.1},
            daemon=True,
        )
        self._thread.start()
        return self

    def stop(self) -> None:
        server = self._server
        thread = self._thread
        self._server = None
        self._thread = None
        if server is not None:
            server.shutdown()
            server.server_close()
        if thread is not None:
            thread.join(timeout=2.0)

    def metrics(self) -> dict[str, Any]:
        return self._metrics.snapshot()

    def __enter__(self) -> OpenCodeGoProxy:
        return self.start()

    def __exit__(self, _exc_type: Any, _exc: Any, _tb: Any) -> None:
        self.stop()
