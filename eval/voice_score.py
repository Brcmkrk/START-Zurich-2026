#!/usr/bin/env python3
"""Voice mode eval (issue #14): the 8 phone personas of docs/VOICE.md, spoken in DE and FR (Swiss German as its own
group), through the local voice mode. Prints field accuracy, agreement with the typed verdicts and seconds to answer,
each with N and units. Every voice number in the pitch comes from this script (AGENTS.md section 7).

    python eval/voice_score.py --validate              # check eval/voice/utterances.json against the persona cases
    python eval/voice_score.py --transcripts-only      # utterance text -> /api/ask fields (no audio, no recognition)
    python eval/voice_score.py                         # clips in VOICE_CLIPS_DIR -> transcribe -> /api/ask fields
    python eval/voice_score.py --decide                # also compare voice-built and typed verdicts via /api/decide
    python eval/voice_score.py --clips D:/voice-clips --group de,fr --persona p03 --wifi-off
    python eval/voice_score.py --stt local --clips D:/tel-clips   # transcribe in-process with faster-whisper

Clips are named <clip>_<group>[_<speaker>].wav (p03_fr.wav, p05_de_s1.wav, p01_gsw_s2.wav) and live in a folder
outside the repository (VOICE_CLIPS_DIR or --clips). Recordings of team voices never go into the repository.

Exit code 0 when the run completed (wrong fields are results, not failures); 2 on harness errors: invalid utterances
or case files, clips folder missing or inside the repo, no clips, backend unreachable or without the endpoint,
cantonal table not loaded. Standard library only, Python 3.9+; --stt local also needs faster-whisper installed.
"""
from __future__ import annotations

import argparse
import copy
import io
import json
import os
import platform
import re
import socket
import sys
import time
import unicodedata
import urllib.error
import urllib.request
import uuid
import wave
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parent
REPO_DIR = EVAL_DIR.parent
if str(EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(EVAL_DIR))

from evallib.cases import load_cases  # noqa: E402
from evallib.contract import VACCINE_IDS, VERDICT_PATHS  # noqa: E402
from evallib.report import git_version  # noqa: E402
from evallib.runner import START_HINT, HarnessError, HttpTransport, run_one  # noqa: E402
from evallib.runner import _error_text as error_text  # noqa: E402
from evallib.scoring import diff_signatures, percentile, signature  # noqa: E402

HARNESS_ERROR = 2
UTTERANCES = EVAL_DIR / "voice" / "utterances.json"
GROUPS = ("de", "fr", "gsw")
API_LANGUAGES = ("de", "fr", "en", "it")
CLIPS_ENV = "VOICE_CLIPS_DIR"
CLIP_RE = re.compile(r"^(p\d{2})_(de|fr|gsw)(?:_([a-z0-9-]{1,32}))?\.wav$", re.IGNORECASE)
CLIP_ID_RE = re.compile(r"^p\d{2}$")
# Patient fields of the contract (contracts/openapi.yaml, task/contract); history is never a spoken field here.
PATIENT_FIELDS = (
    "birth_date", "age_years", "canton", "pregnant", "pregnancy_week", "due_date", "immunodeficiency", "conditions",
    "nursing_home_resident", "vaccination_record_available", "injury", "contact_with_risk_persons",
    "stays_in_tbe_area", "dt_basic_complete", "heart_failure_covid_criterion",
)
FIELD_ORDER = ("vaccines", "canton", "age_years", "birth_date", "pregnant", "immunodeficiency", "conditions",
               "vaccination_record_available", "nursing_home_resident")
TRANSCRIBE_HINT = (
    "The voice mode transcribes on the local backend: the frontend (frontend/src/App.tsx on main, #13) posts the "
    "multipart fields 'audio' (the recording) and 'language' (de|fr|en|it) to POST /api/voice/transcribe and reads "
    "{\"transcript\": \"...\"}. If no backend serves that yet (speech-to-text spike, issue #12), point --url and "
    "--transcribe-path at the service that does, or measure the text part alone with --transcripts-only."
)


class StepError(Exception):
    """One item failed (HTTP error, wrong answer shape): recorded as a failed item; the run goes on."""


# ---------- utterances and persona cases ----------

def load_utterances(path: Path) -> dict:
    try:
        return json.loads(Path(path).read_text(encoding="utf-8"))
    except OSError as e:
        raise HarnessError(f"Cannot read {path}: {e}") from None
    except ValueError as e:
        raise HarnessError(f"{path} is not valid JSON: {e}") from None


def load_persona_cases(cases_dir: Path) -> dict:
    res = load_cases(cases_dir)
    if res.errors:
        shown = "\n".join(res.errors[:20])
        raise HarnessError(f"{len(res.errors)} problems in the case files under {cases_dir} "
                           f"(see python eval/score.py --validate):\n{shown}")
    return {c.id: c for c in res.cases if c.group == "persona"}


def _canon(value) -> str:
    return json.dumps(value, sort_keys=True, ensure_ascii=False)


def _is_text(v) -> bool:
    return isinstance(v, str) and v.strip() != ""


def validate_utterances(data, persona_cases: dict) -> list:
    """Problems in the utterances file, including any drift from the typed persona cases."""
    if not isinstance(data, dict):
        return ["the utterances file must hold a JSON object"]
    problems = []
    groups = data.get("groups")
    if not isinstance(groups, dict) or set(groups) != set(GROUPS):
        problems.append(f"groups must be exactly {list(GROUPS)}")
        groups = {}
    for g, info in groups.items():
        if not isinstance(info, dict) or info.get("api_language") not in API_LANGUAGES:
            problems.append(f"groups.{g}.api_language must be one of {list(API_LANGUAGES)}")
    personas = data.get("personas")
    if not isinstance(personas, list) or not personas:
        return problems + ["personas must be a non-empty list"]
    seen = set()
    for i, p in enumerate(personas):
        where = f"personas[{i}]"
        if not isinstance(p, dict):
            problems.append(f"{where}: must be an object")
            continue
        clip = p.get("clip")
        if not isinstance(clip, str) or not CLIP_ID_RE.match(clip):
            problems.append(f"{where}: clip must look like p01")
        else:
            where = clip
            if clip in seen:
                problems.append(f"{where}: duplicate clip id")
            seen.add(clip)
        exp, ctx = p.get("expected_fields"), p.get("context", {})
        forb, fvals = p.get("forbidden_fields", []), p.get("forbidden_values", [])
        if not isinstance(exp, dict) or not exp:
            problems.append(f"{where}: expected_fields must be a non-empty object")
            exp = {}
        if not isinstance(ctx, dict):
            problems.append(f"{where}: context must be an object")
            ctx = {}
        if not isinstance(forb, list) or not all(_is_text(f) for f in forb):
            problems.append(f"{where}: forbidden_fields must be a list of field names")
            forb = []
        if not isinstance(fvals, list) or not all(_is_text(v) for v in fvals):
            problems.append(f"{where}: forbidden_values must be a list of strings")
        unknown = sorted(k for k in exp if k != "vaccines" and k not in PATIENT_FIELDS)
        if unknown:
            problems.append(f"{where}: expected_fields has unknown fields {unknown}")
        unknown = sorted(k for k in ctx if k not in PATIENT_FIELDS)
        if unknown:
            problems.append(f"{where}: context has unknown fields {unknown}")
        both = sorted(set(exp) & set(ctx))
        if both:
            problems.append(f"{where}: {both} are both spoken (expected_fields) and from the pharmacy (context)")
        vacs = exp.get("vaccines")
        if not isinstance(vacs, list) or not vacs or any(v not in VACCINE_IDS for v in vacs):
            problems.append(f"{where}: expected_fields.vaccines must be a non-empty list of contract vaccine ids")
        case = persona_cases.get(p.get("persona_case"))
        if case is None:
            problems.append(f"{where}: persona_case {p.get('persona_case')!r} is not a case in eval/cases/persona")
        else:
            req_patient = case.request.get("patient") or {}
            typed = {k: v for k, v in req_patient.items() if k != "history" and k not in forb}
            built = {**ctx, **{k: v for k, v in exp.items() if k != "vaccines"}}
            for k in sorted(set(typed) | set(built)):
                if _canon(typed.get(k)) != _canon(built.get(k)):
                    problems.append(f"{where}: field {k}: {case.id} request.patient has {_canon(typed.get(k))}, "
                                    f"expected_fields + context have {_canon(built.get(k))}")
            if isinstance(vacs, list) and sorted(map(str, vacs)) != sorted(map(str, case.request.get("vaccines") or [])):
                problems.append(f"{where}: expected_fields.vaccines {vacs} differ from {case.id} request.vaccines "
                                f"{case.request.get('vaccines')}")
            for f in forb:
                if f not in req_patient:
                    problems.append(f"{where}: forbidden field {f!r} is not in {case.id} request.patient")
        utt = p.get("utterances")
        if not isinstance(utt, dict) or set(utt) != set(GROUPS):
            problems.append(f"{where}: utterances must have exactly {list(GROUPS)}")
            continue
        for g in GROUPS:
            u = utt[g]
            if not isinstance(u, dict):
                problems.append(f"{where}: utterances.{g} must be an object")
            elif g == "gsw" and u.get("text") is None:
                if not _is_text(u.get("placeholder")):
                    problems.append(f"{where}: utterances.gsw without text needs a placeholder note")
            elif not _is_text(u.get("text")):
                problems.append(f"{where}: utterances.{g}.text must be a non-empty string")
    return problems


def select_personas(personas: list, wanted: list) -> list:
    if not wanted:
        return list(personas)
    out = [p for p in personas if p["clip"] in wanted or p["persona_case"] in wanted]
    unknown = set(wanted) - {p["clip"] for p in out} - {p["persona_case"] for p in out}
    if unknown:
        raise HarnessError(f"unknown personas {sorted(unknown)}; use p01..p{len(personas):02d} or a persona case id")
    return out


# ---------- items: one clip, or one utterance text ----------

@dataclass
class Item:
    key: str  # p05_de_s1, p03_fr
    persona: dict
    group: str  # de | fr | gsw
    api_language: str  # language sent to the backend (gsw -> de)
    source: str  # clip | text
    speaker: str | None = None
    clip: Path | None = None
    text: str | None = None


def text_items(data: dict, personas: list, groups: list) -> tuple:
    items, skipped = [], []
    for p in personas:
        for g in groups:
            key = f"{p['clip']}_{g}"
            text = p["utterances"][g].get("text")
            if not _is_text(text):
                skipped.append({"item": key, "group": g, "reason": "no text yet (placeholder)"})
                continue
            items.append(Item(key, p, g, data["groups"][g]["api_language"], "text", text=text))
    return items, skipped


def _inside(path: Path, root: Path) -> bool:
    try:
        path.relative_to(root.resolve())
        return True
    except ValueError:
        return False


def clips_dir_from(arg: Path | None) -> Path:
    raw = str(arg) if arg else os.environ.get(CLIPS_ENV, "")
    if not raw.strip():
        raise HarnessError(f"No clips folder: set {CLIPS_ENV} or pass --clips DIR (a folder outside the repository), "
                           "or measure the text part alone with --transcripts-only.")
    folder = Path(raw).expanduser().resolve()
    if not folder.is_dir():
        raise HarnessError(f"Clips folder not found: {folder}. Set {CLIPS_ENV} or --clips to the folder that holds "
                           "<clip>_<group>[_<speaker>].wav files.")
    if _inside(folder, REPO_DIR):
        raise HarnessError(f"The clips folder {folder} is inside the repository. Voice recordings are personal data and "
                           "this repository becomes public: keep the clips in a folder outside it.")
    return folder


def clip_items(folder: Path, data: dict, personas: list, groups: list) -> tuple:
    selected = {p["clip"]: p for p in personas}
    known = {p["clip"] for p in data["personas"]}
    items, ignored = [], []
    for path in sorted(folder.iterdir(), key=lambda q: q.name.lower()):
        if not path.is_file() or path.suffix.lower() != ".wav":
            continue
        m = CLIP_RE.match(path.name)
        if not m:
            ignored.append(f"{path.name}: name is not <clip>_<de|fr|gsw>[_<speaker>].wav")
            continue
        clip, group, speaker = m.group(1).lower(), m.group(2).lower(), (m.group(3) or "").lower() or None
        if clip not in known:
            ignored.append(f"{path.name}: no persona {clip} in the utterances file")
            continue
        if clip not in selected or group not in groups:
            continue
        key = f"{clip}_{group}" + (f"_{speaker}" if speaker else "")
        items.append(Item(key, selected[clip], group, data["groups"][group]["api_language"], "clip", speaker, path))
    return items, ignored


def audio_seconds(path: Path):
    try:
        with wave.open(str(path), "rb") as w:
            rate = w.getframerate()
            return round(w.getnframes() / float(rate), 3) if rate else None
    except (wave.Error, EOFError, OSError):
        return None


# ---------- the voice backend: one adapter ----------

def multipart(files: list, fields: list) -> tuple:
    """files: [(name, filename, content_type, bytes)], fields: [(name, text)] -> (body, content type header)."""
    boundary = "voiceeval" + uuid.uuid4().hex
    out = bytearray()
    for name, filename, ctype, data in files:
        out += (f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"; filename="{filename}"\r\n'
                f"Content-Type: {ctype}\r\n\r\n").encode("utf-8")
        out += data + b"\r\n"
    for name, value in fields:
        out += f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n'.encode("utf-8")
        out += value.encode("utf-8") + b"\r\n"
    out += f"--{boundary}--\r\n".encode("utf-8")
    return bytes(out), f"multipart/form-data; boundary={boundary}"


def _post(url: str, data: bytes, content_type: str, timeout: float) -> tuple:
    """(status, JSON payload or None). TimeoutError on timeout, HarnessError if the server cannot be reached."""
    req = urllib.request.Request(url, data=data, method="POST",
                                 headers={"Content-Type": content_type, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            status, raw = r.status, r.read()
    except urllib.error.HTTPError as e:
        status, raw = e.code, e.read()
    except (socket.timeout, TimeoutError):
        raise TimeoutError(f"no answer within {timeout:g} s") from None
    except urllib.error.URLError as e:
        if isinstance(e.reason, (socket.timeout, TimeoutError)):
            raise TimeoutError(f"no answer within {timeout:g} s") from None
        raise HarnessError(f"Cannot reach {url} ({e.reason}).") from None
    except ConnectionError as e:
        raise HarnessError(f"Cannot reach {url} ({e}).") from None
    try:
        payload = json.loads(raw.decode("utf-8") or "null")
    except ValueError:
        payload = None
    return status, payload


class VoiceAdapter:
    """The one place that knows the voice backend's request and response shapes.

    transcribe(): POST {url}{transcribe_path}, multipart 'audio' (the clip) + 'language', answer {"transcript": str};
    the shape the frontend uses (frontend/src/App.tsx on main, #13). extract(): POST {url}{ask_path} with
    {"question": transcript, "language": lang}, fields from answer["read"]["patient"] and ["read"]["vaccines"]
    (navigator/ask.py on task/2-engine). When the transcribe endpoint of #12 lands with another shape, change it here.
    """

    def __init__(self, url: str, transcribe_path: str = "/api/voice/transcribe", ask_path: str = "/api/ask",
                 timeout: float = 60.0):
        self.url = url.rstrip("/")
        self.transcribe_path = transcribe_path
        self.ask_path = ask_path
        self.timeout = timeout

    def describe(self) -> dict:
        return {"url": self.url, "transcribe": self.transcribe_path, "fields": self.ask_path}

    def transcribe(self, audio: bytes, filename: str, language: str) -> str:
        url = self.url + self.transcribe_path
        body, ctype = multipart([("audio", filename, "audio/wav", audio)], [("language", language)])
        try:
            status, payload = _post(url, body, ctype, self.timeout)
        except HarnessError as e:
            raise HarnessError(f"{e}\n{TRANSCRIBE_HINT}\n{START_HINT}") from None
        if status in (404, 405, 501, 503):
            raise HarnessError(f"POST {url} answered {error_text(status, payload)}.\n{TRANSCRIBE_HINT}")
        if status != 200:
            raise StepError(f"transcribe {error_text(status, payload)}")
        if not isinstance(payload, dict) or not isinstance(payload.get("transcript"), str):
            raise StepError('transcribe answered 200 without {"transcript": "..."}')
        return payload["transcript"]

    def extract(self, text: str, language: str) -> dict:
        url = self.url + self.ask_path
        body = json.dumps({"question": text, "language": language}).encode("utf-8")
        try:
            status, payload = _post(url, body, "application/json", self.timeout)
        except HarnessError as e:
            raise HarnessError(f"{e}\n{START_HINT}") from None
        if status in (404, 405, 501):
            raise HarnessError(f"POST {url} answered {error_text(status, payload)}: field extraction needs the "
                               f"engine's /api/ask (branch task/2-engine).\n{START_HINT}")
        if status == 503:
            raise HarnessError(f"POST {url} answered {error_text(status, payload)}. Is DATAPACK_DIR set for the "
                               f"engine process?\n{START_HINT}")
        if status != 200:
            raise StepError(f"fields {error_text(status, payload)}")
        read = payload.get("read") if isinstance(payload, dict) else None
        if not isinstance(read, dict):
            raise StepError('fields answered 200 without "read"')
        patient = read.get("patient") if isinstance(read.get("patient"), dict) else {}
        vaccines = read.get("vaccines") if isinstance(read.get("vaccines"), list) else []
        return {"patient": {k: v for k, v in patient.items() if v is not None}, "vaccines": vaccines}


def cpu_name() -> str:
    """The processor's brand string (Windows registry, Linux /proc/cpuinfo), else what platform reports."""
    try:
        if sys.platform == "win32":
            import winreg
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as k:
                return str(winreg.QueryValueEx(k, "ProcessorNameString")[0]).strip()
        for line in Path("/proc/cpuinfo").read_text(encoding="utf-8").splitlines():
            if line.lower().startswith("model name"):
                return line.split(":", 1)[1].strip()
    except (OSError, ImportError, IndexError):
        pass
    return platform.processor() or platform.machine() or "unknown"


class LocalWhisperAdapter(VoiceAdapter):
    """Transcribes in this process with faster-whisper, the local STT of docs/VOICE_LOCAL.md (small, int8, CPU), with
    the language fixed per clip; fields still come from POST {url}{ask_path}. faster-whisper is not a dependency of the
    eval: install it in a virtual environment outside the repository and run this script with that Python."""

    def __init__(self, url: str, ask_path: str = "/api/ask", timeout: float = 60.0, model: str = "small",
                 device: str = "cpu", compute_type: str = "int8", beam_size: int = 5, cpu_threads: int = 0):
        super().__init__(url, "(in-process)", ask_path, timeout)
        self.model_name, self.device, self.compute_type = model, device, compute_type
        self.beam_size, self.cpu_threads = beam_size, cpu_threads
        self.model = None
        self.load_seconds = None
        self.version = None

    def load(self) -> None:
        try:
            import faster_whisper
        except ImportError:
            raise HarnessError("--stt local needs faster-whisper: create a virtual environment outside the repository, "
                               "pip install faster-whisper, and run this script with that environment's Python "
                               "(docs/VOICE_LOCAL.md).") from None
        self.version = getattr(faster_whisper, "__version__", None)
        t0 = time.perf_counter()
        try:
            self.model = faster_whisper.WhisperModel(self.model_name, device=self.device,
                                                     compute_type=self.compute_type, cpu_threads=self.cpu_threads)
        except Exception as e:  # noqa: BLE001 - download, file or runtime problems all stop the run
            raise HarnessError(f"faster-whisper could not load model {self.model_name!r} ({type(e).__name__}: {e}). "
                               "Pre-download it, or set HF_HUB_OFFLINE=1 with the model in the local cache.") from None
        self.load_seconds = round(time.perf_counter() - t0, 3)

    def describe(self) -> dict:
        return {"url": self.url, "transcribe": f"in-process faster-whisper {self.model_name} ({self.device}, "
                f"{self.compute_type}, beam {self.beam_size})", "fields": self.ask_path}

    def stt_info(self) -> dict:
        return {"engine": "faster-whisper", "version": self.version, "model": self.model_name, "device": self.device,
                "compute_type": self.compute_type, "beam_size": self.beam_size, "cpu_threads": self.cpu_threads,
                "language": "fixed per clip (group's api_language)", "vad_filter": False,
                "load_seconds": self.load_seconds, "cpu": cpu_name(), "logical_cpus": os.cpu_count()}

    def transcribe(self, audio: bytes, filename: str, language: str) -> str:
        if self.model is None:
            self.load()
        try:
            segments, _info = self.model.transcribe(io.BytesIO(audio), language=language, beam_size=self.beam_size)
            return " ".join(s.text.strip() for s in segments).strip()
        except Exception as e:  # noqa: BLE001 - one bad clip is a failed item, not a failed run
            raise StepError(f"transcribe {type(e).__name__}: {e}") from None


# ---------- word error rate: transcript vs the line the speaker read ----------

def wer_words(text: str) -> list:
    """Lowercase words without punctuation: apostrophes, hyphens and the dots inside numbers split words, accents
    stay (they are spelling in French), digits stay digits. The same rule runs on the reference and the transcript."""
    t = unicodedata.normalize("NFKC", text).lower()
    return re.sub(r"[\W_]+", " ", t).split()


def word_errors(reference: list, hypothesis: list) -> dict:
    """Minimum substitutions, deletions and insertions turning the reference into the hypothesis (Levenshtein)."""
    n, m = len(reference), len(hypothesis)
    # cell = (total, sub, del, ins); ties prefer substitutions, then deletions
    prev = [(j, 0, 0, j) for j in range(m + 1)]
    for i in range(1, n + 1):
        cur = [(i, 0, i, 0)]
        for j in range(1, m + 1):
            if reference[i - 1] == hypothesis[j - 1]:
                cur.append(prev[j - 1])
                continue
            s, d, a = prev[j - 1], prev[j], cur[j - 1]
            options = ((s[0] + 1, s[1] + 1, s[2], s[3]), (d[0] + 1, d[1], d[2] + 1, d[3]),
                       (a[0] + 1, a[1], a[2], a[3] + 1))
            cur.append(min(options, key=lambda o: o[0]))  # first of the cheapest: substitution, deletion, insertion
        prev = cur
    total, sub, dele, ins = prev[m]
    return {"ref_words": n, "errors": total, "substitutions": sub, "deletions": dele, "insertions": ins}


# ---------- scoring ----------

def same_value(expected, got) -> bool:
    """Lists compare as sets (order of mention does not matter); booleans never equal numbers."""
    if isinstance(expected, list) and isinstance(got, list):
        return sorted({_canon(x) for x in expected}) == sorted({_canon(x) for x in got})
    if isinstance(expected, bool) or isinstance(got, bool):
        return isinstance(expected, bool) and isinstance(got, bool) and expected == got
    if isinstance(expected, (int, float)) and isinstance(got, (int, float)):
        return expected == got
    return type(expected) is type(got) and expected == got


def _field_order(name: str) -> tuple:
    return (FIELD_ORDER.index(name) if name in FIELD_ORDER else len(FIELD_ORDER), name)


def score_fields(expected: dict, read: dict | None, error: str | None = None) -> tuple:
    """One row per expected field, and the fields the extractor read although the caller did not say them."""
    rows = []
    for name in sorted(expected, key=_field_order):
        exp = expected[name]
        if read is None:
            rows.append({"field": name, "expected": exp, "got": f"ERROR {error or 'no answer'}", "heard": False,
                         "correct": False})
            continue
        if name == "vaccines":
            got = read.get("vaccines") or None
        else:
            got = (read.get("patient") or {}).get(name)
        heard = got is not None
        rows.append({"field": name, "expected": exp, "got": got, "heard": heard,
                     "correct": heard and same_value(exp, got)})
    unexpected = {}
    if read is not None:
        for k, v in (read.get("patient") or {}).items():
            if k in expected or v is None or (k == "history" and not v):
                continue
            unexpected[k] = v
    return rows, unexpected


def voice_request(item: Item, read: dict, today: str | None) -> dict:
    """The DecideRequest the voice mode would send: pharmacy context, then the fields heard (heard ones win)."""
    patient = {**copy.deepcopy(item.persona.get("context") or {}), **copy.deepcopy(read["patient"])}
    patient.setdefault("history", [])
    req = {"today": today, "language": item.api_language, "patient": patient}
    if read["vaccines"]:
        req["vaccines"] = list(read["vaccines"])
    return req


def typed_request(case, persona: dict, language: str) -> dict:
    """The typed persona request, without the fields the caller must not have used, in the clip's language."""
    req = copy.deepcopy(case.request)
    for f in persona.get("forbidden_fields") or []:
        (req.get("patient") or {}).pop(f, None)
    req["language"] = language
    return req


def verdict_signature(response: dict) -> dict:
    """Verdict values and rule ids per vaccine, plus coadministration (evallib signature() without citations,
    status, next_due and the question)."""
    sig = signature(response)

    def vr(v):
        return None if v is None else {"value": v.get("value"), "rule_id": v.get("rule_id")}

    return {"vaccines": {vid: {f: vr(entry.get(f)) for f in VERDICT_PATHS} for vid, entry in sig["vaccines"].items()},
            "coadministration": vr(sig["coadministration"])}


def _ok(outcome) -> bool:
    return outcome is not None and outcome.status == 200 and isinstance(outcome.payload, dict)


def compare_verdicts(typed, voice) -> dict:
    if not _ok(typed):
        return {"compared": False, "agree": None, "diff": [], "reason": f"typed request failed: {typed.error}"}
    if voice is None:
        return {"compared": True, "agree": False, "diff": ["no voice request (the voice step failed)"], "reason": None}
    if not _ok(voice):
        return {"compared": True, "agree": False, "diff": [f"voice request failed: {voice.error}"], "reason": None}
    diff = diff_signatures(verdict_signature(typed.payload), verdict_signature(voice.payload))
    return {"compared": True, "agree": not diff, "diff": diff, "reason": None}


def privacy_check(persona: dict, read: dict | None, request: dict | None):
    """Forbidden fields (and their values) must not reach the extracted fields or the request. None = not checked."""
    fields = persona.get("forbidden_fields") or []
    values = persona.get("forbidden_values") or []
    if not fields and not values:
        return None
    if read is None or request is None:
        return {"checked": False, "leaked": []}
    leaked = [f for f in fields if f in read["patient"] or f in request["patient"]]
    blob = _canon(request).lower()
    leaked += [f"forbidden value #{i + 1}" for i, v in enumerate(values) if v.lower() in blob]
    return {"checked": True, "leaked": leaked}


def _round(x):
    return None if x is None else round(x, 3)


def run_item(item: Item, adapter: VoiceAdapter, cases: dict, decider=None, typed_cache=None) -> dict:
    case = cases[item.persona["persona_case"]]
    rec = {"item": item.key, "clip_id": item.persona["clip"], "persona_case": case.id, "group": item.group,
           "api_language": item.api_language, "source": item.source, "speaker": item.speaker,
           "clip": item.clip.name if item.clip else None,
           "audio_seconds": audio_seconds(item.clip) if item.clip else None,
           "transcript": None, "wer": None, "error": None,
           "seconds": {"transcript": None, "fields": None, "decision": None}}
    read, fields_s = None, None
    t0 = time.perf_counter()
    try:
        if item.source == "clip":
            transcript = adapter.transcribe(item.clip.read_bytes(), item.clip.name, item.api_language)
            rec["seconds"]["transcript"] = _round(time.perf_counter() - t0)
        else:
            transcript = item.text
        rec["transcript"] = transcript
        reference = item.persona["utterances"][item.group].get("text")
        rec["wer"] = (word_errors(wer_words(reference), wer_words(transcript))
                      if item.source == "clip" and _is_text(reference) else None)
        read = adapter.extract(transcript, item.api_language)
        fields_s = time.perf_counter() - t0
        rec["seconds"]["fields"] = _round(fields_s)
    except TimeoutError as e:
        rec["error"] = f"timeout ({e})"
    except StepError as e:
        rec["error"] = str(e)
    except OSError as e:
        rec["error"] = f"cannot read the clip: {e}"
    rec["read"] = read
    rec["fields"], rec["unexpected_fields"] = score_fields(item.persona["expected_fields"], read, rec["error"])
    request = voice_request(item, read, case.request.get("today")) if read is not None else None
    rec["voice_request"] = request
    rec["privacy"] = privacy_check(item.persona, read, request)
    rec["verdicts"] = None
    if decider is not None:
        key = (case.id, item.api_language)
        if key not in typed_cache:
            typed_cache[key] = run_one(decider, typed_request(case, item.persona, item.api_language))
        voice = run_one(decider, request) if request is not None else None
        if _ok(voice) and voice.seconds is not None and fields_s is not None:
            rec["seconds"]["decision"] = _round(fields_s + voice.seconds)
        rec["verdicts"] = compare_verdicts(typed_cache[key], voice)
    return rec


def timing(values) -> dict:
    vals = [v for v in values if v is not None]
    return {"n": len(vals), "p50": _round(percentile(vals, 50)), "p95": _round(percentile(vals, 95)),
            "max": _round(max(vals)) if vals else None, "unit": "s"}


def _rate(num: int, den: int):
    return round(num / den, 4) if den else None


def group_metrics(records: list) -> dict:
    overall, by_field = {"checked": 0, "correct": 0}, {}
    for r in records:
        for row in r["fields"]:
            t = by_field.setdefault(row["field"], {"checked": 0, "correct": 0})
            for tally in (t, overall):
                tally["checked"] += 1
                tally["correct"] += int(row["correct"])
    for t in [overall, *by_field.values()]:
        t["rate"] = _rate(t["correct"], t["checked"])
    compared = [r for r in records if r.get("verdicts") and r["verdicts"]["compared"]]
    agree = sum(1 for r in compared if r["verdicts"]["agree"])
    privacy = [r["privacy"] for r in records if r.get("privacy") and r["privacy"]["checked"]]
    wers = [r["wer"] for r in records if r.get("wer")]
    wer = {k: sum(w[k] for w in wers) for k in ("ref_words", "errors", "substitutions", "deletions", "insertions")}
    wer.update(items=len(wers), rate=_rate(wer["errors"], wer["ref_words"]))
    return {
        "items": len(records),
        "wer": wer,
        "failed": sum(1 for r in records if r["error"]),
        "timeouts": sum(1 for r in records if (r["error"] or "").startswith("timeout")),
        "fields": {"overall": overall, "by_field": dict(sorted(by_field.items(), key=lambda kv: _field_order(kv[0])))},
        "verdict_agreement": {"compared": len(compared), "agree": agree, "rate": _rate(agree, len(compared)),
                              "not_compared": sum(1 for r in records if r.get("verdicts")
                                                  and not r["verdicts"]["compared"])},
        "seconds": {k: timing(r["seconds"][k] for r in records) for k in ("transcript", "fields", "decision")},
        "privacy": {"checked": len(privacy), "leaks": sum(1 for p in privacy if p["leaked"])},
    }


def aggregate(records: list) -> dict:
    """Metrics for all items and for each group (de, fr, gsw) separately, by speaker, and every wrong field."""
    groups = {"all": group_metrics(records)}
    for g in GROUPS:
        groups[g] = group_metrics([r for r in records if r["group"] == g])
    speakers = sorted({r["speaker"] or "-" for r in records})
    by_speaker = {s: group_metrics([r for r in records if (r["speaker"] or "-") == s])["fields"]["overall"]
                  for s in speakers}
    wrong = [{"item": r["item"], "group": r["group"], "speaker": r["speaker"], "field": row["field"],
              "expected": row["expected"], "got": row["got"], "heard": row["heard"], "error": r["error"]}
             for r in records for row in r["fields"] if not row["correct"]]
    return {"groups": groups, "by_speaker_fields": by_speaker, "wrong_fields": wrong}


# ---------- output ----------

def _frac(t: dict, num: str = "correct", den: str = "checked") -> str:
    n = t.get(den, 0)
    if not n:
        return "n/a (N=0)"
    return f"{t[num]}/{n} ({t[num] / n * 100:.1f}%)"


def _secs(t: dict) -> str:
    if not t["n"]:
        return "n/a (N=0)"
    return f"{t['p50']:.2f} / {t['p95']:.2f} / {t['max']:.2f} s (N={t['n']})"


def _wer(t: dict) -> str:
    w = t["wer"]
    if not w["ref_words"]:
        return "n/a (N=0)"
    return f"{w['rate'] * 100:.1f}% ({w['errors']} errors / {w['ref_words']} words, {w['items']} clips)"


def _val(v) -> str:
    return json.dumps(v, ensure_ascii=True)


def markdown_summary(m: dict, run_info: dict, records: list, skipped: list, ignored: list, max_list: int = 40) -> str:
    g = m["groups"]
    cols = ("all",) + GROUPS

    def row(label, fn):
        return "| " + label + " | " + " | ".join(fn(g[c]) for c in cols) + " |"

    b = run_info["backend"]
    if run_info["mode"] == "clips":
        mode = f"clips from {CLIPS_ENV} ({run_info['clips']} clips): audio -> transcribe -> fields"
        seconds_note = ("Seconds: wall clock from sending the finished clip (end of speech) to the transcript, to the "
                        "extracted fields, and to the engine's decision on the voice-built request. The pharmacist's "
                        "confirmation is not included.")
        stt = run_info.get("stt")
        if stt:
            mode += (f"; transcribed in-process by {stt['engine']} {stt['version'] or ''} model {stt['model']} "
                     f"({stt['device']}, {stt['compute_type']}, beam {stt['beam_size']}, language fixed per clip) "
                     f"on {stt['cpu']} ({stt['logical_cpus']} logical CPUs); model load {stt['load_seconds']} s, "
                     "not counted per clip")
            seconds_note += " Transcription runs in this process, so no HTTP time is in the seconds to transcript."
    else:
        mode = ("transcripts only: each utterance text goes straight to field extraction (no audio, no speech "
                "recognition)")
        seconds_note = ("Seconds: wall clock from sending the text to the fields and to the decision. Speech "
                        "recognition is not included, so these are not seconds from end of speech.")
    lines = [
        f"## Voice eval run {run_info['when']} ({run_info['version']})",
        "",
        f"Mode: {mode}",
        f"Backend: {b['url']} (transcribe {b['transcribe']}, fields {b['fields']}); "
        f"verdicts: {run_info['decide'] or 'not compared (pass --decide)'}",
        f"Network: {run_info['network']}",
        f"Items: {g['all']['items']} run, {g['all']['failed']} failed ({g['all']['timeouts']} timeouts), "
        f"{len(skipped)} skipped, {len(ignored)} clip files ignored. gsw = Swiss German, its own group, sent as de.",
        "",
        "| Metric | all | de | fr | gsw |",
        "|---|---|---|---|---|",
        row("Items run (failed)", lambda t: f"{t['items']} ({t['failed']})"),
    ]
    if run_info["mode"] == "clips":
        lines.append(row("Word error rate vs the line read", _wer))
    lines += [
        row("Fields correct, all fields", lambda t: _frac(t["fields"]["overall"])),
    ]
    for f in g["all"]["fields"]["by_field"]:
        lines.append(row(f"- {f}", lambda t, f=f: _frac(t["fields"]["by_field"].get(f, {}))))
    if run_info["decide"]:
        lines.append(row("Same verdicts as typed (values + rule ids)",
                         lambda t: _frac(t["verdict_agreement"], "agree", "compared")))
    else:
        lines.append(row("Same verdicts as typed", lambda t: "not run"))
    for k, label in (("transcript", "Seconds to transcript"), ("fields", "Seconds to fields"),
                     ("decision", "Seconds to decision")):
        lines.append(row(f"{label}, p50 / p95 / max", lambda t, k=k: _secs(t["seconds"][k])))
    lines.append(row("Runs where unasked personal data was used",
                     lambda t: f"{t['privacy']['leaks']} of {t['privacy']['checked']}" if t["privacy"]["checked"]
                     else "n/a (N=0)"))
    lines += ["", seconds_note]
    if m["by_speaker_fields"]:
        lines.append("Fields correct by speaker ('-' = none in the file name): " + ", ".join(
            f"{s} {_frac(t)}" for s, t in m["by_speaker_fields"].items()))

    failed = [r for r in records if r["error"]]
    wrong = [w for w in m["wrong_fields"] if not w["error"]]
    lines += ["", f"### Wrong fields ({len(wrong)}, plus every field of {len(failed)} failed items)"]
    for w in wrong[:max_list]:
        got = _val(w["got"]) if w["heard"] else "(not heard)"
        lines.append(f"- {w['item']}: {w['field']}: expected {_val(w['expected'])}, got {got}")
    if len(wrong) > max_list:
        lines.append(f"- ... and {len(wrong) - max_list} more in the results file")
    if not wrong:
        lines.append("- none")
    if failed:
        lines += ["", f"### Failed items ({len(failed)})"]
        lines += [f"- {r['item']}: {r['error']}" for r in failed]
    diffs = [r for r in records if r.get("verdicts") and r["verdicts"]["compared"] and not r["verdicts"]["agree"]]
    not_compared = [r for r in records if r.get("verdicts") and not r["verdicts"]["compared"]]
    if diffs or not_compared:
        lines += ["", f"### Verdicts that differ from the typed request ({len(diffs)})"]
        for r in diffs:
            shown = r["verdicts"]["diff"]
            more = f" (+{len(shown) - 6} more)" if len(shown) > 6 else ""
            lines.append(f"- {r['item']}: {', '.join(shown[:6])}{more}")
        for r in not_compared:
            lines.append(f"- {r['item']}: not compared, {r['verdicts']['reason']}")
    leaks = [r for r in records if r.get("privacy") and r["privacy"]["leaked"]]
    if leaks:
        lines += ["", f"### Unasked personal data used ({len(leaks)})"]
        lines += [f"- {r['item']}: {', '.join(r['privacy']['leaked'])}" for r in leaks]
    if skipped:
        lines += ["", "Skipped (no text yet): " + ", ".join(s["item"] for s in skipped)]
    if ignored:
        lines += ["", "Ignored clip files:"] + [f"- {x}" for x in ignored]
    return "\n".join(lines)


def write_voice_results(out_dir: Path, payload: dict, when: datetime, version: str) -> Path:
    """eval/results/voice-<UTC yyyymmdd-hhmmss>-<sha>.json (gitignored by eval/.gitignore: results/*.json)."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"voice-{when.astimezone(timezone.utc):%Y%m%d-%H%M%S}-{version}.json"
    path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return path


# ---------- command line ----------

def _csv(values) -> list:
    out = []
    for v in values or []:
        out += [x.strip() for x in v.split(",") if x.strip()]
    return out


def _print(text: str = "", err: bool = False) -> None:
    stream = sys.stderr if err else sys.stdout
    try:
        print(text, file=stream)
    except UnicodeEncodeError:
        print(text.encode("ascii", "replace").decode("ascii"), file=stream)


def _shown(path: Path) -> str:
    p = Path(path).resolve()
    return p.relative_to(REPO_DIR).as_posix() if _inside(p, REPO_DIR) else str(path)


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description="Voice mode eval (#14): persona clips or texts -> fields -> verdicts.")
    ap.add_argument("--validate", action="store_true",
                    help="only check the utterances file against the persona cases; no backend needed")
    ap.add_argument("--transcripts-only", action="store_true",
                    help="send each utterance text straight to field extraction (no audio, no speech recognition)")
    ap.add_argument("--clips", type=Path, help=f"folder with the clips, outside the repo (default: ${CLIPS_ENV})")
    ap.add_argument("--url", default="http://127.0.0.1:8000",
                    help="backend base URL for transcription and field extraction (default http://127.0.0.1:8000)")
    ap.add_argument("--transcribe-path", default="/api/voice/transcribe",
                    help="transcribe endpoint (default /api/voice/transcribe, as the frontend calls it)")
    ap.add_argument("--ask-path", default="/api/ask", help="text-to-fields endpoint (default /api/ask)")
    ap.add_argument("--stt", choices=("http", "local"), default="http",
                    help="http: POST each clip to --url + --transcribe-path (default); local: transcribe in this "
                         "process with faster-whisper (install it in a venv outside the repo)")
    ap.add_argument("--whisper-model", default="small", help="--stt local: model name or folder (default small)")
    ap.add_argument("--whisper-device", default="cpu", help="--stt local: cpu or cuda (default cpu)")
    ap.add_argument("--whisper-compute", default="int8", help="--stt local: compute type (default int8)")
    ap.add_argument("--whisper-beam", type=int, default=5, help="--stt local: beam size (default 5)")
    ap.add_argument("--whisper-threads", type=int, default=0,
                    help="--stt local: CPU threads, 0 = faster-whisper's default (default 0)")
    ap.add_argument("--decide", nargs="?", const="", default=None, metavar="URL",
                    help="also compare the verdicts of the voice-built request with the typed persona request via "
                         "POST URL/api/decide (URL defaults to --url)")
    ap.add_argument("--group", action="append", help="only these groups: de, fr, gsw (repeat or comma-separate)")
    ap.add_argument("--persona", action="append", help="only these personas: p01..p08 or persona case ids")
    ap.add_argument("--wifi-off", action="store_true",
                    help="record that Wi-Fi was off during the run (your statement; the script does not test it)")
    ap.add_argument("--utterances", type=Path, default=UTTERANCES, help="utterances file (default eval/voice/...)")
    ap.add_argument("--cases", type=Path, default=EVAL_DIR / "cases", help="case folder (default eval/cases)")
    ap.add_argument("--timeout", type=float, default=60.0, help="seconds per request before it counts as a timeout")
    ap.add_argument("--out", type=Path, default=EVAL_DIR / "results", help="folder for the results file")
    ap.add_argument("--no-write", action="store_true", help="do not write a results file")
    return ap.parse_args(argv)


def _validate_only(data, cases: dict, problems: list, path: Path) -> int:
    personas = data.get("personas") if isinstance(data, dict) else None
    personas = [p for p in personas or [] if isinstance(p, dict)]
    utts = [p.get("utterances") for p in personas if isinstance(p.get("utterances"), dict)]
    lines = sum(1 for u in utts for g in ("de", "fr") if isinstance(u.get(g), dict) and _is_text(u[g].get("text")))
    gsw = sum(1 for u in utts if isinstance(u.get("gsw"), dict) and _is_text(u["gsw"].get("text")))
    _print(f"{len(personas)} personas in {_shown(path)} ({lines} de/fr lines, {gsw} of {len(personas)} gsw lines "
           f"written; {len(cases)} persona cases); {len(problems)} problems")
    return HARNESS_ERROR if problems else 0


def run(args) -> int:
    data = load_utterances(args.utterances)
    cases = load_persona_cases(args.cases)
    problems = validate_utterances(data, cases)
    for p in problems:
        _print(f"invalid: {p}", err=True)
    if args.validate:
        return _validate_only(data, cases, problems, args.utterances)
    if problems:
        raise HarnessError(f"{len(problems)} problems in {_shown(args.utterances)}; fix them (see --validate) first.")

    groups = _csv(args.group) or list(GROUPS)
    bad = [g for g in groups if g not in GROUPS]
    if bad:
        raise HarnessError(f"unknown groups {bad}; use {', '.join(GROUPS)}")
    personas = select_personas(data["personas"], _csv(args.persona))

    skipped, ignored = [], []
    if args.transcripts_only:
        items, skipped = text_items(data, personas, groups)
        if not items:
            _print("Nothing to run: every selected utterance is a placeholder without text. Nothing measured.")
            return 0
    else:
        folder = clips_dir_from(args.clips)
        items, ignored = clip_items(folder, data, personas, groups)
        for x in ignored:
            _print(f"ignored: {x}", err=True)
        if not items:
            raise HarnessError(f"No clips to run in {folder}. Name them <clip>_<group>[_<speaker>].wav, for example "
                               f"p03_fr.wav or p05_de_s1.wav (groups {', '.join(groups)}; "
                               f"personas {', '.join(p['clip'] for p in personas)}).")

    if args.stt == "local" and not args.transcripts_only:
        adapter = LocalWhisperAdapter(args.url, args.ask_path, args.timeout, args.whisper_model, args.whisper_device,
                                      args.whisper_compute, args.whisper_beam, args.whisper_threads)
        adapter.load()
    else:
        adapter = VoiceAdapter(args.url, args.transcribe_path, args.ask_path, args.timeout)
    decider = None
    if args.decide is not None:
        decider = HttpTransport(args.decide or args.url, args.timeout)
        decider.meta()
    typed_cache: dict = {}
    records = []
    for item in items:
        rec = run_item(item, adapter, cases, decider, typed_cache)
        records.append(rec)
        ok = sum(1 for row in rec["fields"] if row["correct"])
        _print(f"{rec['item']}: {ok}/{len(rec['fields'])} fields" + (f", {rec['error']}" if rec["error"] else ""),
               err=True)
    metrics = aggregate(records)

    when = datetime.now(timezone.utc)
    version = git_version(EVAL_DIR)
    run_info = {
        "when": when.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "version": version,
        "mode": "transcripts-only" if args.transcripts_only else "clips",
        "backend": adapter.describe(),
        "stt": adapter.stt_info() if isinstance(adapter, LocalWhisperAdapter) else None,
        "decide": decider.describe() if decider else None,
        "clips": 0 if args.transcripts_only else len(items),
        "groups": groups,
        "personas": [p["clip"] for p in personas],
        "network": "Wi-Fi off (stated by the operator)" if args.wifi_off else "not stated (pass --wifi-off if it was off)",
        "rules_versions": sorted({o.payload.get("rules_version") for o in typed_cache.values()
                                  if _ok(o) and o.payload.get("rules_version")}),
        "python": sys.version.split()[0],
    }
    _print(markdown_summary(metrics, run_info, records, skipped, ignored))
    if not args.no_write:
        payload = {"run": run_info, "metrics": {"groups": metrics["groups"],
                                                "by_speaker_fields": metrics["by_speaker_fields"]},
                   "wrong_fields": metrics["wrong_fields"], "skipped": skipped, "ignored_clips": ignored,
                   "items": records}
        path = write_voice_results(args.out, payload, when, version)
        _print(f"\nResults: {_shown(path)}")
    return 0


def main(argv=None) -> int:
    args = parse_args(argv)
    try:
        return run(args)
    except HarnessError as e:
        _print(f"error: {e}", err=True)
        return HARNESS_ERROR


if __name__ == "__main__":
    sys.exit(main())
