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
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOST = "127.0.0.1"
PAGE = Path(__file__).parent / "monitor" / "index.html"
MAX_EVENTS = 2000  # one call; a call that long drops its oldest events
CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'"


class Hub:
    """The events of the current call, in memory, and the pages listening to them."""

    def __init__(self):
        self.lock = threading.Lock()
        self.events = []
        self.clients = []

    def publish(self, event: dict):
        with self.lock:
            if event.get("type") == "call_started":
                self.events = [event]
            elif event.get("type") == "call_ended":
                self.events = []  # the call is over: forget it
            else:
                self.events = (self.events + [event])[-MAX_EVENTS:]
            for q in self.clients:
                q.put(event)

    def subscribe(self) -> queue.Queue:
        q = queue.Queue()
        with self.lock:
            for e in self.events:
                q.put(e)
            self.clients.append(q)
        return q

    def unsubscribe(self, q):
        with self.lock:
            if q in self.clients:
                self.clients.remove(q)

    def close(self):
        with self.lock:
            self.events = []
            for q in self.clients:
                q.put(None)  # ends that page's stream


class Handler(BaseHTTPRequestHandler):
    server_version = "CallMonitor"
    keepalive = 15.0  # seconds between comment lines on a quiet stream

    def log_message(self, *args):  # no access log: nothing about a call is written anywhere
        pass

    def head(self, status: int, ctype: str, length: int | None = None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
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

    def do_GET(self):
        port = self.server.server_address[1]
        if self.headers.get("Host") not in (f"{HOST}:{port}", f"localhost:{port}"):
            return self.plain(403, "local only")  # a page on another site cannot reach us under its own name
        path = self.path.split("?")[0]
        if path in ("/", "/index.html"):
            body = PAGE.read_bytes()
            self.head(200, "text/html; charset=utf-8", len(body))
            self.wfile.write(body)
        elif path == "/events":
            self.stream()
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

    def __init__(self, host: str = HOST, port: int = 8765):
        if host != HOST:
            raise ValueError(f"the call monitor binds to {HOST} only, not {host!r}: nothing from a call leaves "
                             "this laptop")
        self.hub = Hub()
        self.server = ThreadingHTTPServer((HOST, port), Handler)
        self.server.daemon_threads = True
        self.server.hub = self.hub
        self.port = self.server.server_address[1]
        self.url = f"http://{HOST}:{self.port}"
        self.thread = None

    def publish(self, event: dict):
        self.hub.publish(event)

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
