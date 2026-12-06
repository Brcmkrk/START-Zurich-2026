"""A page press while watch_app's own pick-up runs is dropped; if that pick-up fails, nothing answers."""
import threading
import time
import unittest

from voice.standby import Desk


class Mon:
    def __init__(self):
        self.actions, self.events = {}, []

    def publish(self, e):
        self.events.append(e)


class Clock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t


class PagePressDuringAutoPickUp(unittest.TestCase):
    def test_page_press_while_auto_pick_up_runs_is_not_lost_when_it_fails(self):
        m, c = Mon(), Clock()
        d = Desk(m, lambda line: ({}, []), log=lambda s: None, clock=c)
        d.waiting = True
        in_hook, release = threading.Event(), threading.Event()
        watcher = []

        def pick_up():
            if threading.current_thread() in watcher:
                in_hook.set()
                release.wait(2)
                return False  # wa_chrome answer: 'pressed accept, but no call came up within 6 s' -> exit 1
            return True

        d.pick_up = pick_up
        states = iter(["ringing"] * 7 + ["call"] * 5)

        def state():
            c.t += 0.3
            return next(states)

        w = threading.Thread(target=d.watch_app, args=(state, 1.5), kwargs=dict(poll=0, rounds=12), daemon=True)
        watcher.append(w)
        w.start()
        self.assertTrue(in_hook.wait(2))
        m.actions["answer"]({})  # 'Let the AI agent answer', pressed while the auto pick-up is in flight
        release.set()
        w.join(2)
        time.sleep(0.1)  # room for any pick-up thread the press started
        self.assertTrue(d.answer.is_set(), "the page press was dropped: the call is on, the agent stays in standby")


if __name__ == "__main__":
    unittest.main()
