"""wa_chrome.state() reports "idle" when it could not look at the WhatsApp page (evaluate timed out, the script
returned no value, the DevTools list timed out). Desk.watch_app takes that "idle" as "the caller hung up" and ends a
live call. Fake DevTools as in test_wa_chrome.py."""
import io
import json
import socket
import urllib.request

import pytest
import websocket

from voice import wa_chrome
from voice.standby import Desk

PAGE = {"type": "page", "url": "https://web.whatsapp.com/", "webSocketDebuggerUrl": "ws://127.0.0.1:9229/devtools/p"}


class Sock:
    def __init__(self, reply):
        self.reply = reply

    def send(self, message):
        pass

    def recv(self):
        if isinstance(self.reply, Exception):
            raise self.reply
        return json.dumps(self.reply)

    def close(self):
        pass


CALL = {"id": 1, "result": {"result": {"type": "string", "value": '"call"'}}}
FAILURES = {
    # the page's renderer is busy for > 3 s (websocket timeout=3)
    "evaluate timed out": ("ok", websocket.WebSocketTimeoutException("Connection timed out")),
    # Runtime.evaluate answered with an error (context destroyed during a re-render/navigation): no value
    "evaluate error reply": ("ok", {"id": 1, "error": {"code": -32000, "message": "Execution context was destroyed."}}),
    # the DevTools /json list itself timed out (2 s)
    "DevTools list timed out": ("timeout", None),
}


@pytest.fixture
def devtools(monkeypatch):
    plan = []  # one (list, reply) per state() call

    def urlopen(url, *, timeout):
        listing, _ = plan[0]
        if listing == "timeout":
            plan.pop(0)
            raise socket.timeout("timed out")
        return io.BytesIO(json.dumps([PAGE]).encode())

    def connect(url, **kwargs):
        _, reply = plan.pop(0)
        return Sock(reply)

    monkeypatch.setattr(urllib.request, "urlopen", urlopen)
    monkeypatch.setattr(websocket, "create_connection", connect)
    return plan


@pytest.mark.parametrize("failure", list(FAILURES))
def test_state_does_not_report_idle_when_it_could_not_look(devtools, failure):
    devtools.append(FAILURES[failure])
    assert wa_chrome.state() != "idle", f"{failure}: a page that could not be read is reported as 'no call'"


@pytest.mark.parametrize("failure", list(FAILURES))
def test_live_call_is_not_hung_up_when_whatsapp_could_not_be_read(devtools, failure):
    class Monitor:
        actions = {}

        def publish(self, event):
            pass

    hung = []
    desk = Desk(Monitor(), parse=lambda line: ({}, []), log=lambda *a: None)
    desk.on_hangup = lambda: hung.append(True)
    desk.answered("test")  # the agent's call is on (waiting is False)
    devtools.extend([("ok", CALL), FAILURES[failure], FAILURES[failure]])
    times = iter([0.0, 3.0, 6.0])  # each failed look takes its 2-3 s timeout
    desk.watch_app(wa_chrome.state, after=1.5, poll=0, rounds=3, clock=lambda: next(times))
    assert not desk.hang.is_set() and not hung, f"{failure}: the agent hung up a live WhatsApp call"
