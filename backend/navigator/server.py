"""HTTP layer for contracts/openapi.yaml, standard library only, so the demo machine needs nothing installed.

    DATAPACK_DIR=/path/to/GSK_Data_pack python3 -m navigator.server --port 8000

GET /api/meta, POST /api/decide, POST /api/ask, POST /api/booklet/read (multipart field image; navigator/booklet.py).
GET /api/voice/status, POST /api/voice/transcribe (multipart fields audio, language; navigator/voice.py, optional).
At start the booklet reader's model is loaded in the background with a 1-token request (warm_reader; Ollama only,
BOOKLET_KEEP_ALIVE sets how long Ollama keeps it, default 30m), so the first photo does not wait for the load.
Decision log: set DECISION_LOG=/path/decisions.jsonl to append one line per decision (time, decision_id, rules
version, the facts sent, every verdict with its rule id). It holds patient facts, so it stays on the demo machine.
"""
import argparse, json, os, threading, urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .canton import default_table
from .ask import ask
from .engine import decide, meta, InputError
from .quotes import rules_version, source_check

TABLE = None


def _table():
    global TABLE
    if TABLE is None:
        TABLE = default_table()
    return TABLE


def log_decision(req: dict, out: dict) -> None:
    path = os.environ.get("DECISION_LOG")
    if not path:
        return
    rec = {"ts": datetime.now(timezone.utc).isoformat(timespec="seconds"), "decision_id": out["decision_id"],
           "rules_version": out["rules_version"], "request": req,
           "question": out["question"] and out["question"]["field"],
           "verdicts": {v["vaccine"]: {k: (p["value"], p["rule_id"]) for k, p in
                                       (("recommended", v["recommended"]), ("pharmacy", v["pharmacy"]),
                                        ("today", v["coverage"]["today"]), ("from_2027", v["coverage"]["from_2027_01_01"]))}
                        for v in out["vaccines"]}}
    with open(path, "a", encoding="utf-8") as f:
        f.write(json.dumps(rec, ensure_ascii=False) + "\n")


def startup_source_report() -> str:
    """Check every cited passage against the loaded pack once at start (the result is cached for all requests) and
    say what was found: a changed passage holds the verdicts that rest on it (needs_info, "Quelle geändert")."""
    sc = source_check()
    lines = [f"rules {rules_version()}; sources {sc.status}: {sc.checked} passages checked, {sc.unchecked} not checked"
             + (f" (text tool: {sc.extractor or 'none, install poppler or pypdf'})" if sc.unchecked else "")]
    lines += [f"  changed: {n} ({d} p. {p}{', ' + lg if lg else ''}): {m}" for n, d, p, lg, m in sc.changed]
    return "\n".join(lines)


ROUTES = [("GET", "/api/meta"), ("POST", "/api/decide"), ("POST", "/api/ask"), ("POST", "/api/booklet/read"),
          ("GET", "/api/voice/status"), ("POST", "/api/voice/transcribe")]


def handle(method: str, path: str, body: bytes | None, content_type: str | None = None) -> tuple[int, dict]:
    """Pure routing function, so tests can call it without a socket. Any unexpected error still answers in the
    contract's error shape (500), so a client never sees a dropped connection."""
    try:
        return _route(method, path, body, content_type)
    except Exception as e:  # noqa: BLE001 - the last line of defence for the HTTP thread
        return 500, {"error": {"code": "internal_error", "message": f"{type(e).__name__}: {e}", "field": None}}


def _route(method: str, path: str, body: bytes | None, content_type: str | None = None) -> tuple[int, dict]:
    path = path.split("?", 1)[0].rstrip("/") or "/"
    if method == "GET" and path in ("/", "/api"):
        # A browser opened on the engine's own port: say what this server is and where the app runs.
        return 200, {"service": "navigator decision engine",
                     "table_loaded": _table() is not None,
                     "routes": [f"{m} {r}" for m, r in ROUTES],
                     "app": "The pharmacist app is the frontend: from frontend/, run `npm run dev` and open "
                            "http://localhost:5173 (it proxies /api to this server)."}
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
            out = decide(req, _table())
        except InputError as e:
            return 422, {"error": {"code": "invalid_input", "message": str(e), "field": e.field}}
        log_decision(req, out)
        return 200, out
    if method == "POST" and path == "/api/ask":
        try:
            req = json.loads(body or b"{}")
        except ValueError:
            return 422, {"error": {"code": "invalid_input", "message": "Body is not valid JSON.", "field": None}}
        if not isinstance(req, dict) or not isinstance(req.get("question"), str):
            return 422, {"error": {"code": "invalid_input", "message": "Send {\"question\": \"...\"}.", "field": "question"}}
        try:
            out = ask(req, _table())
        except InputError as e:
            return 422, {"error": {"code": "invalid_input", "message": str(e), "field": e.field}}
        if out["decision"]:
            log_decision({"question": req["question"], "patient": out["read"]["patient"]}, out["decision"])
        return 200, out
    if method == "POST" and path == "/api/booklet/read":
        from . import booklet
        try:
            image, media_type, lang, birth = booklet.parse_request(body or b"", content_type)
        except ValueError as e:
            return 422, {"error": {"code": "invalid_input", "message": str(e), "field": "image"}}
        try:
            return 200, booklet.read(image, media_type, birth, lang)
        except Exception as e:  # noqa: BLE001 - the reader model is unreachable or answered nonsense
            return 502, {"error": {"code": "reader_unavailable", "message": f"Booklet reader failed: {e}", "field": None}}
    if method == "GET" and path == "/api/voice/status":
        from . import voice
        return 200, voice.status()
    if method == "POST" and path == "/api/voice/transcribe":
        from . import voice
        try:
            audio, language = voice.parse_request(body or b"", content_type)
        except voice.VoiceInputError as e:
            return 400, {"error": {"code": "invalid_input", "message": str(e), "field": e.field}}
        try:
            return 200, voice.transcribe(audio, language)
        except voice.VoiceUnavailable as e:
            return 503, {"error": {"code": "voice_unavailable", "message": str(e), "field": None}}
        except ValueError as e:
            return 400, {"error": {"code": "invalid_audio", "message": str(e), "field": "audio"}}
    return 404, {"error": {"code": "not_found",
                           "message": f"No route {method} {path}. Routes: {', '.join(f'{m} {r}' for m, r in ROUTES)}.",
                           "field": None}}


class Handler(BaseHTTPRequestHandler):
    def _send(self, status: int, payload: dict, body: bool = True):
        data = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        if body:
            self.wfile.write(data)

    def do_OPTIONS(self):
        self._send(204, {})

    def do_GET(self):
        self._send(*handle("GET", self.path, None))

    def do_HEAD(self):
        self._send(*handle("GET", self.path, None), body=False)

    def do_POST(self):
        n = int(self.headers.get("Content-Length") or 0)
        self._send(*handle("POST", self.path, self.rfile.read(n) if n else b"", self.headers.get("Content-Type")))

    def log_message(self, format, *args):  # quiet by default
        return None


def warm_reader() -> bool:
    """Loads the booklet reader's model into memory with a 1-token request, so the first photo at the counter does not
    also wait for the model to load (12.6 s measured with gemma4:e4b). Ollama only; the same model, base URL and
    context options as a read (Ollama reloads a model whose num_ctx or num_gpu differ), through the reader's own
    local-only checks. keep_alive (BOOKLET_KEEP_ALIVE, default 30m) holds the model until the first read. Never
    raises: a reader that is not running only means the first read loads it. Returns True when the model answered."""
    try:
        from . import booklet
        provider, models = booklet.provider_settings()
        if provider != "ollama" or not models:
            return False
        booklet._check_ollama_local(models[:1])
        cap = int(os.environ.get("BOOKLET_NUM_PREDICT") or booklet.PAGE_TOKENS)
        opts = {"temperature": 0, "num_ctx": int(os.environ.get("BOOKLET_NUM_CTX") or cap + 3072), "num_predict": 1}
        for k in ("num_gpu", "num_thread"):
            if os.environ.get("BOOKLET_" + k.upper()):
                opts[k] = int(os.environ["BOOKLET_" + k.upper()])
        body = {"model": models[0], "stream": False, "think": False, "options": opts,
                "keep_alive": os.environ.get("BOOKLET_KEEP_ALIVE", "30m"),
                "messages": [{"role": "user", "content": "OK"}]}
        req = urllib.request.Request(booklet._ollama_base() + "/api/chat", json.dumps(body).encode(),
                                     {"Content-Type": "application/json"})
        with booklet._open(req, float(os.environ.get("BOOKLET_TIMEOUT", "300"))) as resp:
            resp.read()
        return True
    except Exception as e:  # noqa: BLE001 - a warm-up never stops the server
        print(f"booklet reader not warmed up ({type(e).__name__}: {e}); the first read loads the model")
        return False


def start_warm_up() -> threading.Thread:
    """Runs warm_reader in a background thread: the server answers at once, the model loads meanwhile."""
    t = threading.Thread(target=warm_reader, name="reader-warm-up", daemon=True)
    t.start()
    return t


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8000)
    a = ap.parse_args()
    if _table() is None:
        print("warning: DATAPACK_DIR not set or table missing; /api/decide will answer 503")
    print(startup_source_report())
    start_warm_up()
    print(f"navigator on http://{a.host}:{a.port}")
    ThreadingHTTPServer((a.host, a.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
