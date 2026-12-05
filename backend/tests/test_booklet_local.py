"""The booklet reader runs on this machine only: GSK allows no cloud model in the live test."""
import pytest

from navigator import booklet


def test_default_is_the_local_ollama_model(monkeypatch):
    for k in ("BOOKLET_PROVIDER", "BOOKLET_BASE_URL", "BOOKLET_MODELS", "BOOKLET_ALLOW_CLOUD"):
        monkeypatch.delenv(k, raising=False)
    assert booklet.provider_settings() == ("ollama", [booklet.LOCAL_MODELS])


@pytest.mark.parametrize("env", [
    {"BOOKLET_PROVIDER": "anthropic"},
    {"BOOKLET_PROVIDER": "openai", "BOOKLET_BASE_URL": "https://api.studio.nebius.com/v1"},
    {"BOOKLET_PROVIDER": "ollama", "BOOKLET_BASE_URL": "https://ollama.com"},
])
def test_cloud_is_refused_without_the_explicit_switch(monkeypatch, env):
    monkeypatch.delenv("BOOKLET_ALLOW_CLOUD", raising=False)
    monkeypatch.delenv("BOOKLET_BASE_URL", raising=False)
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    with pytest.raises(PermissionError):
        booklet.provider_settings()
    with pytest.raises(PermissionError):
        booklet.transcribe(b"\xff\xd8", "image/jpeg")


@pytest.mark.parametrize("url", ["http://127.0.0.1:11434", "http://localhost:11434/v1", "http://[::1]:11434"])
def test_local_endpoints_are_allowed(monkeypatch, url):
    monkeypatch.delenv("BOOKLET_ALLOW_CLOUD", raising=False)
    monkeypatch.setenv("BOOKLET_PROVIDER", "openai")
    monkeypatch.setenv("BOOKLET_BASE_URL", url)
    assert booklet.provider_settings()[0] == "openai"
