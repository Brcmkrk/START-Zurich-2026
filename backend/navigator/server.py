"""HTTP layer for contracts/openapi.yaml, standard library only, so the demo machine needs nothing installed.

    DATAPACK_DIR=/path/to/GSK_Data_pack python3 -m navigator.server --port 8000

GET /api/meta, POST /api/decide, POST /api/booklet/read (not implemented here yet: 501 in the error shape).
"""
import argparse, json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .canton import default_table
from .engine import decide, meta, InputError

TABLE = None


def _table():
    global TABLE
    if TABLE is None:
        TABLE = default_table()
    return TABLE


def handle(method: str, path: str, body: bytes | None) -> tuple[int, dict]:
    """Pure routing function, so tests can call it without a socket."""
    path = path.split("?", 1)[0].rstrip("/")
    if method == "GET" and path == "/api/meta":
        return 200, meta(_table())
    if method == "POST" and path == "/api/decide":
        try:
            req = json.loads(body or b"{}")
        except ValueError:
            return 422, {"error": {"code": "invalid_input", "message": "Body is not valid JSON.", "field": None}}
        if not isinstance(req, dict):
            return 422, {"error": {"code": "invalid_input", "message": "Body must be a JSON object.", "field": None}}
        if _table() is None:
            return 503, {"error": {"code": "table_missing", "message": "Cantonal table not loaded: set DATAPACK_DIR.", "field": None}}
        try:
            return 200, decide(req, _table())
        except InputError as e:
            return 422, {"error": {"code": "invalid_input", "message": str(e), "field": e.field}}
    if method == "POST" and path == "/api/booklet/read":
        return 501, {"error": {"code": "not_implemented", "message": "Booklet reader not wired into this server yet.", "field": None}}
    return 404, {"error": {"code": "not_found", "message": f"No route {method} {path}.", "field": None}}


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, payload: dict):
        data = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(data)

    def do_OPTIONS(self):
        self._send(204, {})

    def do_GET(self):
        self._send(*handle("GET", self.path, None))

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        self._send(*handle("POST", self.path, self.rfile.read(n) if n else b""))

    def log_message(self, format, *args):  # quiet by default
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    a = ap.parse_args()
    if _table() is None:
        print("warning: DATAPACK_DIR not set or table missing; /api/decide will answer 503")
    print(f"navigator on http://{a.host}:{a.port}")
    ThreadingHTTPServer((a.host, a.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
