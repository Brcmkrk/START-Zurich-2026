"""Live call monitor: one page on 127.0.0.1 that shows a call as it happens (transcript, facts, verdicts, timings).

    python -m voice.phone_loop --lang en --canton ZH --text --monitor      # then open http://127.0.0.1:8765

Standard library only. The server binds to 127.0.0.1 and refuses any other address. It serves voice/monitor/index.html
and streams the events of voice/events.py as Server-Sent Events on /events. Events of the current call are kept in
memory so a page opened mid-call can catch up; they are dropped when the call ends. Nothing is written to a file and
nothing is logged.
"""
from __future__ import annotations

import json
import queue
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

HOST = "127.0.0.1"
PAGE = Path(__file__).parent / "monitor" / "index.html"
MAX_EVENTS = 2000  # one call; a call that long drops its oldest events
MAX_CALLS = 50     # the call inbox; the oldest entry goes first


APP_PORTS = (5173, 4173)  # the app (frontend/): Vite dev server and preview, see frontend/vite.config.ts


def loopback(origin, ports=APP_PORTS) -> bool:
    """An Origin header of the app's page on this laptop: http on 127.0.0.1, localhost or [::1], on one of the app's
    ports. Another page on localhost (another dev server, a notebook, a tool on another port) is not the app."""
    try:
        u = urlparse(origin or "")
        port = u.port
    except ValueError:
        return False
    return u.scheme == "http" and u.hostname in (HOST, "localhost", "::1") and port in ports


def json_body(ctype) -> bool:
    """Content-Type application/json. A browser sends it cross-origin only after the OPTIONS preflight, so a page
    cannot reach the buttons with a plain form or text/plain POST."""
    return (ctype or "").split(";")[0].strip().lower() == "application/json"


# POST routes the app's page may use: the call buttons (phone_loop --standby) and the inbox tick-off. The app's
# Voice agent view (frontend/) reaches them same-origin through its /voice-desk proxy, which keeps the browser's
# Origin (http://127.0.0.1:<app port>) and names this server in Host.
APP_ACTIONS = ("answer", "hangup", "confirm", "calls/done")
CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'"


class Hub:
    """The events of the current call, in memory, and the pages listening to them."""

    def __init__(self):
        self.lock = threading.Lock()
        self.events = []
        self.idle = None  # between calls: the last standby event, for a page opened then
        self.calls = []   # the call inbox (--callback): finished calls waiting for the pharmacist, memory only
        self.clients = []

    def inbox(self) -> dict:
        return {"type": "inbox", "calls": list(self.calls)}

    def publish(self, event: dict):
        with self.lock:
            if event.get("type") == "inbox":
                pass  # the list itself is self.calls; a new page gets it on subscribe
            elif event.get("type") == "standby":
                self.idle = event
            elif event.get("type") == "call_started":
                self.idle, self.events = None, [event]
            elif event.get("type") == "call_ended":
                self.events = []  # the call is over: forget it
            else:
                self.events = (self.events + [event])[-MAX_EVENTS:]
            for q in self.clients:
                q.put(event)

    def subscribe(self) -> queue.Queue:
        q = queue.Queue()
        with self.lock:
            for e in ([self.inbox()] if self.calls else []) + ([self.idle] if self.idle else []) + self.events:
                q.put(e)
            self.clients.append(q)
        return q

    def unsubscribe(self, q):
        with self.lock:
            if q in self.clients:
                self.clients.remove(q)

    def close(self):
        with self.lock:
            self.events, self.idle, self.calls = [], None, []
            for q in self.clients:
                q.put(None)  # ends that page's stream


class Handler(BaseHTTPRequestHandler):
    server_version = "CallMonitor"
    keepalive = 15.0  # seconds between comment lines on a quiet stream

    def log_message(self, *args):  # no access log: nothing about a call is written anywhere
        pass

    def head(self, status: int, ctype: str, length: int | None = None, cors: bool = False):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        if cors and loopback(self.headers.get("Origin"), self.server.app_ports):  # the inbox, for the app's page
            self.send_header("Access-Control-Allow-Origin", self.headers.get("Origin"))
            self.send_header("Access-Control-Allow-Methods", "GET, POST")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Vary", "Origin")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        if length is not None:
            self.send_header("Content-Length", str(length))
        self.end_headers()

    def plain(self, status: int, text: str):
        body = text.encode("utf-8")
        self.head(status, "text/plain; charset=utf-8", len(body))
        self.wfile.write(body)

    def local(self) -> bool:
        """The request names this server as 127.0.0.1 or localhost: a page on another site cannot reach us under
        its own name."""
        port = self.server.server_address[1]
        return self.headers.get("Host") in (f"{HOST}:{port}", f"localhost:{port}")

    def do_POST(self):
        """The page's buttons (answer, confirm, hangup), when phone_loop --standby registered them."""
        try:
            size = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            size = -1
        # Read the body before any refusal: closing with unread data resets the connection and the refusal is lost.
        raw = self.rfile.read(min(max(size, 0), 65536))
        port = self.server.server_address[1]
        name, origin = self.path.strip("/"), self.headers.get("Origin")
        ours = origin in (f"http://{HOST}:{port}", f"http://localhost:{port}")
        # Our own page, or the app's page on localhost (its Voice agent view) for the buttons and the inbox, always
        # with a JSON body. No Origin, "null", another site or another port on localhost: refused.
        app = name in APP_ACTIONS and loopback(origin, self.server.app_ports)
        if not self.local() or not (ours or app) or not json_body(self.headers.get("Content-Type")):
            return self.plain(403, "local only")
        action = self.server.actions.get(name)
        if action is None:
            return self.plain(404, "not found")
        try:
            body = json.loads(raw or b"{}") if 0 <= size <= 2000 else None
        except ValueError:
            body = None
        if not isinstance(body, dict):
            return self.plain(400, "a small JSON object, please")
        action(body)
        self.head(204, "text/plain; charset=utf-8", 0, cors=name in APP_ACTIONS)

    def do_OPTIONS(self):
        """The browser's question before the app on localhost posts to the inbox or presses a button."""
        if (not self.local() or self.path.strip("/") not in APP_ACTIONS
                or not loopback(self.headers.get("Origin"), self.server.app_ports)):
            return self.plain(403, "local only")
        self.head(204, "text/plain; charset=utf-8", 0, cors=True)

    def do_GET(self):
        if not self.local():
            return self.plain(403, "local only")
        path = self.path.split("?")[0]
        if path in ("/", "/index.html"):
            body = PAGE.read_bytes()
            self.head(200, "text/html; charset=utf-8", len(body))
            self.wfile.write(body)
        elif path == "/events":
            self.stream()
        elif path == "/calls":
            with self.server.hub.lock:
                body = json.dumps({"calls": self.server.hub.calls}, ensure_ascii=False).encode("utf-8")
            self.head(200, "application/json; charset=utf-8", len(body), cors=True)
            self.wfile.write(body)
        else:
            self.plain(404, "not found")

    def stream(self):
        hub = self.server.hub
        q = hub.subscribe()
        try:
            self.head(200, "text/event-stream; charset=utf-8")
            self.wfile.write(b"retry: 2000\n\n")
            self.wfile.flush()
            while True:
                try:
                    event = q.get(timeout=self.keepalive)
                except queue.Empty:
                    self.wfile.write(b": keep-alive\n\n")
                    self.wfile.flush()
                    continue
                if event is None:
                    return
                self.wfile.write(b"data: " + json.dumps(event, ensure_ascii=False).encode("utf-8") + b"\n\n")
                self.wfile.flush()
        except OSError:  # the page was closed
            pass
        finally:
            hub.unsubscribe(q)


class Monitor:
    """The server. Monitor(port=0) picks a free port; .start() serves on a daemon thread; .publish(event) is the
    sink for voice.events.Tap; .close() stops it and forgets everything."""

    def __init__(self, host: str = HOST, port: int = 8765, app_ports=APP_PORTS):
        if host != HOST:
            raise ValueError(f"the call monitor binds to {HOST} only, not {host!r}: nothing from a call leaves "
                             "this laptop")
        self.hub = Hub()
        self.server = ThreadingHTTPServer((HOST, port), Handler)
        self.server.daemon_threads = True
        self.server.hub = self.hub
        self.server.app_ports = tuple(app_ports)  # the app's ports on localhost that may press the buttons
        self.actions = self.server.actions = {}  # name -> callable(body dict), for POST /<name>
        self.actions["calls/done"] = lambda body: self.call_done(body.get("id"))
        self.port = self.server.server_address[1]
        self.url = f"http://{HOST}:{self.port}"
        self.thread = None

    def publish(self, event: dict):
        self.hub.publish(event)

    def add_call(self, summary: dict | None) -> dict | None:
        """Put a finished call (voice.collect.summary) into the inbox for the pharmacist's screen."""
        if not summary:
            return None
        entry = {"id": secrets.token_hex(4), "received_at": time.strftime("%Y-%m-%dT%H:%M:%S"), **summary}
        with self.hub.lock:
            self.hub.calls = (self.hub.calls + [entry])[-MAX_CALLS:]
        self.hub.publish(self.hub.inbox())
        return entry

    def call_done(self, call_id):
        """The pharmacist called back: the entry is forgotten."""
        with self.hub.lock:
            self.hub.calls = [c for c in self.hub.calls if c["id"] != call_id]
        self.hub.publish(self.hub.inbox())

    def pending(self) -> int:
        """How many calls wait for a callback."""
        with self.hub.lock:
            return len(self.hub.calls)

    def wait_until_empty(self, timeout: float | None = None, interval: float = 0.5) -> bool:
        """Block until the pharmacist has marked every call called back (True), or until timeout (False). Keeps a
        one-call run alive so the pharmacist's screen can still read the inbox after the caller hung up."""
        end = None if timeout is None else time.monotonic() + timeout
        while self.pending():
            if end is not None and time.monotonic() >= end:
                return False
            time.sleep(interval if end is None else max(0.0, min(interval, end - time.monotonic())))
        return True

    def start(self):
        self.thread = threading.Thread(target=self.server.serve_forever, name="call-monitor", daemon=True)
        self.thread.start()
        return self

    def close(self):
        self.hub.close()
        if self.thread:
            self.server.shutdown()
            self.thread.join(timeout=5)
        self.server.server_close()
