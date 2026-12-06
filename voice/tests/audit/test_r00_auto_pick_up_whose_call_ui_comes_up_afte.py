"""Late call UI after the watcher's own Accept: the agent must still answer."""
import unittest
from types import SimpleNamespace
from unittest.mock import Mock

from voice.standby import Desk


class Clock:
    def __init__(self, t=100.0):
        self.t = t

    def __call__(self):
        return self.t


def drive(desk, clock, script, after=1.5):
    steps = iter(script)

    def state():
        dt, s = next(steps)
        clock.t += dt
        return s() if callable(s) else s
    desk.watch_app(state, after, poll=0, rounds=len(script))


class LateCallUiAfterAutoPickUp(unittest.TestCase):
    def test_agent_answers_when_its_own_accept_connects_late(self):
        monitor = SimpleNamespace(actions={}, publish=Mock())
        clock = Clock()
        desk = Desk(monitor, lambda line: ({}, []), log=Mock(), clock=clock)
        desk.on_hangup = Mock()
        desk.waiting = True
        desk.pick_up = Mock(return_value=False)  # wa_chrome answer: Accept clicked, no call UI within 6 s
        drive(desk, clock, [(0.6, "ringing"), (0.6, "ringing"), (0.6, "ringing"), (0.6, "ringing"),
                            (7.0, "call")] + [(0.6, "call")] * 20)
        desk.pick_up.assert_called_once_with()
        self.assertTrue(desk.answer.is_set(),
                        "WhatsApp shows the call the agent accepted, yet the agent never answers: the caller "
                        "hears silence until someone presses the page button")


if __name__ == "__main__":
    unittest.main()
