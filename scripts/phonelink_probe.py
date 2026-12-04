"""Phone Link probe: record what the laptop speaker plays (the caller's voice) via WASAPI loopback.

Needs: pip install soundcard numpy (Windows WASAPI loopback). Usage: python scripts/phonelink_probe.py [seconds] [out.wav]
Prints the level every second, so you can see whether call audio reaches the PC.
"""
import sys
import wave

import numpy as np
import soundcard as sc

secs = int(sys.argv[1]) if len(sys.argv) > 1 else 15
out = sys.argv[2] if len(sys.argv) > 2 else "phonelink_probe.wav"
rate = 16000

speaker = sc.default_speaker()
loop = sc.get_microphone(speaker.name, include_loopback=True)
print(f"recording {secs}s from loopback of: {speaker.name}")
chunks = []
with loop.recorder(samplerate=rate, channels=1) as rec:
    for i in range(secs):
        data = rec.record(numframes=rate)
        chunks.append(data[:, 0])
        rms = float(np.sqrt(np.mean(data ** 2)))
        print(f"{i + 1:>3}s  level {rms:.4f}  {'#' * min(60, int(rms * 600))}")

audio = np.concatenate(chunks)
pcm = (np.clip(audio, -1, 1) * 32767).astype("<i2")
with wave.open(out, "wb") as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(rate)
    w.writeframes(pcm.tobytes())
print(f"saved {out}; peak {float(np.abs(audio).max()):.3f}")
