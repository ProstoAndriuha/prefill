from __future__ import annotations
import http.client
import json
import ssl
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from proxy_config import (
    UPSTREAM_CHAT_PATH,
    UPSTREAM_HOST,
    UPSTREAM_PORT,
    UPSTREAM_RESPONSES_PATH,
)
from proxy_metrics import (
    _MetricsStore,
    _SseMetricsTracker,
    _extract_non_stream_metrics,
)


def _prepare_request_body(raw_body: bytes, *, is_responses: bool = False) -> tuple[bytes, bool]:
    """Ensure stream_options.include_usage=True for streaming chat/completions requests."""
    if not raw_body:
        return raw_body, False
    try:
        payload = json.loads(raw_body.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return raw_body, False
    if not isinstance(payload, dict):
        return raw_body, False

    is_stream = bool(payload.get("stream"))
    if is_stream and not is_responses:
        stream_opts = payload.get("stream_options")
        if not isinstance(stream_opts, dict):
            payload["stream_options"] = {"include_usage": True}
            raw_body = json.dumps(payload).encode("utf-8")
        elif "include_usage" not in stream_opts:
            stream_opts["include_usage"] = True
            raw_body = json.dumps(payload).encode("utf-8")
    return raw_body, is_stream


class _OpenCodeProxyServer(ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True

    def __init__(
        self,
        server_address: tuple[str, int],
        handler_cls: type[BaseHTTPRequestHandler],
        *,
        api_key: str,
        session_id: str,
        ssl_context: ssl.SSLContext,
        metrics: _MetricsStore,
        timeout: float,
    ) -> None:
        super().__init__(server_address, handler_cls)
        self.api_key = api_key
        self.session_id = session_id
        self.ssl_context = ssl_context
        self.metrics = metrics
        self.upstream_timeout = timeout


class _OpenCodeProxyHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format: str, *args: Any) -> None:
        # Suppress default stderr HTTP access logs during benchmark runs.
        return

    def _send_json_error(self, status: int, message: str) -> None:
        body = json.dumps({"error": {"message": message, "type": "proxy_error"}}).encode("utf-8")
        try:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass

    def _write_chunk(self, data: bytes) -> None:
        if not data:
            return
        self.wfile.write(f"{len(data):x}\r\n".encode("ascii"))
        self.wfile.write(data)
        self.wfile.write(b"\r\n")
        self.wfile.flush()

    def _finish_chunked(self) -> None:
        self.wfile.write(b"0\r\n\r\n")
        self.wfile.flush()

    def do_POST(self) -> None:
        server: _OpenCodeProxyServer = self.server  # type: ignore[assignment]
        content_len_raw = self.headers.get("Content-Length")
        try:
            content_len = int(content_len_raw) if content_len_raw else 0
        except ValueError:
            content_len = 0

        if content_len > 0:
            raw_body = self.rfile.read(content_len)
        elif self.headers.get("Transfer-Encoding", "").lower() == "chunked":
            chunks: list[bytes] = []
            while True:
                size_line = self.rfile.readline().strip()
                if not size_line:
                    break
                size = int(size_line.split(b";", 1)[0], 16)
                if size == 0:
                    self.rfile.readline()
                    break
                chunks.append(self.rfile.read(size))
                self.rfile.readline()
            raw_body = b"".join(chunks)
        else:
            raw_body = b""

        clean_path = self.path.split("?", 1)[0].rstrip("/")
        is_responses = clean_path.endswith("/responses")
        upstream_path = UPSTREAM_RESPONSES_PATH if is_responses else UPSTREAM_CHAT_PATH
        body, _ = _prepare_request_body(raw_body, is_responses=is_responses)
        start = time.monotonic()
        conn: http.client.HTTPSConnection | None = None

        try:
            conn = http.client.HTTPSConnection(
                UPSTREAM_HOST,
                UPSTREAM_PORT,
                timeout=server.upstream_timeout,
                context=server.ssl_context,
            )
            headers = {
                "Authorization": f"Bearer {server.api_key}",
                "x-opencode-session": server.session_id,
                "Content-Type": "application/json",
                "Accept-Encoding": "identity",
                "Content-Length": str(len(body)),
            }
            conn.request("POST", upstream_path, body=body, headers=headers)
            resp = conn.getresponse()
            status = resp.status
            content_type = resp.getheader("Content-Type") or "application/json"

            if status >= 400:
                server.metrics.record_error()
                err_body = resp.read()
                self.send_response(status, resp.reason)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(err_body)))
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(err_body)
                self.wfile.flush()
                return

            turn_index = server.metrics.next_turn()
            is_sse = "text/event-stream" in content_type.lower()

            if is_sse:
                tracker = _SseMetricsTracker(
                    server.metrics,
                    turn_index,
                    start,
                    is_responses=is_responses,
                )
                self.send_response(status, resp.reason)
                self.send_header("Content-Type", content_type)
                self.send_header("Cache-Control", "no-cache")
                self.send_header("Transfer-Encoding", "chunked")
                self.send_header("Connection", "close")
                self.end_headers()

                try:
                    while True:
                        chunk = resp.read1(4096)
                        if not chunk:
                            break
                        tracker.push(chunk)
                        self._write_chunk(chunk)
                    self._finish_chunked()
                finally:
                    tracker.finish()
            else:
                payload = resp.read()
                elapsed_ms = int(round((time.monotonic() - start) * 1000.0))
                _extract_non_stream_metrics(
                    server.metrics,
                    turn_index,
                    elapsed_ms,
                    payload,
                    is_responses=is_responses,
                )
                self.send_response(status, resp.reason)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(payload)))
                self.send_header("Connection", "close")
                self.end_headers()
                self.wfile.write(payload)
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as exc:
            server.metrics.record_error()
            self._send_json_error(502, f"upstream request failed: {exc}")
        finally:
            self.close_connection = True
            if conn is not None:
                try:
                    conn.close()
                except OSError:
                    pass
