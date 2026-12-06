"""A page press that lands during the watcher's pick-up must not be lost."""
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


class PressDuringAutoPickUp(unittest.TestCase):
    def test_answer_press_while_the_watcher_picks_up_is_not_lost(self):
        monitor = SimpleNamespace(actions={}, publish=Mock())
        clock = Clock()
        desk = Desk(monitor, lambda line: ({}, []), log=Mock(), clock=clock)
        desk.on_hangup = Mock()
        desk.waiting = True

        def pick_up():
            monitor.actions["answer"]({})  # the press lands while the watcher's hook runs
            return False                   # the pick-up then fails (call UI came up late)
        desk.pick_up = pick_up
        drive(desk, clock, [(0.6, "ringing"), (0.6, "ringing"), (0.6, "ringing"), (0.6, "ringing"),
                            (7.0, "call"), (0.6, "call")])
        self.assertTrue(desk.answer.wait(1.0), "the presenter's press was dropped without a word")


if __name__ == "__main__":
    unittest.main()
