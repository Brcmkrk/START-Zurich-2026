"""Voice routes. Runs without faster-whisper (the 503 and 400 paths); the transcription test runs only when
faster-whisper is importable and VOICE_MODEL_DIR points at a local model, so a test never downloads a model."""
import importlib.util
import io
import math
import os
import struct
import wave

import pytest

from navigator import server, voice

BOUNDARY = "testboundary7d"


def multipart(fields: dict[str, tuple[bytes, str | None]]) -> tuple[bytes, str]:
    parts = []
    for name, (data, filename) in fields.items():
        disp = f'form-data; name="{name}"' + (f'; filename="{filename}"' if filename else "")
        ctype = "audio/wav" if filename else "text/plain"
        parts.append(f"--{BOUNDARY}\r\nContent-Disposition: {disp}\r\nContent-Type: {ctype}\r\n\r\n".encode() + data + b"\r\n")
    return b"".join(parts) + f"--{BOUNDARY}--\r\n".encode(), f"multipart/form-data; boundary={BOUNDARY}"


def wav_fixture(seconds: float = 1.0, rate: int = 16000) -> bytes:
    """A short tone, made here so no audio file sits in the repo."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        frames = (int(3000 * math.sin(2 * math.pi * 440 * i / rate)) for i in range(int(seconds * rate)))
        w.writeframes(b"".join(struct.pack("<h", f) for f in frames))
    return buf.getvalue()


@pytest.fixture
def no_whisper(monkeypatch):
    """A machine without faster-whisper, whatever is installed here."""
    def missing():
        raise ImportError("No module named 'faster_whisper'")

    monkeypatch.setattr(voice, "_import_whisper", missing)
    monkeypatch.setattr(voice, "_model", None)


def test_status_false_without_faster_whisper(no_whisper):
    assert server.handle("GET", "/api/voice/status", None) == (200, {"available": False, "model": None})


def test_transcribe_503_without_faster_whisper(no_whisper):
    body, ct = multipart({"audio": (wav_fixture(0.2), "speech.wav"), "language": (b"de", None)})
    status, out = server.handle("POST", "/api/voice/transcribe", body, ct)
    assert status == 503
    assert out["error"]["code"] == "voice_unavailable"
    assert "faster-whisper" in out["error"]["message"]


def test_missing_model_folder_is_503(monkeypatch, tmp_path):
    monkeypatch.setattr(voice, "_import_whisper", lambda: object)
    monkeypatch.setattr(voice, "_model", None)
    monkeypatch.setenv("VOICE_MODEL_DIR", str(tmp_path))
    assert server.handle("GET", "/api/voice/status", None) == (200, {"available": False, "model": None})
    body, ct = multipart({"audio": (wav_fixture(0.2), "speech.wav"), "language": (b"fr", None)})
    status, out = server.handle("POST", "/api/voice/transcribe", body, ct)
    assert status == 503 and "model.bin" in out["error"]["message"]


@pytest.mark.parametrize("fields, content_type, field", [
    (None, "application/json", "audio"),                                       # not multipart
    ({"language": (b"de", None)}, None, "audio"),                              # no audio
    ({"audio": (b"", "speech.wav"), "language": (b"de", None)}, None, "audio"),  # empty audio
    ({"audio": (b"RIFF", "speech.wav"), "language": (b"it", None)}, None, "language"),  # unsupported language
    ({"audio": (b"RIFF", "speech.wav")}, None, "language"),                    # no language
])
def test_malformed_request_is_400(no_whisper, fields, content_type, field):
    if fields is None:
        body, ct = b'{"audio": "x"}', content_type
    else:
        body, ct = multipart(fields)
    status, out = server.handle("POST", "/api/voice/transcribe", body, ct)
    assert status == 400
    assert out["error"]["code"] == "invalid_input"
    assert out["error"]["field"] == field


def test_unknown_voice_route_is_404():
    assert server.handle("GET", "/api/voice/nothing", None)[0] == 404


needs_model = pytest.mark.skipif(
    importlib.util.find_spec("faster_whisper") is None
    or not os.path.isfile(os.path.join(os.environ.get("VOICE_MODEL_DIR", ""), "model.bin")),
    reason="faster-whisper or a local model (VOICE_MODEL_DIR) is not installed here",
)


@needs_model
def test_transcribes_generated_fixture(monkeypatch):
    monkeypatch.setattr(voice, "_model", None)
    status, out = server.handle("GET", "/api/voice/status", None)
    assert status == 200 and out["available"] is True
    body, ct = multipart({"audio": (wav_fixture(1.0), "speech.wav"), "language": (b"de", None)})
    status, out = server.handle("POST", "/api/voice/transcribe", body, ct)
    assert status == 200
    assert isinstance(out["text"], str)
    # A pure tone is not speech: voice activity detection drops it, so nothing is invented for the form.
    assert out["text"] == ""


@needs_model
def test_undecodable_audio_is_400(monkeypatch):
    monkeypatch.setattr(voice, "_model", None)
    body, ct = multipart({"audio": (b"this is not audio", "speech.webm"), "language": (b"fr", None)})
    status, out = server.handle("POST", "/api/voice/transcribe", body, ct)
    assert status == 400 and out["error"]["code"] == "invalid_audio"
