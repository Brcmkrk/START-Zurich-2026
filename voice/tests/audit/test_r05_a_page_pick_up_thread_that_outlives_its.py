"""A page pick-up thread that outlives its call answers the next standby."""
import threading
import time
import unittest

from voice.standby import Desk


class Mon:
    def __init__(self):
        self.actions, self.events = {}, []

    def publish(self, e):
        self.events.append(e)


class IO:  # no mic: Desk.wait starts no ring-watch thread
    pass


def start_wait(d, m):
    """Desk.wait in a thread (the main loop); returns once standby is published."""
    before = sum(e.get("type") == "standby" for e in m.events)
    t = threading.Thread(target=d.wait, args=(IO(),), daemon=True)
    t.start()
    for _ in range(400):
        if sum(e.get("type") == "standby" for e in m.events) > before:
            break
        time.sleep(0.005)
    return t


class StalePickUpCrossesIntoNextCall(unittest.TestCase):
    def test_slow_page_pick_up_does_not_answer_the_next_standby(self):
        m = Mon()
        d = Desk(m, lambda line: ({}, []), log=lambda s: None)
        in_hook, release = threading.Event(), threading.Event()

        def pick_up():
            in_hook.set()
            release.wait(3)
            return True

        d.pick_up = pick_up
        w1 = start_wait(d, m)
        m.actions["answer"]({})              # page press: the pick-up thread starts and blocks in the hook
        self.assertTrue(in_hook.wait(2))
        d.answered("a call was accepted on this laptop")  # watch_calls answers first
        w1.join(2)
        self.assertFalse(w1.is_alive())
        w2 = start_wait(d, m)                # the call ended at once; standby for the next call
        release.set()                        # the first call's pick-up hook returns now
        time.sleep(0.5)
        alive = w2.is_alive()
        d.answered("cleanup")
        w2.join(2)
        self.assertTrue(alive, "the next standby was answered by the previous call's pick-up thread")


if __name__ == "__main__":
    unittest.main()
