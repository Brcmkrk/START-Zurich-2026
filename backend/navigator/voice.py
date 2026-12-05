"""Local speech-to-text for the voice panel: faster-whisper on the CPU, int8, nothing leaves the machine.

faster-whisper is optional. Without it, or without the model, the routes answer 503 and the frontend keeps the
microphone hidden, so the typed path is the only one on screen.

    pip install faster-whisper "av<16"     # PyAV 16+ breaks faster-whisper 1.2.1: every transcribe raises TypeError
    VOICE_MODEL_DIR=C:\\voice\\faster-whisper-small VOICE_MODEL=small python -m navigator.server

VOICE_MODEL_DIR is the folder holding the CTranslate2 model (model.bin, config.json, tokenizer.json,
vocabulary.txt); when it is set the model is read from there only, never downloaded. Without it, VOICE_MODEL (default
"small") is looked up in the Hugging Face cache, and downloaded only if HF_HUB_OFFLINE is not set.

The decoding below is the configuration measured on 5 Dec 2026 (private-eval/voice): small, int8, beam 5, voice
activity detection on, language set explicitly, and a fixed prompt listing every canton and every vaccine the app
knows. VAD is not optional: without it this prompt made the model write "Ich bin 70 Jahre alt und schwanger." for
five seconds of pure noise. With VAD the same noise gives empty text.
"""
from __future__ import annotations

import io
import os
import threading

LANGUAGES = ("de", "fr", "en")
DEFAULT_MODEL = "small"
BEAM_SIZE = 5

_VOCAB = {
    "de": "Impfberatung in der Apotheke. Kantone: Zürich, Bern, Luzern, Uri, Schwyz, Obwalden, Nidwalden, Glarus, Zug, "
          "Freiburg, Solothurn, Basel-Stadt, Basel-Landschaft, Schaffhausen, Appenzell, St. Gallen, Graubünden, Aargau, "
          "Thurgau, Tessin, Waadt, Wallis, Neuenburg, Genf, Jura. Impfungen: Grippe, Covid, FSME, Gürtelrose, "
          "Keuchhusten, Tetanus, Diphtherie, Pneumokokken, Meningokokken, RSV, HPV, Hepatitis B, Masern.",
    "fr": "Conseil en vaccination à la pharmacie. Cantons : Genève, Vaud, Valais, Neuchâtel, Fribourg, Jura, Berne, "
          "Zurich, Lucerne, Tessin, Bâle, Argovie, Saint-Gall, Grisons, Soleure, Thurgovie, Schaffhouse, Zoug, Schwytz, "
          "Uri, Glaris, Appenzell, Obwald, Nidwald. Vaccins : grippe, Covid, FSME, zona, coqueluche, tétanos, diphtérie, "
          "pneumocoque, méningocoque, VRS, HPV, hépatite B, rougeole.",
}
_EXAMPLE = {"de": " Ich bin 70 Jahre alt und schwanger.", "fr": " J'ai 70 ans et je suis enceinte."}
# English was not measured, so it gets no prompt.
PROMPTS = {lang: _VOCAB[lang] + _EXAMPLE[lang] for lang in _VOCAB}


class VoiceUnavailable(Exception):
    """faster-whisper or the model is missing: the route answers 503."""


class VoiceInputError(ValueError):
    """A malformed request (400); `field` names the form field at fault."""

    def __init__(self, message: str, field: str):
        super().__init__(message)
        self.field = field


_lock = threading.Lock()
_model = None
_model_name: str | None = None


def model_name() -> str:
    return os.environ.get("VOICE_MODEL") or DEFAULT_MODEL


def _offline() -> bool:
    return os.environ.get("HF_HUB_OFFLINE", "").strip().lower() in ("1", "true", "yes", "on")


def _import_whisper():
    """Separate so tests can simulate a machine without faster-whisper."""
    from faster_whisper import WhisperModel  # optional dependency

    return WhisperModel


def _load():
    """The model, loaded once. Raises VoiceUnavailable with a message the operator can act on."""
    global _model, _model_name
    if _model is not None:
        return _model
    try:
        whisper_model = _import_whisper()
    except ImportError as e:
        raise VoiceUnavailable(f'faster-whisper is not installed ({e}): pip install faster-whisper "av<16"') from e
    name = model_name()
    folder = os.environ.get("VOICE_MODEL_DIR")
    if folder:
        if not os.path.isfile(os.path.join(folder, "model.bin")):
            raise VoiceUnavailable(f"No model.bin in VOICE_MODEL_DIR={folder}: copy the faster-whisper-{name} folder there.")
        source, local_only = folder, True
    else:
        source, local_only = name, _offline()
    threads = int(os.environ.get("VOICE_THREADS") or min(4, os.cpu_count() or 1))
    try:
        _model = whisper_model(source, device="cpu", compute_type="int8", cpu_threads=threads, num_workers=1,
                               local_files_only=local_only)
    except Exception as e:  # noqa: BLE001 - missing files, offline cache miss, corrupt download
        raise VoiceUnavailable(f"Speech model '{name}' could not be loaded from {source}: {e}") from e
    _model_name = name
    return _model


def status() -> dict:
    """{"available": bool, "model": str or None}. Loads the model, so "available" means a transcription can run."""
    with _lock:
        try:
            _load()
        except VoiceUnavailable:
            return {"available": False, "model": None}
        return {"available": True, "model": _model_name}


def parse_request(body: bytes, content_type: str | None) -> tuple[bytes, str]:
    """(audio, language) from a multipart form with fields audio and language. VoiceInputError when malformed."""
    ct = content_type or ""
    if not ct.startswith("multipart/form-data") or "boundary=" not in ct:
        raise VoiceInputError("Send multipart/form-data with the fields 'audio' and 'language'.", "audio")
    from email.parser import BytesParser
    from email.policy import HTTP

    msg = BytesParser(policy=HTTP).parsebytes(b"Content-Type: " + ct.encode() + b"\r\n\r\n" + body)
    fields: dict[str, bytes] = {}
    if msg.is_multipart():
        for part in msg.iter_parts():
            name = part.get_param("name", header="content-disposition")
            if name:
                fields[name] = part.get_payload(decode=True) or b""
    audio = fields.get("audio", b"")
    if not audio:
        raise VoiceInputError("Send the recording as the multipart field 'audio'.", "audio")
    language = fields.get("language", b"").decode(errors="replace").strip().lower()
    if language not in LANGUAGES:
        raise VoiceInputError("Field 'language' must be one of de, fr, en.", "language")
    return audio, language


def transcribe(audio: bytes, language: str) -> dict:
    """{"text": "..."} for one recording, decoded in memory (the recording is never written to disk).
    Raises VoiceUnavailable (503) or ValueError when the audio cannot be decoded (400)."""
    with _lock:
        model = _load()
        try:
            segments, _info = model.transcribe(io.BytesIO(audio), language=language, beam_size=BEAM_SIZE,
                                               vad_filter=True, initial_prompt=PROMPTS.get(language))
            text = " ".join(s.text.strip() for s in segments).strip()
        except Exception as e:  # noqa: BLE001 - PyAV raises its own error types for undecodable input
            if type(e).__name__ == "TypeError" and "metadata_errors" in str(e):
                raise VoiceUnavailable('PyAV is too new for faster-whisper: pip install "av<16"') from e
            raise ValueError(f"The recording could not be decoded: {type(e).__name__}: {e}") from e
    return {"text": text}
