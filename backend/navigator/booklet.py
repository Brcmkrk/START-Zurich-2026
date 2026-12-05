"""Booklet reader: one photo of a vaccination booklet spread in, candidate dose entries out (POST /api/booklet/read).

A vision model only transcribes what is written on the page (heading, date as written, product text, sticker lot and
expiry, a row box). Everything that decides what an entry means is plain code here: which vaccine a heading or a
product name stands for (the engine's own product list), which calendar date a handwritten date is, and whether the
entry is unclear. Two reads of the same photo run in parallel; where they disagree on a date or a vaccine, the entry
is unclear and both readings are offered. An unclear entry is never sent to /api/decide as confirmed: the pharmacist
confirms it first (the pack README asks that an uncertain reading be stated as uncertain, never guessed).

Providers, chosen by environment. The default runs on this machine only: the case partner allows no cloud model.
  BOOKLET_PROVIDER=ollama (default): a local Ollama server's native chat API (BOOKLET_BASE_URL, default
      http://127.0.0.1:11434), BOOKLET_MODELS comma separated, one model per read (default LOCAL_MODELS),
      BOOKLET_NUM_CTX (default 16384). Standard library only.
  BOOKLET_PROVIDER=openai: an OpenAI-compatible chat endpoint with image input: BOOKLET_BASE_URL, BOOKLET_API_KEY,
      BOOKLET_MODELS. Standard library only.
  BOOKLET_PROVIDER=anthropic: the Anthropic Python SDK (pip install anthropic), for development comparisons only.
A provider or base URL that leaves this machine is refused unless BOOKLET_ALLOW_CLOUD=1 is set, so the live test
can never send a booklet image to a cloud model by accident.
"""
from __future__ import annotations

import base64
import json
import os
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date

from urllib.parse import urlparse

from .facts import DOSE_ALIASES, TODAY, resolve_dose_name

LOCAL_MODELS = "qwen3-vl:4b-instruct"
LOCAL_HOSTS = {"127.0.0.1", "localhost", "::1"}

PROMPT = """You are transcribing one photo of a Swiss vaccination booklet (a double page). Copy, never interpret.

Return one JSON object and nothing else:
{"person": {"birth_date_raw": str|null, "postcode_locality": str|null, "canton": str|null},
 "rows": [{"side": "left"|"right", "section_heading": str, "date_raw": str, "date_alt": str|null,
           "product_raw": str, "sticker": bool, "lot": str|null, "expiry_raw": str|null,
           "legible": "clear"|"uncertain"|"illegible", "note": str|null, "box": [x, y, w, h]}]}

Rules:
- One row per filled line of a vaccination table, on both pages, top to bottom, left page first. Skip empty lines.
- section_heading: the printed title of the table the row sits in, exactly as printed (first line only).
- date_raw: the date exactly as written, character for character ("3.4.15", "19/1.16", "1977"). Never expand a
  two-digit year, never reorder, never complete a missing part.
- date_alt: if any character of the date could be read another way (a slash that may be a 1, a 7 that may be a 1,
  a 3 that may be an 8), the other reading written the same way; else null.
- product_raw: the vaccine or product text of the row as written (for a sticker, its product name line only).
- lot and expiry_raw: only from a printed sticker ("Lot: ...", "EXP: ..."); the expiry is never a vaccination date.
- legible: "clear" only when every character of the date and the product is certain.
- note: anything a pharmacist should know about the row (crossed out, copied entry "recopié", written in another
  table than its vaccine, a stamp without a date); else null.
- box: the row's bounding box as fractions of the whole image width and height.
- person: only from a personal-details page, if shown: the birth date as written, postcode and place, and the
  two-letter canton code of that place. No names.
"""

_HEADINGS = [  # printed table titles (DE, FR, IT) -> what a dose in that table is, before the product is read
    (r"grippe|influenza", "influenza"),
    (r"covid|sars", "covid19"),
    (r"fsme|enc[ée]phalite à tiques|zecken|encefalite", "tbe"),
    (r"zoster|zona|g[üu]rtelrose", "herpes_zoster"),
    (r"pneumo", "pneumococcal"),
    (r"m[ée]ningo", "meningococcal_acwy"),
    (r"\brsv\b|respiratory syncytial|synzytial", "rsv"),
    (r"t[ée]tan|diphth|dipht", "dtp_booster"),
    (r"masern|rougeole|mumps|röteln|rubéole|hepatit|hépatit|hpv|papilloma|varizell|varicelle|polio", "other"),
]


def heading_vaccine(heading: str | None) -> str | None:
    h = (heading or "").lower()
    for rx, v in _HEADINGS:
        if re.search(rx, h):
            return v
    return None


# --- dates ------------------------------------------------------------------------------------------------------

def _year(y: str, birth: date | None) -> list[int]:
    """A written year as full years: two digits give every century reading that lies between birth and today."""
    if len(y) == 4:
        return [int(y)]
    if len(y) != 2:
        return []
    out = []
    for c in (1900, 2000):
        full = c + int(y)
        if full > TODAY.year:
            continue
        if birth is not None and full < birth.year:
            continue
        if birth is None and TODAY.year - full > 100:  # no birth date: a dose over a century ago is no reading
            continue
        out.append(full)
    return out or [2000 + int(y), 1900 + int(y)]  # no plausible century: both readings, so the entry is unclear


def _readings(raw: str) -> list[str]:
    """Normalised spellings of one written date: separators become dots. A slash between numbers in a dotted date can
    be a separator or the stroke of a 1 ('19/1.16' is 19.1.16 or 19.11.16), so both readings are kept."""
    s = re.sub(r"\s+", "", raw or "").replace(",", ".").replace("-", ".")
    if "/" in s and "." in s:
        return [s.replace("/", "."), s.replace("/", ".1")]
    return [s.replace("/", ".")]


def parse_date(raw: str, birth: date | None = None) -> tuple[list[str], str | None]:
    """Every calendar date a written date can be, as ISO strings, and why it is unclear (None when it is one exact
    day). A year alone gives 1 January of that year with the reason 'year only'."""
    found, why = [], None
    for s in _readings(raw):
        m = re.fullmatch(r"(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})\.?", s)
        if m:
            d, mo, ys = int(m.group(1)), int(m.group(2)), m.group(3)
            for y in _year(ys, birth):
                try:
                    found.append(date(y, mo, d).isoformat())
                except ValueError:
                    pass
            continue
        m = re.fullmatch(r"(\d{1,2})\.(\d{4}|\d{2})", s)  # month and year
        if m and 1 <= int(m.group(1)) <= 12:
            for y in _year(m.group(2), birth):
                found.append(date(y, int(m.group(1)), 1).isoformat())
            why = "only the month and year are written"
            continue
        m = re.fullmatch(r"(19|20)\d{2}", s)
        if m:
            found.append(f"{s}-01-01")
            why = "only the year is written"
    found = list(dict.fromkeys(found))
    if not found:
        return [], "the date cannot be read as a date"
    if len(found) > 1 and why is None:
        why = "the date can be read more than one way"
    return found, why


def _expiry(raw: str | None) -> date | None:
    m = re.search(r"(\d{1,2})[./](\d{2,4})", raw or "")
    if not m:
        return None
    y = int(m.group(2))
    y = y + 2000 if y < 100 else y
    mo = int(m.group(1))
    if not 1 <= mo <= 12:
        return None
    return date(y + (mo == 12), mo % 12 + 1, 1)  # a sticker's EXP month is usable to its last day


# --- transcription ----------------------------------------------------------------------------------------------

def _json_of(text: str) -> dict:
    a, b = text.find("{"), text.rfind("}")
    if a < 0 or b <= a:
        raise ValueError("the reader returned no JSON")
    return json.loads(text[a:b + 1])


def _anthropic_read(model: str, image: bytes, media_type: str) -> dict:
    import anthropic  # optional dependency: only the booklet reader needs it

    client = anthropic.Anthropic()
    r = client.messages.create(
        model=model, max_tokens=8000,
        messages=[{"role": "user", "content": [
            {"type": "image", "source": {"type": "base64", "media_type": media_type,
                                         "data": base64.b64encode(image).decode()}},
            {"type": "text", "text": PROMPT}]}])
    return _json_of("".join(getattr(b, "text", "") for b in r.content))


def _openai_read(model: str, image: bytes, media_type: str) -> dict:
    url = os.environ["BOOKLET_BASE_URL"].rstrip("/") + "/chat/completions"
    body = {"model": model, "temperature": 0, "max_tokens": 8000, "messages": [{"role": "user", "content": [
        {"type": "image_url", "image_url": {"url": f"data:{media_type};base64,{base64.b64encode(image).decode()}"}},
        {"type": "text", "text": PROMPT}]}]}
    req = urllib.request.Request(url, json.dumps(body).encode(), {
        "Content-Type": "application/json", "Authorization": "Bearer " + os.environ.get("BOOKLET_API_KEY", "none")})
    with urllib.request.urlopen(req, timeout=float(os.environ.get("BOOKLET_TIMEOUT", "120"))) as resp:
        return _json_of(json.loads(resp.read())["choices"][0]["message"]["content"])


def _ollama_read(model: str, image: bytes, media_type: str) -> dict:
    url = os.environ.get("BOOKLET_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
    url = url[:-3] if url.endswith("/v1") else url
    body = {"model": model, "stream": False, "format": "json",
            "options": {"temperature": 0, "num_ctx": int(os.environ.get("BOOKLET_NUM_CTX", "16384")), "num_predict": 8000},
            "messages": [{"role": "user", "content": PROMPT, "images": [base64.b64encode(image).decode()]}]}
    req = urllib.request.Request(url + "/api/chat", json.dumps(body).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=float(os.environ.get("BOOKLET_TIMEOUT", "300"))) as resp:
        return _json_of(json.loads(resp.read())["message"]["content"])


def provider_settings() -> tuple[str, list[str]]:
    """The provider and models in use; refuses anything that leaves this machine unless BOOKLET_ALLOW_CLOUD=1."""
    provider = os.environ.get("BOOKLET_PROVIDER", "ollama")
    if provider not in ("ollama", "openai", "anthropic"):
        raise ValueError(f"unknown BOOKLET_PROVIDER {provider!r}")
    host = urlparse(os.environ.get("BOOKLET_BASE_URL", "http://127.0.0.1:11434")).hostname
    remote = provider == "anthropic" or host not in LOCAL_HOSTS
    if remote and os.environ.get("BOOKLET_ALLOW_CLOUD") != "1":
        raise PermissionError("the booklet reader runs on this machine only (no cloud model); set BOOKLET_ALLOW_CLOUD=1 "
                              "for a development comparison")
    default = "claude-sonnet-5-5,claude-sonnet-5-5" if provider == "anthropic" else LOCAL_MODELS
    models = [m.strip() for m in os.environ.get("BOOKLET_MODELS", default).split(",") if m.strip()]
    return provider, models


def transcribe(image: bytes, media_type: str = "image/jpeg") -> list[dict]:
    """The independent reads of one photo, in parallel; a read that fails is dropped (all failing raises)."""
    provider, models = provider_settings()
    fn = {"ollama": _ollama_read, "openai": _openai_read, "anthropic": _anthropic_read}[provider]
    with ThreadPoolExecutor(len(models)) as ex:
        futs = [ex.submit(fn, m, image, media_type) for m in models]
    reads, errors = [], []
    for f in futs:
        try:
            reads.append(f.result())
        except Exception as e:  # noqa: BLE001 - one failed read leaves the other; both failing is reported
            errors.append(f"{type(e).__name__}: {e}")
    if not reads:
        raise RuntimeError("; ".join(errors))
    return reads


# --- from transcription to entries ------------------------------------------------------------------------------

def _vaccine(row: dict) -> tuple[str | None, str | None]:
    """(name for /api/decide, the vaccine it counts for): the product decides when the engine knows it, else the
    table it is written in."""
    product = (row.get("product_raw") or "").strip()
    comp = resolve_dose_name(product)
    hv = heading_vaccine(row.get("section_heading"))
    # 'BiTePer + Polio', 'bTPa-IPV' in the diphtheria-tetanus table: a misspelled combination keeps only its polio word,
    # yet the table and the 'TePer'/'TPa' fragment say it is a tetanus combination; a polio-only name stays 'other'
    if comp and DOSE_ALIASES.get(comp, comp) == "other" and hv == "dtp_booster" \
            and set(re.findall(r"[a-zà-ÿ]+", product.lower())) & {"polio", "ipv"} \
            and re.search(r"te\s*-?\s*per|tpa?(?![a-z])|(?<![a-z])d?t[ée]?p|dite|tetan", product.lower()):
        return hv, hv
    if comp:
        return product, DOSE_ALIASES.get(comp, comp)
    return (hv, hv) if hv else (None, None)


def _key(row: dict) -> tuple:
    return (row.get("side"), heading_vaccine(row.get("section_heading")))


def _match(rows_a: list[dict], rows_b: list[dict]) -> list[dict | None]:
    """For each row of read A, the row of read B in the same table at the same position (None when B has no row
    there)."""
    groups: dict[tuple, list[dict]] = {}
    for r in rows_b:
        groups.setdefault(_key(r), []).append(r)
    seen: dict[tuple, int] = {}
    out = []
    for r in rows_a:
        k = _key(r)
        i = seen.get(k, 0)
        seen[k] = i + 1
        g = groups.get(k, [])
        out.append(g[i] if i < len(g) else None)
    return out


def _birth(reads: list[dict]) -> date | None:
    for rd in reads:
        raw = ((rd.get("person") or {}).get("birth_date_raw") or "").strip()
        m = re.fullmatch(r"(\d{1,2})[./](\d{1,2})[./](\d{4})", raw)
        if m:
            try:
                return date(int(m.group(3)), int(m.group(2)), int(m.group(1)))
            except ValueError:
                return None
    return None


def entries_from(reads: list[dict], birth: date | None = None) -> dict:
    """The BookletRead answer from one or more reads of the same photo. The first read is the base; every other read
    can only add doubt, never remove it."""
    base = reads[0]
    rows = [r for r in base.get("rows") or [] if (r.get("date_raw") or r.get("product_raw"))]
    birth = birth or _birth(reads)
    others = [_match(rows, [r for r in rd.get("rows") or []]) for rd in reads[1:]]
    entries = []
    for i, row in enumerate(rows):
        why: list[str] = []
        raw = (row.get("date_raw") or "").strip()
        dates, dwhy = parse_date(raw, birth)
        if dwhy:
            why.append(dwhy)
        for alt in [row.get("date_alt")] + [o[i].get("date_raw") for o in others if o[i]]:
            if alt and alt.strip() != raw:
                more, _ = parse_date(alt, birth)
                new = [d for d in more if d not in dates]
                if new:
                    dates += new
                    why.append(f"another reading of the date is {alt.strip()}")
        name, vacc = _vaccine(row)
        for o in others:
            if o[i] is None:
                why.append("a second read did not find this entry")
            elif _vaccine(o[i])[1] != vacc:
                why.append(f"a second read gives the vaccine as {(o[i].get('product_raw') or '?').strip()}")
        if vacc is None:
            why.append("the vaccine is not recognised")
        if row.get("legible") in ("uncertain", "illegible"):
            why.append("the handwriting is not certain")
        exp = _expiry(row.get("expiry_raw"))
        first = dates[0] if dates else None
        if first and date.fromisoformat(first) > TODAY:
            why.append("the date lies after today")
        if first and birth and date.fromisoformat(first) < birth:
            why.append("the date lies before the birth date")
        if first and exp and date.fromisoformat(first) >= exp:
            why.append("the sticker's expiry is before this date")
        why = list(dict.fromkeys(why))
        hv = heading_vaccine(row.get("section_heading"))
        box = row.get("box") or [0, 0, 0, 0]
        entries.append({
            "id": f"e{i + 1}",
            "vaccine": name,
            "counts_for": vacc,
            "section_heading": (row.get("section_heading") or "").strip(),
            "date": first,
            "date_raw": raw,
            "product": (row.get("product_raw") or "").strip() or None,
            "lot": row.get("lot"),
            "expiry_raw": row.get("expiry_raw"),
            "confidence": 0.95 if not why else 0.5,
            "unclear": bool(why),
            "unclear_reason": "; ".join(why) if why else None,
            "alternatives": dates[1:],
            "note": row.get("note") or (f"written in the {hv} table" if hv and vacc and hv not in (vacc, "other")
                                         and vacc != "other" else None),
            "crop": dict(zip("xywh", [float(v) for v in (list(box) + [0, 0, 0, 0])[:4]])),
        })
    person = next((rd.get("person") for rd in reads if (rd.get("person") or {}).get("birth_date_raw")
                   or (rd.get("person") or {}).get("canton")), None)
    return {"entries": entries, "person": {"birth_date": birth.isoformat() if birth else None,
                                           "birth_date_raw": (person or {}).get("birth_date_raw"),
                                           "canton": (person or {}).get("canton")} if person else None,
            "reads": len(reads)}


def read(image: bytes, media_type: str = "image/jpeg", birth: date | None = None) -> dict:
    out = entries_from(transcribe(image, media_type), birth)
    out["booklet_id"] = "upload"
    return out


# --- request parsing --------------------------------------------------------------------------------------------

def parse_request(body: bytes, content_type: str | None) -> tuple[bytes, str, str | None, date | None]:
    """(image, media type, language, birth date) from a multipart form (fields image, language, birth_date) or a JSON
    body {"image_base64", "media_type", "language", "birth_date"}."""
    ct = content_type or ""
    fields: dict[str, tuple[bytes, str | None]] = {}
    if ct.startswith("multipart/form-data"):
        from email.parser import BytesParser
        from email.policy import HTTP

        msg = BytesParser(policy=HTTP).parsebytes(b"Content-Type: " + ct.encode() + b"\r\n\r\n" + body)
        for part in msg.iter_parts():
            name = part.get_param("name", header="content-disposition")
            if name:
                fields[name] = (part.get_payload(decode=True) or b"", part.get_content_type())
        image, mt = fields.get("image", (b"", None))
        lang = fields.get("language", (b"", None))[0].decode() or None
        bd = fields.get("birth_date", (b"", None))[0].decode() or None
    else:
        req = json.loads(body or b"{}")
        image = base64.b64decode(req.get("image_base64") or "")
        mt, lang, bd = req.get("media_type"), req.get("language"), req.get("birth_date")
    if not image:
        raise ValueError("Send the photo as the multipart field 'image'.")
    if not mt or mt == "application/octet-stream" or mt == "text/plain":
        mt = "image/png" if image[:4] == b"\x89PNG" else "image/webp" if image[8:12] == b"WEBP" else "image/jpeg"
    birth = date.fromisoformat(bd) if bd else None
    return image, mt, lang, birth
