"""An answer that lands inside wait()'s reset leaves the call answered with answered_at None."""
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


class IO:
    pass


class OneShot(threading.Event):
    """hang.clear() inside wait() is the moment another thread's answered() runs (once)."""
    def __init__(self, hook):
        super().__init__()
        self.hook = hook

    def clear(self):
        super().clear()
        hook, self.hook = self.hook, None
        if hook:
            hook()


class AnswerInsideWaitReset(unittest.TestCase):
    def test_answer_during_wait_reset_keeps_its_greeting_time_and_hangup_grace(self):
        m, c = Mon(), Clock()
        logs = []
        d = Desk(m, lambda line: ({}, []), log=logs.append, clock=c)
        c.t = 50.0
        def other_thread_answers():  # watch_calls / watch_app answering at this moment, from their own thread
            a = threading.Thread(target=d.answered, args=("a call was accepted on this laptop",), daemon=True)
            a.start()
            a.join(0.2)

        d.hang = OneShot(other_thread_answers)
        t = threading.Thread(target=d.wait, args=(IO(),), daemon=True)
        t.start()
        t.join(2)
        self.assertFalse(t.is_alive())               # wait() returned: the call is answered
        self.assertTrue(d.answer.is_set())
        d.hang = threading.Event()
        d.on_hangup = lambda: None
        c.t = 51.0                                    # a double click on 'answer', 1 s later
        m.actions["hangup"]({})
        self.assertIsNotNone(d.answered_at, "answered call has answered_at None: greeting time and grace lost")
        self.assertFalse(d.hang.is_set(), "a click 1 s after the answer ended the call (HANGUP_GRACE bypassed)")


if __name__ == "__main__":
    unittest.main()
