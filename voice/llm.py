"""Local LLM client: Ollama's native POST /api/chat on 127.0.0.1, standard library only.

The model only talks: it reads what the caller said and proposes facts and the next sentence. It never decides
(docs/VOICE.md); voice/brain.py validates everything it returns. Nothing leaves the laptop: any host other than
127.0.0.1 / localhost / ::1 is refused.
"""
from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse

LOCAL_HOSTS = ("127.0.0.1", "localhost", "::1")
DEFAULT_URL = "http://127.0.0.1:11434"
DEFAULT_MODEL = os.environ.get("VOICE_LLM_MODEL", "qwen3-vl:2b-instruct")


class LLMError(Exception):
    pass


class Ollama:
    """chat(messages, schema) -> dict parsed from the model's JSON answer. last_ms = wall time of the last call."""

    def __init__(self, model: str = DEFAULT_MODEL, url: str = DEFAULT_URL, timeout: float = 30.0,
                 temperature: float = 0.1, keep_alive: str = "30m", num_ctx: int = 4096):
        url = url.rstrip("/")
        if urlparse(url).hostname not in LOCAL_HOSTS:
            raise LLMError(f"LLM URL must be local (127.0.0.1), got {url}: nothing from the call leaves this laptop")
        self.model, self.url, self.timeout = model, url, timeout
        self.options = {"temperature": temperature, "num_ctx": num_ctx}
        self.keep_alive = keep_alive
        self.last_ms = 0.0
        # a local server is never reached through a proxy
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def _post(self, path: str, body: dict, timeout: float) -> dict:
        req = urllib.request.Request(self.url + path, data=json.dumps(body).encode("utf-8"), method="POST",
                                     headers={"Content-Type": "application/json"})
        try:
            with self.opener.open(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            raise LLMError(f"Ollama HTTP {e.code}: {e.read().decode('utf-8', 'replace')[:300]}") from None
        except (urllib.error.URLError, OSError) as e:
            raise LLMError(f"Ollama not reachable at {self.url} ({e}). Start it (`ollama serve`) or use "
                           f"--brain rules.") from None

    def check(self, warm: bool = True) -> float:
        """Fail early with a clear message if Ollama is down or the model is missing; load the model (warm-up) so
        the first caller turn does not pay the load time. Returns the warm-up time in ms."""
        try:
            with self.opener.open(self.url + "/api/tags", timeout=5) as r:
                names = [m.get("name") for m in json.loads(r.read().decode("utf-8")).get("models", [])]
        except (urllib.error.URLError, OSError, ValueError) as e:
            raise LLMError(f"Ollama not reachable at {self.url} ({e}). Start it (`ollama serve`) or use "
                           f"--brain rules.") from None
        if self.model not in names and self.model + ":latest" not in names:
            raise LLMError(f"model {self.model} not in Ollama ({', '.join(n for n in names if n)}); "
                           f"`ollama pull {self.model}` or pass --llm-model")
        if not warm:
            return 0.0
        t0 = time.perf_counter()
        self._post("/api/generate", {"model": self.model, "prompt": "", "keep_alive": self.keep_alive},
                   timeout=max(self.timeout, 120))
        return (time.perf_counter() - t0) * 1000

    def chat(self, messages: list, schema: dict | None = None) -> dict:
        body = {"model": self.model, "messages": messages, "stream": False, "keep_alive": self.keep_alive,
                "options": self.options, "format": schema or "json"}
        t0 = time.perf_counter()
        try:
            out = self._post("/api/chat", body, timeout=self.timeout)
        finally:
            self.last_ms = (time.perf_counter() - t0) * 1000
        text = (out.get("message") or {}).get("content") or ""
        try:
            data = json.loads(text)
        except ValueError:
            raise LLMError(f"model answer is not JSON: {text[:200]!r}") from None
        if not isinstance(data, dict):
            raise LLMError(f"model answer is not a JSON object: {text[:200]!r}")
        return data
