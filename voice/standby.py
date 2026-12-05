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
import threading
import warnings

from voice.events import safe

RING_LEVEL = 0.006   # RMS above this is sound (the level audio.record_turn starts a turn at)
BLOCK_S = 0.1


class Desk:
    """monitor: voice.monitor.Monitor. parse(line) -> (fixes, words not understood), phone_loop.parse_fixes."""

    def __init__(self, monitor, parse, log=print):
        self.publish, self.parse, self.log = monitor.publish, parse, log
        self.answer, self.hang = threading.Event(), threading.Event()
        self.lines = queue.Queue()
        monitor.actions.update(answer=lambda body: self.answer.set(), hangup=lambda body: self.hangup(),
                               confirm=lambda body: self.lines.put(str(body.get("line", ""))[:200]))

    def hangup(self):
        self.hang.set()
        self.lines.put("q")

    def attach(self, io):
        """The io of the call: hang-up from the page ends it at the next turn; fields are confirmed on the page."""
        listen = io.listen

        def listen_or_hang():
            text = None if self.hang.is_set() else listen()
            return None if self.hang.is_set() else text
        io.listen, io.confirm = listen_or_hang, self.confirm
        return io

    # ---- waiting for a call -------------------------------------------------------------------------------------
    def wait(self, io):
        """Blocks until someone presses 'answer' on the page. Meanwhile the page shows standby, or ringing while
        there is sound on the call input."""
        self.answer.clear()
        self.hang.clear()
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
            stop.set()

    def watch(self, mic, stop, rate=16000):
        """Publish ringing on/off from the level on the call input. Ends when stop is set."""
        blocks, recent, ringing = int(rate * BLOCK_S), [], False
        # a silent speaker delivers no loopback data, and soundcard warns about every gap: not news while we wait
        warnings.filterwarnings("ignore", message="data discontinuity")
        try:
            with mic.recorder(samplerate=rate, channels=1, blocksize=blocks) as rec:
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
            self.publish({"type": "operator_needed", "notes": notes, "error": error,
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
