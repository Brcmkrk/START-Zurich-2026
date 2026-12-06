"""A call the hook reported as on must arm hang-up detection."""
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


class CallerGoneBeforeFirstInCallPoll(unittest.TestCase):
    def test_caller_hanging_up_right_after_the_pick_up_is_noticed(self):
        monitor = SimpleNamespace(actions={}, publish=Mock())
        clock = Clock()
        desk = Desk(monitor, lambda line: ({}, []), log=Mock(), clock=clock)
        desk.on_hangup = Mock()
        desk.waiting = True
        desk.pick_up = lambda: True  # wa_chrome answer exits 0 only once the call is on

        def leave_wait():
            desk.waiting = False  # main loop: desk.wait returns once answer is set
            return "idle"         # the caller already hung up
        drive(desk, clock, [(0.6, "ringing"), (0.6, "ringing"), (0.6, "ringing"), (0.6, "ringing"),
                            (0.6, leave_wait)] + [(0.6, "idle")] * 30)
        self.assertTrue(desk.answer.is_set())
        self.assertTrue(desk.hang.is_set(), "the agent keeps talking into a call that ended 18 s ago")


if __name__ == "__main__":
    unittest.main()
