"""A DevTools stall during a call must not read as 'the caller hung up'."""
import io
import json
import unittest
import urllib.request
from types import SimpleNamespace
from unittest.mock import Mock, patch

import websocket

from voice import wa_chrome
from voice.standby import Desk


class Clock:
    def __init__(self, t=100.0):
        self.t = t

    def __call__(self):
        return self.t


class ProbeStallDuringCall(unittest.TestCase):
    def test_two_devtools_timeouts_do_not_end_a_live_call(self):
        monitor = SimpleNamespace(actions={}, publish=Mock())
        clock = Clock()
        desk = Desk(monitor, lambda line: ({}, []), log=Mock(), clock=clock)
        desk.on_hangup = Mock()
        desk.answered("connected")
        desk.waiting = False
        page = {"type": "page", "url": "https://web.whatsapp.com/",
                "webSocketDebuggerUrl": "ws://127.0.0.1:9229/devtools/page/1"}
        replies = iter(['"call"', websocket.WebSocketTimeoutException("timed out"),
                        websocket.WebSocketTimeoutException("timed out"), '"call"', '"call"'])

        class Sock:
            def __init__(self, value): self.value = value
            def send(self, m): pass
            def recv(self):
                if isinstance(self.value, Exception):
                    clock.t += 3.0  # the websocket timeout in wa_chrome.evaluate
                    raise self.value
                return json.dumps({"id": 1, "result": {"result": {"value": self.value}}})
            def close(self): pass

        def urlopen(url, timeout):
            return io.BytesIO(json.dumps([page]).encode())

        def state():
            clock.t += 0.6
            return wa_chrome.state()
        with patch.object(urllib.request, "urlopen", urlopen), \
                patch.object(websocket, "create_connection", lambda url, **kw: Sock(next(replies))):
            desk.watch_app(state, 1.5, poll=0, rounds=5)
        self.assertFalse(desk.hang.is_set(), "a DevTools stall was read as 'the caller hung up'")
        desk.on_hangup.assert_not_called()


if __name__ == "__main__":
    unittest.main()
