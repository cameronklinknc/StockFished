"""Local server for Stockfished. Uses only the Python standard library.

- Downloads any missing engines, models and libraries before starting.
- Sends cross-origin isolation headers, which browsers require before they allow
  SharedArrayBuffer (and therefore multi-threaded Stockfish).
- Sends a CSP that permits compiling WebAssembly.

    python app/server.py [--no-browser] [--port N] [--setup-only]
"""

from __future__ import annotations

import argparse
import json
import posixpath
import shutil
import sys
import threading
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

sys.path.insert(0, str(Path(__file__).resolve().parent))

from setup_deps import STATIC, SetupError, ensure_dependencies  # noqa: E402

HOST = "127.0.0.1"
PORT = 8014
ROOT = STATIC.resolve()

CSP = (
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; "
    "style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; "
    "base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'"
)

CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".txt": "text/plain; charset=utf-8",
    ".wasm": "application/wasm",
    ".onnx": "application/octet-stream",
}


class Handler(BaseHTTPRequestHandler):
    server_version = "Stockfished/1.0"

    def log_message(self, fmt: str, *args) -> None:
        pass  # keep the console quiet

    def end_headers(self) -> None:
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        super().end_headers()

    def do_GET(self) -> None:
        self._serve(body=True)

    def do_HEAD(self) -> None:
        self._serve(body=False)

    def _error(self, status: int, message: str, body: bool) -> None:
        payload = json.dumps({"error": message}).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", CONTENT_TYPES[".json"])
        self.send_header("Content-Length", str(len(payload)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if body:
            self.wfile.write(payload)

    def _serve(self, body: bool) -> None:
        path = unquote(urlparse(self.path).path)
        rel = posixpath.normpath(path.lstrip("/") or "index.html")
        if rel in (".", ""):
            rel = "index.html"
        try:
            target = (ROOT / rel).resolve()
            target.relative_to(ROOT)
        except (ValueError, OSError):
            self._error(403, "Forbidden.", body)
            return
        if target.is_dir():
            target = target / "index.html"
        if not target.is_file() or target.suffix == ".part":
            self._error(404, "Not found.", body)
            return

        # Engine files are large and their names are versioned, so the browser may keep them.
        cached = target.parent == ROOT / "engine" and target.suffix in (".wasm", ".onnx")
        self.send_response(200)
        self.send_header("Content-Type", CONTENT_TYPES.get(target.suffix, "application/octet-stream"))
        self.send_header("Content-Length", str(target.stat().st_size))
        self.send_header("Cache-Control", "public, max-age=31536000, immutable" if cached else "no-store")
        self.end_headers()
        if not body:
            return
        try:
            with target.open("rb") as source:
                shutil.copyfileobj(source, self.wfile, 1024 * 1024)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass  # tab closed or engine switched mid-download


class Server(ThreadingHTTPServer):
    # On Windows, SO_REUSEADDR would let a second server share a port that is already in use.
    allow_reuse_address = sys.platform != "win32"
    daemon_threads = True


def main() -> int:
    parser = argparse.ArgumentParser(description="Run Stockfished on this computer.")
    parser.add_argument("--port", type=int, default=PORT, help=f"Port to serve on (default {PORT})")
    parser.add_argument("--no-browser", action="store_true", help="Don't open a browser tab")
    parser.add_argument("--setup-only", action="store_true", help="Download the required files and exit")
    args = parser.parse_args()

    try:
        ensure_dependencies()
    except SetupError as exc:
        print(f"\n{exc}\n\nCheck your internet connection and try again.", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        print("\nDownload cancelled.", file=sys.stderr)
        return 1
    if args.setup_only:
        print("Stockfished has everything it needs.")
        return 0

    url = f"http://{HOST}:{args.port}/"
    try:
        httpd = Server((HOST, args.port), Handler)
    except OSError as exc:
        print(f"Could not start on {url}: {exc}", file=sys.stderr)
        print("Stockfished may already be running. Otherwise try another port, e.g. --port 8015.", file=sys.stderr)
        return 1

    print(f"Stockfished is running at {url}", flush=True)
    print("Keep this window open. Close it or press Ctrl+C to stop.", flush=True)
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
