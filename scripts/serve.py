#!/usr/bin/env python3
"""Local web server for Japan in Motion, with a working Quit button.

Serves web/ on http://127.0.0.1:<port>/ (default 8000) and opens the browser.
The page's Quit button asks this process to exit:

    GET  /__session  -> {"token": "<random per-run token>"}
    POST /__quit     -> header X-Quit-Token: <token>  => shuts the server down

The token plus a loopback Host check keep other web pages on the machine from
stopping the server. Use --no-browser for headless/background runs.

    uv run python scripts/serve.py
    uv run python scripts/serve.py --port 8123 --no-browser
"""

from __future__ import annotations

import argparse
import json
import secrets
import sys
import threading
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WEB = ROOT / "web"
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}


class Server(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows SO_REUSEADDR lets a second process bind the same port; keep
    # the default (no reuse) there so "port busy" is reported properly.
    allow_reuse_address = sys.platform != "win32"
    request_queue_size = 128


class Handler(SimpleHTTPRequestHandler):
    """Static files from web/ plus the small quit/session API."""

    token = ""
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript",
        ".json": "application/json",
        ".svg": "image/svg+xml",
        ".bin": "application/octet-stream",
    }

    def end_headers(self) -> None:
        # Always serve fresh files while iterating on the page.
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _is_loopback(self) -> bool:
        host = (self.headers.get("Host") or "").strip()
        if host.startswith("["):  # [::1]:port
            host = host[1 : host.find("]")]
        else:
            host = host.rsplit(":", 1)[0]
        return host in LOOPBACK_HOSTS

    def _send_json(self, code: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802 (http.server API)
        path = self.path.split("?", 1)[0]
        if path == "/__session":
            if not self._is_loopback():
                self._send_json(403, {"error": "forbidden"})
                return
            self._send_json(200, {"token": self.token})
            return
        if path == "/__quit":
            self._send_json(405, {"error": "use POST"})
            return
        super().do_GET()

    def do_POST(self) -> None:  # noqa: N802 (http.server API)
        path = self.path.split("?", 1)[0]
        if path != "/__quit":
            self._send_json(404, {"error": "not found"})
            return
        given = self.headers.get("X-Quit-Token", "")
        if not self._is_loopback() or not secrets.compare_digest(
            given, self.token
        ):
            self._send_json(403, {"error": "forbidden"})
            return
        self._send_json(200, {"ok": True, "message": "server stopping"})
        self.wfile.flush()
        self.server.quit_requested = True  # type: ignore[attr-defined]
        threading.Thread(target=self.server.shutdown, daemon=True).start()

    def log_message(self, format: str, *args: object) -> None:
        # Keep the terminal readable: skip the large binary/data polling.
        first = str(args[0]) if args else ""
        if "/data/" in first or "/favicon" in first:
            return
        super().log_message(format, *args)


def main() -> int:
    ap = argparse.ArgumentParser(description="Serve Japan in Motion locally.")
    ap.add_argument(
        "--port", type=int, default=8000, help="port (default 8000)"
    )
    ap.add_argument(
        "--no-browser",
        action="store_true",
        help="do not open the default browser automatically",
    )
    args = ap.parse_args()

    Handler.token = secrets.token_urlsafe(24)
    try:
        server = Server(
            ("127.0.0.1", args.port), partial(Handler, directory=str(WEB))
        )
    except OSError as exc:
        print(f"Could not listen on 127.0.0.1:{args.port}: {exc}")
        print("Is Japan in Motion already running? Try another port, e.g.")
        print("    uv run python scripts/serve.py --port 8001")
        return 1
    server.quit_requested = False  # type: ignore[attr-defined]

    url = f"http://127.0.0.1:{args.port}/"
    print(f"Japan in Motion is running at {url}")
    print("Use the Quit button in the page (or press Ctrl+C here) to stop it.")
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever(poll_interval=0.2)
    except KeyboardInterrupt:
        print("\nStopping (Ctrl+C)…")
    finally:
        server.server_close()

    if getattr(server, "quit_requested", False):
        print("Server stopped from the Quit button. Bye.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
