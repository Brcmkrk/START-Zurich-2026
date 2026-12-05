"""The reader warm-up at server start: one 1-token request to the local reader model, with the read's own context
options and a keep_alive, never blocking or failing the start."""
import json
import threading
import time

from navigator import booklet, server


class _Resp:
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def read(self):
        return b'{"done": true}'


def _env(monkeypatch, **kw):
    for k in ("BOOKLET_PROVIDER", "BOOKLET_MODELS", "BOOKLET_BASE_URL", "BOOKLET_NUM_PREDICT", "BOOKLET_NUM_CTX",
              "BOOKLET_NUM_GPU", "BOOKLET_NUM_THREAD", "BOOKLET_KEEP_ALIVE"):
        monkeypatch.delenv(k, raising=False)
    for k, v in kw.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setattr(booklet, "_check_ollama_local", lambda models: None)


def test_warm_up_sends_one_token_with_the_reads_context_and_keep_alive(monkeypatch):
    _env(monkeypatch, BOOKLET_MODELS="gemma4:e4b", BOOKLET_NUM_GPU="26")
    sent = []
    monkeypatch.setattr(booklet, "_open", lambda req, timeout: sent.append(req) or _Resp())
    assert server.warm_reader() is True
    assert len(sent) == 1
    req = sent[0]
    assert req.full_url == "http://127.0.0.1:11434/api/chat"
    body = json.loads(req.data)
    assert body["model"] == "gemma4:e4b"
    assert body["keep_alive"] == "30m"
    assert body["options"]["num_predict"] == 1
    # the same num_ctx and GPU layers as a page read, so Ollama keeps the loaded runner for the first photo
    assert body["options"]["num_ctx"] == booklet.PAGE_TOKENS + 3072
    assert body["options"]["num_gpu"] == 26
    assert "images" not in body["messages"][0]


def test_warm_up_keep_alive_and_context_follow_the_environment(monkeypatch):
    _env(monkeypatch, BOOKLET_KEEP_ALIVE="2h", BOOKLET_NUM_CTX="8192")
    sent = []
    monkeypatch.setattr(booklet, "_open", lambda req, timeout: sent.append(req) or _Resp())
    server.warm_reader()
    body = json.loads(sent[0].data)
    assert body["keep_alive"] == "2h" and body["options"]["num_ctx"] == 8192


def test_warm_up_never_raises_when_the_reader_is_down(monkeypatch, capsys):
    _env(monkeypatch)

    def refuse(req, timeout):
        raise ConnectionRefusedError("connection refused")

    monkeypatch.setattr(booklet, "_open", refuse)
    assert server.warm_reader() is False
    assert "not warmed up" in capsys.readouterr().out


def test_warm_up_keeps_the_local_only_rules(monkeypatch):
    _env(monkeypatch, BOOKLET_MODELS="gemma4:31b-cloud")
    monkeypatch.setattr(booklet, "_open", lambda req, timeout: (_ for _ in ()).throw(AssertionError("sent")))
    assert server.warm_reader() is False
    _env(monkeypatch, BOOKLET_BASE_URL="http://example.com:11434")
    assert server.warm_reader() is False


def test_no_warm_up_for_another_provider(monkeypatch):
    _env(monkeypatch, BOOKLET_PROVIDER="openai", BOOKLET_BASE_URL="http://127.0.0.1:8080/v1")
    monkeypatch.setattr(booklet, "_open", lambda req, timeout: (_ for _ in ()).throw(AssertionError("sent")))
    assert server.warm_reader() is False


def test_start_does_not_wait_for_the_model(monkeypatch):
    _env(monkeypatch)
    release = threading.Event()

    def slow(req, timeout):
        release.wait(5)
        return _Resp()

    monkeypatch.setattr(booklet, "_open", slow)
    t0 = time.monotonic()
    t = server.start_warm_up()
    assert time.monotonic() - t0 < 0.5
    assert t.daemon and t.is_alive()
    release.set()
    t.join(5)
    assert not t.is_alive()


def _read_request(monkeypatch):
    """The request a page read sends, captured before it leaves (the default split makes every read a page read)."""
    sent = []

    def stream(req, limit):
        sent.append(req)
        return '{"person": {}, "tables": []}'

    monkeypatch.setattr(booklet, "_stream", stream)
    booklet._ollama_chat(booklet.provider_settings()[1][0], b"jpeg", True)
    return sent[0]


def test_warm_up_matches_a_page_read_so_the_model_is_not_reloaded(monkeypatch):
    for env in ({}, {"BOOKLET_NUM_GPU": "26", "BOOKLET_NUM_THREAD": "8"}, {"BOOKLET_NUM_CTX": "8192"},
                {"BOOKLET_NUM_PREDICT": "2048", "BOOKLET_MODELS": "qwen2.5vl:7b"}):
        _env(monkeypatch, **env)
        read = _read_request(monkeypatch)
        warm = []
        monkeypatch.setattr(booklet, "_open", lambda req, timeout: warm.append(req) or _Resp())
        assert server.warm_reader() is True
        r, w = json.loads(read.data), json.loads(warm[0].data)
        assert warm[0].full_url == read.full_url, env
        assert w["model"] == r["model"] and w["think"] == r["think"], env
        # Ollama reloads a model whose num_ctx, num_gpu or num_thread differ; num_predict may differ
        for k in ("num_ctx", "num_gpu", "num_thread"):
            assert w["options"].get(k) == r["options"].get(k), (env, k)
