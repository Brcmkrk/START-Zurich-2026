"""Exercise the CLI against in-memory DevTools HTTP and WebSocket responses."""

import io
import json
from pathlib import Path
import re
import runpy
import sys
import urllib.error
import urllib.request

import pytest
import websocket

from voice import wa_chrome


SCRIPT = Path(__file__).parent.parent / "wa_chrome.py"


def target(name, *, kind="page", url="https://web.whatsapp.com/"):
    return {
        "type": kind,
        "url": url,
        "webSocketDebuggerUrl": f"ws://127.0.0.1:9229/devtools/{name}",
    }


class FakeSocket:
    def __init__(self, value):
        self.value = value
        self.messages = []
        self.closed = False

    def send(self, message):
        self.messages.append(json.loads(message))

    def recv(self):
        if isinstance(self.value, Exception):
            raise self.value
        return json.dumps({"id": 1, "result": {"result": {"value": self.value}}})

    def close(self):
        self.closed = True


@pytest.fixture
def devtools(monkeypatch, capsys):
    def run(mode, targets=(), responses=(), *, offline=False):
        sockets = {}

        def urlopen(url, *, timeout):
            assert url == "http://127.0.0.1:9229/json"
            if offline:
                raise urllib.error.URLError(ConnectionRefusedError("connection refused"))
            return io.BytesIO(json.dumps(targets).encode())

        pending = iter(responses)
        attempts = []

        def connect(url, **kwargs):
            attempts.append(url)
            socket = FakeSocket(next(pending))
            sockets[url] = socket
            return socket

        monkeypatch.setattr(urllib.request, "urlopen", urlopen)
        monkeypatch.setattr(websocket, "create_connection", connect)
        monkeypatch.setattr(sys, "argv", [str(SCRIPT), mode])
        with pytest.raises(SystemExit) as exit_info:
            runpy.run_path(str(SCRIPT), run_name="__main__")
        return exit_info.value.code, capsys.readouterr(), attempts, sockets

    return run


def test_hangup_reports_click(devtools):
    code, output, _, _ = devtools("hangup", [target("call")], ['"End call"'])
    assert code == 0
    assert output.out.strip() == "wa_chrome: ended the call (End call)"


def test_hangup_reports_no_call_when_all_pages_return_null(devtools):
    pages = [target("first"), target("second")]
    code, output, attempts, _ = devtools("hangup", pages, ["null", "null"])
    # each page once to look for the end-call button, then once more to log the buttons it shows (wa_buttons.log)
    assert attempts[:2] == [page["webSocketDebuggerUrl"] for page in pages]
    assert code == 1
    assert output.out.strip() == "wa_chrome: no call to end"


def test_only_whatsapp_pages_are_evaluated(devtools):
    chat = target("chat")
    targets = [
        target("other", url="https://example.test/"),
        target("worker", kind="service_worker"),
        chat,
    ]
    code, _, attempts, _ = devtools("hangup", targets, ['"End call"'])
    assert attempts == [chat["webSocketDebuggerUrl"]]
    assert code == 0


@pytest.mark.parametrize("mode", ["hangup", "buttons"])
def test_unreachable_port_prints_hint_and_exits_one(devtools, mode):
    code, output, attempts, _ = devtools(mode, offline=True)
    assert attempts == []
    assert "no agent Chrome on port 9229" in output.out
    assert "start it with ./call.sh chrome" in output.out
    assert "Traceback" not in output.out + output.err
    assert code == 1


def test_end_call_regex_matches_only_expected_test_labels():
    regex = re.compile(wa_chrome.END_CALL, re.IGNORECASE)
    for label in ("End call", "Anruf beenden", "Raccrocher", "Hang up", "eNd CaLl"):
        assert regex.search(label), label
    for label in ("Video", "Mute", "Beenden der Videofreigabe", "Call info"):
        assert not regex.search(label), label


def test_runtime_evaluate_sets_return_by_value_and_user_gesture(devtools):
    page = target("call")
    code, _, _, sockets = devtools("hangup", [page], ['"End call"'])
    assert code == 0
    socket = sockets[page["webSocketDebuggerUrl"]]
    message, = socket.messages
    assert message["method"] == "Runtime.evaluate"
    assert message["params"]["returnByValue"] is True
    assert message["params"]["userGesture"] is True
    assert socket.closed


def test_hangup_continues_after_evaluation_error(devtools):
    pages = [target("closed"), target("active")]
    code, output, attempts, sockets = devtools(
        "hangup", pages, [RuntimeError("page closed"), '"End call"']
    )
    assert attempts == [page["webSocketDebuggerUrl"] for page in pages]
    assert all(socket.closed for socket in sockets.values())
    assert code == 0
    assert "page closed" in output.out
    assert "ended the call (End call)" in output.out


def test_buttons_prints_list(devtools):
    code, output, _, _ = devtools("buttons", [target("call")], ['["Mute", "End call"]'])
    assert code == 0
    assert json.loads(output.out) == [["Mute", "End call"]]
