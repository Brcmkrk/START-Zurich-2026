"""The booklet reader runs on this machine only: GSK allows no cloud model in the live test, and no setting changes that."""
import io
import json
import urllib.request

import pytest

from navigator import booklet

ENV = ("BOOKLET_PROVIDER", "BOOKLET_BASE_URL", "BOOKLET_MODELS")


@pytest.fixture(autouse=True)
def _clean(monkeypatch):
    for k in ENV:
        monkeypatch.delenv(k, raising=False)
    booklet._LOCAL_CHECKED.clear()


def test_default_is_the_local_ollama_model():
    assert booklet.provider_settings() == ("ollama", [booklet.LOCAL_MODELS])


@pytest.mark.parametrize("env", [
    {"BOOKLET_PROVIDER": "anthropic"},
    {"BOOKLET_PROVIDER": "openai", "BOOKLET_BASE_URL": "https://api.studio.nebius.com/v1"},
    {"BOOKLET_PROVIDER": "ollama", "BOOKLET_BASE_URL": "https://ollama.com"},
    {"BOOKLET_PROVIDER": "openai", "BOOKLET_BASE_URL": "http://10.0.0.5:8000/v1"},
    {"BOOKLET_MODELS": "qwen3-vl:235b-cloud"},
    {"BOOKLET_MODELS": "qwen3-vl:4b-instruct,Qwen/Qwen3-VL-4B"},
])
def test_cloud_is_refused_and_no_setting_allows_it(monkeypatch, env):
    monkeypatch.setenv("BOOKLET_ALLOW_CLOUD", "1")  # the old switch no longer exists; it must change nothing
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    with pytest.raises(PermissionError):
        booklet.provider_settings()
    with pytest.raises(PermissionError):
        booklet.transcribe(b"\xff\xd8", "image/jpeg")


@pytest.mark.parametrize("url", ["http://127.0.0.1:11434", "http://localhost:11434/v1", "http://[::1]:11434"])
def test_local_endpoints_are_allowed(monkeypatch, url):
    monkeypatch.setenv("BOOKLET_PROVIDER", "openai")
    monkeypatch.setenv("BOOKLET_BASE_URL", url)
    assert booklet.provider_settings()[0] == "openai"


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def test_an_ollama_model_served_from_a_remote_host_is_refused(monkeypatch):
    """Ollama forwards a ':cloud' model to ollama.com even on 127.0.0.1; /api/show names the remote host."""
    calls = []

    def fake_open(req, timeout=None):
        calls.append(req.full_url)
        assert req.full_url.endswith("/api/show")
        return _Resp(json.dumps({"remote_host": "https://ollama.com:443", "remote_model": "qwen3-vl:235b"}).encode())

    monkeypatch.setattr(booklet._OPENER, "open", fake_open)
    with pytest.raises(PermissionError):
        booklet.transcribe(b"\xff\xd8", "image/jpeg")
    assert calls == ["http://127.0.0.1:11434/api/show"]  # refused before any image is sent


def test_requests_ignore_proxies_and_redirects(monkeypatch):
    monkeypatch.setenv("HTTP_PROXY", "http://proxy.example:3128")
    monkeypatch.setenv("http_proxy", "http://proxy.example:3128")
    handlers = {type(h) for h in booklet._OPENER.handlers}
    # the opener holds no proxy route (the default ProxyHandler would read HTTP_PROXY)
    assert not any(isinstance(h, urllib.request.ProxyHandler) and h.proxies for h in booklet._OPENER.handlers)
    fresh = urllib.request.build_opener(urllib.request.ProxyHandler({}), booklet._NoRedirect())
    assert not any(hasattr(h, "http_open") and isinstance(h, urllib.request.ProxyHandler) for h in fresh.handlers)
    assert booklet._NoRedirect in handlers
    req = urllib.request.Request("http://127.0.0.1:1/x")
    assert booklet._NoRedirect().redirect_request(req, None, 302, "Found", {}, "https://ollama.com/") is None


def test_a_host_that_resolves_off_this_machine_is_refused_at_request_time(monkeypatch):
    monkeypatch.setattr(booklet.socket, "getaddrinfo", lambda *a, **k: [(2, 1, 6, "", ("93.184.216.34", 0))])
    with pytest.raises(PermissionError):
        booklet._open(urllib.request.Request("http://localhost:11434/api/chat"), 1)


@pytest.mark.parametrize("box, want", [
    ([0.1, 0.2, 0.5, 0.1], {"x": 0.1, "y": 0.2, "w": 0.5, "h": 0.1}),
    ([0.1, 0.2, 1.5, 0.1], dict.fromkeys("xywh", 0.0)),
    ([0, 0, 1.00005, 1], {"x": 0.0, "y": 0.0, "w": 1.0, "h": 1.0}),
    ([1, 0, 0.1, 0.1], dict.fromkeys("xywh", 0.0)),
    ([-0.1, 0.2, 0.5, 0.1], dict.fromkeys("xywh", 0.0)),
    ([120, 340, 200, 40], dict.fromkeys("xywh", 0.0)),
    ([0.1, 0.2, 0, 0.1], dict.fromkeys("xywh", 0.0)),
    (None, dict.fromkeys("xywh", 0.0)),
    (["a", 0, 0, 0], dict.fromkeys("xywh", 0.0)),
    (["0", 0, "0.5", 1], dict.fromkeys("xywh", 0.0)),
    ([False, 0, True, 1], dict.fromkeys("xywh", 0.0)),
    ([0.1, 0.2, 0.5], dict.fromkeys("xywh", 0.0)),
    ([float("nan"), 0, 0.5, 0.5], dict.fromkeys("xywh", 0.0)),
    ([0, 0, 1.0001, 1], {"x": 0.0, "y": 0.0, "w": 1.0, "h": 1.0}),
    ([0, 0, 1.0002, 1], dict.fromkeys("xywh", 0.0)),
    ([0, 0, 10**309, 1], dict.fromkeys("xywh", 0.0)),
])
def test_a_crop_outside_the_image_becomes_the_no_box_value(box, want):
    assert booklet._crop(box) == want
