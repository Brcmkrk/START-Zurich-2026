"""Opening the engine's port in a browser (JR, 2026-12-05) answered "No route GET ." Now it says what this server is."""
from navigator import server


def test_the_root_says_what_the_engine_is_and_where_the_app_runs():
    for path in ("/", "", "/api", "/api/", "/?x=1"):
        status, body = server.handle("GET", path, None)
        assert status == 200, path
        assert "localhost:5173" in body["app"]
        assert "GET /api/meta" in body["routes"]


def test_the_route_list_is_the_router():
    # every route the router matches is listed, and every listed route answers (not 404, not 500)
    import inspect
    import re
    src = inspect.getsource(server._route)
    routed = set(re.findall(r'method == "(GET|POST)" and path == "(/api/[^"]+)"', src))
    assert routed == set(server.ROUTES)
    for method, route in server.ROUTES:
        status, _ = server.handle(method, route, b"{}" if method == "POST" else None, "application/json")
        assert status not in (404, 500), (method, route, status)


def test_an_unknown_route_names_the_routes():
    status, body = server.handle("GET", "/nope", None)
    assert status == 404
    assert "POST /api/ask" in body["error"]["message"]


def test_the_root_says_when_the_table_is_missing(monkeypatch):
    monkeypatch.setattr(server, "_table", lambda: None)
    status, body = server.handle("GET", "/", None)
    assert status == 200 and body["table_loaded"] is False and "ok" not in body


def test_a_head_request_gets_the_json_headers_without_a_body():
    import threading
    import urllib.request
    from http.server import ThreadingHTTPServer
    srv = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    try:
        req = urllib.request.Request(f"http://127.0.0.1:{srv.server_port}/", method="HEAD")
        with urllib.request.urlopen(req, timeout=5) as r:
            assert r.status == 200
            assert r.headers["Content-Type"].startswith("application/json")
            assert r.read() == b""
    finally:
        srv.shutdown()
