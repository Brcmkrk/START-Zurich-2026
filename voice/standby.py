"""Standby for the live monitor (`phone_loop --standby`): the loop waits, the page shows when a call seems to come
in, and a person starts the agent, confirms fields and hangs up from the page instead of the console.

"A call seems to come in" is sound on the input the loop listens to (the ring tone on the laptop speaker). It is a
hint for the person at the laptop, nothing more: the agent starts only when someone presses the button, and the call
itself is still accepted in the phone app by a person.

Standard library only; the audio device comes from phone_loop's AudioIO. Nothing is stored: the only state is whether
the button was pressed and the Operator's last typed line.
"""
from __future__ import annotations

import queue
import sys
import threading
import time
import warnings

from voice.events import safe, safe_note

RING_LEVEL = 0.006   # RMS above this is sound (the level audio.record_turn starts a turn at)
BLOCK_S = 0.1
# The page's hang-up button appears where the answer button was: a second click within this many seconds of the
# answer is a double click on 'answer', not a hang-up (5 Dec: such a click ended a call right after the first question)
HANGUP_GRACE = 3.0
# Apps whose use of this laptop's microphone means "a call was accepted on this laptop" (part of the name Windows
# lists them under). A call answered on the phone itself never uses the laptop's microphone.
CALL_APPS = ("whatsapp", "yourphone", "phonelink", "phoneexperiencehost")
MIC_KEY = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone"


def mic_users() -> set:
    """Names of the apps using the microphone right now, as Windows records them for its privacy settings
    (LastUsedTimeStop = 0 while in use). Empty on other systems. Reads names only, never audio."""
    try:
        import winreg
    except ImportError:
        return set()
    found = set()

    def scan(path):
        try:
            key = winreg.OpenKey(winreg.HKEY_CURRENT_USER, path)
        except OSError:
            return
        with key:
            i = 0
            while True:
                try:
                    name = winreg.EnumKey(key, i)
                except OSError:
                    break
                i += 1
                if name == "NonPackaged":
                    scan(path + "\\" + name)
                    continue
                try:
                    with winreg.OpenKey(key, name) as app:
                        if winreg.QueryValueEx(app, "LastUsedTimeStop")[0] == 0:
                            found.add(name.split("#")[-1])
                except OSError:
                    pass
    scan(MIC_KEY)
    return found


class Desk:
    """monitor: voice.monitor.Monitor. parse(line) -> (fixes, words not understood), phone_loop.parse_fixes."""

    def __init__(self, monitor, parse, log=print, mic_users=None, call_apps=CALL_APPS, poll=0.2, clock=time.monotonic):
        self.publish, self.parse, self.log = monitor.publish, parse, log
        self.answer, self.hang = threading.Event(), threading.Event()
        self.waiting = False
        self.clock = clock
        self.answered_at = None  # clock() when the call was answered (button or call app): the greeting counts from it
        if mic_users is not None:  # auto-answer: the agent takes a call accepted on this laptop
            threading.Thread(target=self.watch_calls, args=(mic_users, call_apps, poll), name="call-watch",
                             daemon=True).start()
        self.lines = queue.Queue()
        self.pick_up = None  # call app hook (phone_loop --answer-call): accepts the ringing call, True when it is on
        self.lock = threading.Lock()  # the page button and the call-state watcher may answer at the same moment
        self.picking = False  # a pick-up is running: one per ring
        self.pressed = False  # the answer button was pressed while a pick-up ran: answer when it ends, whatever it says
        self.call_on = False  # the call app's pick-up reported the call as on: a later 'idle' is the caller hanging up
        self.call_no = 0  # counts the waits, so the watcher never carries a timer from one call into the next
        monitor.actions.update(answer=lambda body: self.page_answer(),
                               hangup=lambda body: self.page_hangup(),
                               confirm=lambda body: self.lines.put(str(body.get("line", ""))[:200]))

    def page_answer(self):
        """The page's answer button: pick the call up in the call app first (--answer-call), so one press takes the
        call; the greeting counts from when the call is on. A call accepted by hand is answered as before."""
        if self.answer.is_set():
            return
        call_no = self.call_no
        if not self.pick_up:
            return self.answered("the answer button on the page", call_no)
        with self.lock:
            if self.answer.is_set():
                return
            busy = self.picking
            if busy:  # the watcher is picking up already: its pick-up answers, whatever its hook reports
                self.pressed = True
            else:
                self.picking = True
        if busy:
            self.log("answer button: the pick-up already running answers the call")
            return

        def pick_up():
            # also when nothing rang: the call was accepted by hand, or it is on a phone beside the laptop
            try:
                if self.run_pick_up():
                    self.call_on = True
                self.answered("the answer button on the page", call_no)
            finally:
                with self.lock:
                    self.picking = self.pressed = False
        threading.Thread(target=pick_up, name="pick-up", daemon=True).start()

    def begin_pick_up(self) -> bool:
        with self.lock:
            if self.picking or self.answer.is_set():
                return False
            self.picking = True
            return True

    def run_pick_up(self) -> bool:
        """The call-app hook; the caller clears self.picking once the answer is recorded (or the pick-up failed)."""
        try:
            return bool(self.pick_up())
        except Exception as e:
            self.log(f"pick-up failed ({e})")
            return False

    def watch_app(self, state, after, poll=0.3, rounds=None, clock=None):
        """The call app's own state (phone_loop --call-state: ringing, call, idle or unknown). While we wait, a call
        that has rung for `after` s is picked up and answered (after = 0: only the button answers); a call that comes
        up after our own pick-up gave up is answered too. During a call, the app showing no call for 1 s, after it
        showed the call (or our pick-up reported it on), means the caller hung up: the agent hangs up too. 'unknown'
        (the app could not be read) changes nothing."""
        clock = clock or self.clock
        rang = gone = None
        seen_call = False
        tried = None  # the wait in which this watcher ran a pick-up
        call_no = self.call_no
        while rounds is None or rounds > 0:
            rounds = None if rounds is None else rounds - 1
            try:
                now = state()
            except Exception:
                now = "unknown"
            t = clock()
            if call_no != self.call_no:  # a new wait began since the last look: nothing carries over
                call_no, rang, gone, seen_call = self.call_no, None, None, False
            if self.waiting and not self.answer.is_set():
                gone, seen_call = None, False
                if now == "call" and tried == call_no:  # the call came up after our pick-up stopped waiting for it
                    self.call_on = True
                    self.answered("the call came up after the pick-up", call_no)
                elif now == "ringing":
                    rang = t if rang is None else rang
                elif now != "unknown":
                    rang = None
                if rang is not None and after > 0 and t - rang >= after and not self.answer.is_set():
                    rang = None
                    self.publish({"type": "standby", "ringing": True})
                    if self.pick_up is None:
                        self.answered(f"picked up after {after:g} s of ringing", call_no)
                    elif self.begin_pick_up():
                        tried = call_no
                        try:
                            ok = self.run_pick_up()
                            if ok:
                                self.call_on = True
                            if ok or self.pressed:
                                self.answered(f"picked up after {after:g} s of ringing", call_no)
                        finally:
                            with self.lock:
                                self.picking = self.pressed = False
            elif not self.waiting and self.answer.is_set() and not self.hang.is_set():
                seen_call = seen_call or now == "call" or self.call_on
                # only 1 s of idle read without a break counts: a look that failed (unknown) starts the second again
                gone = (t if gone is None else gone) if now == "idle" and seen_call else None
                if gone is not None and t - gone >= 1.0:
                    gone = None
                    self.hangup("the caller hung up")
            else:
                rang = gone = None
                seen_call = False
            time.sleep(poll)

    def page_hangup(self):
        """The page's hang-up button; ignored within HANGUP_GRACE s of the answer (a double click on 'answer')."""
        if self.answered_at is not None and self.clock() - self.answered_at < HANGUP_GRACE:
            self.log(f"hang-up button ignored: pressed {self.clock() - self.answered_at:.1f} s after the answer "
                     "(a double click on 'answer')")
            return
        self.hangup("the hang-up button on the page")

    def hangup(self, how: str = "the Operator"):
        with self.lock:  # checked and set in one step, so a wait() starting meanwhile cannot get a stale 'q'
            stray = self.waiting and not self.answer.is_set()
            if not stray:
                self.hang.set()
                self.lines.put("q")
        if stray:
            # no call of the agent's yet: a hang-up now would end the next call the moment it is answered
            self.log(f"hang-up while waiting ({how}): the agent has no call to end")
            return
        self.log(f"hang-up: {how}")
        on_hangup = getattr(self, "on_hangup", None)  # ends the call in the call app at once (--end-call)
        if on_hangup:
            on_hangup()

    def answered(self, how: str, call_no=None):
        """call_no: the wait the answer was started in; an answer from an earlier wait (a pick-up that outlived its
        call) is dropped."""
        with self.lock:  # one answer and one greeting time per call, whoever answers first
            if self.answer.is_set() or (call_no is not None and call_no != self.call_no):
                return
            self.answered_at = self.clock()
            self.hang.clear()  # a hang-up from before this answer belongs to no call
            self.answer.set()
        self.log(f"t={self.answered_at:.2f}: call answered ({how})")

    def watch_calls(self, mic_users, call_apps, poll, rounds=None):
        """A call app starts to use the microphone while we wait: answer. It stops during a call: hang up.
        Edge-triggered, so a call the Operator hung up on is not answered again."""
        seen, on_call = set(), False
        pending = False  # a call accepted while the loop was busy outside standby: answered once standby begins
        while rounds is None or rounds > 0:
            rounds = None if rounds is None else rounds - 1
            try:
                now = set(mic_users())
            except OSError:
                now = seen
            if now != seen:
                seen = now
                self.log("microphone in use by: " + (", ".join(sorted(now)) or "nobody"))
            call = any(app in name.lower() for name in now for app in call_apps)
            if call and not on_call and not self.waiting and (not self.answer.is_set() or self.hang.is_set()):
                # a new call while the loop is busy outside standby (the agent's own running call is answered and
                # not hung up): taken once standby begins
                pending = True
            if call and self.waiting and not self.answer.is_set() and (not on_call or pending):
                pending = False
                self.answered("a call was accepted on this laptop")
            elif not call and on_call and self.answer.is_set() and not self.hang.is_set():
                self.hangup("the call app released the microphone")
            on_call = call
            pending = pending and call
            time.sleep(poll)

    def attach(self, io):
        """The io of the call: hang-up from the page ends it at the next turn; fields are confirmed on the page."""
        listen = io.listen

        def listen_or_hang():
            text = None if self.hang.is_set() else listen()
            return None if self.hang.is_set() else text
        io.listen, io.confirm = listen_or_hang, self.confirm
        io.hung_up = self.hang.is_set  # the language question checks it too (5 Dec: two presses were ignored there)
        return io

    # ---- waiting for a call -------------------------------------------------------------------------------------
    def wait(self, io):
        """Blocks until someone presses 'answer' on the page. Meanwhile the page shows standby, or ringing while
        there is sound on the call input."""
        with self.lock:  # one step, so an answer or hang-up from another thread lands before it or after it
            self.waiting = True  # from here a hang-up is a stray press in standby
            self.answer.clear()
            self.hang.clear()
            self.answered_at = None
            self.call_no += 1
            self.call_on = self.pressed = False
            while not self.lines.empty():
                self.lines.get_nowait()
        self.publish({"type": "standby", "ringing": False})
        stop = threading.Event()
        mic = getattr(io, "mic", None)
        if mic is not None:
            threading.Thread(target=self.watch, args=(mic, stop), name="ring-watch", daemon=True).start()
        try:
            while not self.answer.wait(0.2):  # short waits, so Ctrl+C works on Windows
                pass
        finally:
            self.waiting = False
            stop.set()

    def watch(self, mic, stop, rate=16000):
        """Publish ringing on/off from the level on the call input. Ends when stop is set."""
        blocks, recent, ringing = int(rate * BLOCK_S), [], False
        # a silent speaker delivers no loopback data, and soundcard warns about every gap: not news while we wait
        warnings.filterwarnings("ignore", message="data discontinuity")
        buffer = None if sys.platform == "darwin" else blocks  # as audio.buffer_frames
        try:
            with mic.recorder(samplerate=rate, channels=1, blocksize=buffer) as rec:
                while not stop.is_set():
                    block = rec.record(numframes=blocks)
                    recent = (recent + [float((block ** 2).mean()) ** 0.5 > RING_LEVEL])[-30:]
                    now = any(recent) if ringing else sum(recent[-10:]) >= 5  # on: 0.5 s of sound; off: 3 s quiet
                    if now != ringing and not stop.is_set():
                        ringing = now
                        self.publish({"type": "standby", "ringing": ringing})
        except Exception as e:  # no device, device busy: the button still works
            self.log(f"ring watch stopped ({e})")

    # ---- the pharmacist-confirms step, on the page --------------------------------------------------------------
    def confirm(self, state: dict, notes) -> dict | None:
        notes = [str(n)[:200] for n in notes]
        for n in notes:
            self.log(f"! {n}")
        error = None
        while True:
            self.publish({"type": "operator_needed", "notes": [safe_note(n) for n in notes], "error": error,
                          "fields": {k: safe(v) for k, v in state.items()}})
            line = None
            while line is None:
                try:
                    line = self.lines.get(timeout=0.2).strip()
                except queue.Empty:
                    pass
            if self.hang.is_set() or line.lower() == "q":
                return None
            fixes, bad = self.parse(line)
            if not bad:
                return fixes
            error = "Not understood: " + " ".join(bad)[:100]
