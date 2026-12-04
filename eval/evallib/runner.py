"""Send cases to the engine and time each answer. Two transports with the same interface:

- HttpTransport: POST {url}/api/decide, like the counter screen does (default).
- InProcessTransport: imports navigator.server.handle from a backend folder and calls it without a socket
  (the same routing function the HTTP server uses; needs Python 3.10+ because of the backend's annotations).
"""
from __future__ import annotations

import copy
import json
import socket
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path

START_HINT = (
    "Start the engine (branch task/2-engine) from the backend folder:\n"
    "  bash:       DATAPACK_DIR=/path/to/GSK_Data_pack python -m navigator.server --port 8000\n"
    "  PowerShell: $env:DATAPACK_DIR='C:\\path\\to\\GSK_Data_pack'; python -m navigator.server --port 8000\n"
    "The data pack stays outside the repo; DATAPACK_DIR points to your local copy."
)


class HarnessError(Exception):
    """A problem with the run itself (engine unreachable, table not loaded, bad backend path): exit non-zero."""


@dataclass
class Outcome:
    status: int | None  # HTTP status, None if the request did not complete
    payload: dict | None
    seconds: float | None
    error: str | None = None  # "timeout", "http 422: ...", ...


@dataclass
class Run:
    case_id: str
    language: str | None  # language sent (None = engine default)
    outcome: Outcome

    @property
    def ok(self) -> bool:
        return self.outcome.status == 200 and isinstance(self.outcome.payload, dict)

    @property
    def response(self) -> dict | None:
        return self.outcome.payload if self.ok else None


def _error_text(status: int | None, payload: dict | None) -> str:
    err = (payload or {}).get("error") if isinstance(payload, dict) else None
    if isinstance(err, dict):
        return f"http {status}: {err.get('code')}: {err.get('message')} (field {err.get('field')})"
    return f"http {status}"


class HttpTransport:
    def __init__(self, url: str, timeout: float = 60.0):
        self.url = url.rstrip("/")
        self.timeout = timeout

    def describe(self) -> str:
        return f"http {self.url}"

    def _call(self, method: str, path: str, body: dict | None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(self.url + path, data=data, method=method,
                                     headers={"Content-Type": "application/json", "Accept": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as r:
                return r.status, json.loads(r.read().decode("utf-8") or "null")
        except urllib.error.HTTPError as e:
            try:
                payload = json.loads(e.read().decode("utf-8") or "null")
            except ValueError:
                payload = None
            return e.code, payload

    def meta(self) -> dict:
        try:
            status, payload = self._call("GET", "/api/meta", None)
        except (urllib.error.URLError, ConnectionError, socket.timeout, TimeoutError, ValueError) as e:
            raise HarnessError(f"Cannot reach the engine at {self.url} ({e}).\n{START_HINT}") from None
        if status != 200 or not isinstance(payload, dict):
            raise HarnessError(f"GET {self.url}/api/meta answered {_error_text(status, payload)}.\n{START_HINT}")
        return payload

    def decide(self, request: dict) -> tuple:
        """Returns (status, payload). Raises socket.timeout/TimeoutError on timeout, HarnessError if unreachable."""
        try:
            return self._call("POST", "/api/decide", request)
        except (socket.timeout, TimeoutError):
            raise
        except urllib.error.URLError as e:
            if isinstance(e.reason, (socket.timeout, TimeoutError)):
                raise TimeoutError(str(e.reason)) from None
            raise HarnessError(f"Lost the engine at {self.url} ({e.reason}).\n{START_HINT}") from None
        except ConnectionError as e:
            raise HarnessError(f"Lost the engine at {self.url} ({e}).\n{START_HINT}") from None


class InProcessTransport:
    def __init__(self, backend: Path):
        backend = Path(backend).resolve()
        if not (backend / "navigator" / "server.py").exists():
            raise HarnessError(f"No navigator/server.py under {backend}. Point --backend at the backend folder of "
                               "branch task/2-engine (e.g. a worktree of it).")
        sys.path.insert(0, str(backend))
        try:
            from navigator.server import handle  # type: ignore[import-not-found]
        except Exception as e:  # noqa: BLE001 - report any import problem as a harness error
            raise HarnessError(f"Cannot import navigator.server from {backend}: {type(e).__name__}: {e}") from None
        self._handle = handle
        self.backend = backend

    def describe(self) -> str:
        return f"in-process {self.backend}"

    def meta(self) -> dict:
        status, payload = self._handle("GET", "/api/meta", None)
        if status != 200:
            raise HarnessError(f"/api/meta answered {_error_text(status, payload)}.")
        return payload

    def decide(self, request: dict) -> tuple:
        return self._handle("POST", "/api/decide", json.dumps(request).encode("utf-8"))


def run_one(transport, request: dict) -> Outcome:
    t0 = time.perf_counter()
    try:
        status, payload = transport.decide(request)
    except (socket.timeout, TimeoutError):
        return Outcome(None, None, None, "timeout")
    seconds = time.perf_counter() - t0
    if status == 503:
        raise HarnessError(f"The engine answered {_error_text(status, payload)}. Is DATAPACK_DIR set for the "
                           f"engine process?\n{START_HINT}")
    if status != 200 or not isinstance(payload, dict):
        return Outcome(status, payload if isinstance(payload, dict) else None, seconds, _error_text(status, payload))
    return Outcome(status, payload, seconds)


def run_cases(cases: list, transport, languages: list | None = None, progress=None) -> list:
    """Run every ready case, once per language in `languages` (or in the case's own language if None)."""
    runs: list[Run] = []
    for case in cases:
        if not case.ready:
            continue
        langs = languages or [case.request.get("language")]
        for lang in langs:
            req = copy.deepcopy(case.request)
            if lang is not None:
                req["language"] = lang
            outcome = run_one(transport, req)
            runs.append(Run(case.id, lang, outcome))
            if progress:
                progress(case, lang, outcome)
    return runs
