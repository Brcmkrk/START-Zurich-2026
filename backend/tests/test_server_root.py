"""Opening the engine's port in a browser (JR, 2026-12-05) answered "No route GET ." Now it says what this server is."""
from navigator import server


def test_the_root_says_what_the_engine_is_and_where_the_app_runs():
    for path in ("/", "", "/api", "/api/", "/?x=1"):
        status, body = server.handle("GET", path, None)
        assert status == 200, path
        assert "localhost:5173" in body["app"]
        assert "GET /api/meta" in body["routes"]


def test_every_listed_route_exists():
    for method, route in server.ROUTES:
        status, _ = server.handle(method, route, b"{}" if method == "POST" else None, "application/json")
        assert status != 404, (method, route)


def test_an_unknown_route_names_the_routes():
    status, body = server.handle("GET", "/nope", None)
    assert status == 404
    assert "POST /api/ask" in body["error"]["message"]
