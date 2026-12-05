"""Booklet reader: one photo of a vaccination booklet spread in, candidate dose entries out (POST /api/booklet/read).

A vision model only transcribes what is written on the page (heading, date as written, product text, sticker lot and
expiry, a row box). Everything that decides what an entry means is plain code here: which vaccine a heading or a
product name stands for (the engine's own product list), which calendar date a handwritten date is, and whether the
entry is unclear. Two reads of the same photo run in parallel; where they disagree on a date or a vaccine, the entry
is unclear and both readings are offered. An unclear entry is never sent to /api/decide as confirmed: the pharmacist
confirms it first (the pack README asks that an uncertain reading be stated as uncertain, never guessed).

Providers, chosen by environment. Everything runs on this machine: the case partner allows no cloud model, and no
setting turns that off.
  BOOKLET_PROVIDER=ollama (default): a local Ollama server's native chat API (BOOKLET_BASE_URL, default
      http://127.0.0.1:11434), BOOKLET_MODELS comma separated, one model per read, run one after the other (default
      LOCAL_MODELS), BOOKLET_NUM_PREDICT (default: a page filled to PAGE_ROWS rows, twice that for a whole spread),
      BOOKLET_NUM_CTX (default BOOKLET_NUM_PREDICT plus 3072), BOOKLET_TIMEOUT (seconds for one model call, default
      300; the answer is streamed, and a call that runs past this or repeats itself is stopped). Each page of the spread is read on its own at 1024 px
      (BOOKLET_SPLIT=0 and BOOKLET_MAX_SIDE change that), then again at 1400 px, and every entry the two reads
      disagree on is unclear (BOOKLET_SECOND_READ=0 keeps the first read only, at about half the time).
      Splitting needs Pillow (pip install pillow); without Pillow the whole photo is read and every entry is marked
      unclear, because whole-spread reads gave confidently wrong entries on the pack photos. Otherwise standard
      library only.
  BOOKLET_PROVIDER=openai: a local OpenAI-compatible chat endpoint with image input (a llama.cpp or vLLM server on
      this machine): BOOKLET_BASE_URL, BOOKLET_API_KEY, BOOKLET_MODELS. Standard library only.
Refused, with no override: a base URL whose host does not resolve to a loopback address (checked again at every
request), a model name with "cloud" or "/" in it, and an Ollama model that Ollama itself serves from a remote host
(remote_host or remote_model in /api/show: Ollama forwards ':cloud' models to ollama.com even on 127.0.0.1).
Requests ignore HTTP(S)_PROXY and never follow a redirect.
"""
from __future__ import annotations

import base64
import difflib
import io
import json
import os
import re
import ipaddress
import socket
import time
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date

from urllib.parse import urlparse

from . import booklet_locate, i18n
from .facts import DOSE_ALIASES, PRODUCTS, TODAY, resolve_dose_name

# The reader's own note on an entry, in the request language (DE, FR, EN; i18n.text falls back to German). The
# unclear_reason stays English: the counter reads its clauses to pick the translated doubt it shows.
i18n.T.setdefault("booklet_note_other_table", (
    "Im Impfausweis in der Tabelle «{table}» eingetragen, nicht in der Tabelle dieses Impfstoffs.",
    "Inscrit dans le carnet dans le tableau « {table} », pas dans celui de ce vaccin.",
    "Written in the booklet's {table} table, not in the table for this vaccine."))

LOCAL_MODELS = "gemma4:e4b"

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
    (r"grippe|influenza(?!e)", "influenza"),  # not 'Haemophilus influenzae b' (Hib) in a childhood combination table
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


# Month words of stamped and typed dates ('12. MRZ. 2024', '02. JUNI 1996', '7.Mai76', '5 mars 2019', '22 APR 2021'):
# the full names and the usual abbreviations in German, French, Italian and English, compared after accents are
# dropped and case is folded. Only these exact words count: 'JUI' (juin or juillet) and 'MA' (Maerz or Mai) name
# two months and stay unread, as does any word that is no month ('28.SSW').
_MONTH_WORDS = {
    1: "jan januar janner jaenner janv janvier gen genn gennaio january",
    2: "feb febr februar fev fevr fevrier febbr febbraio february",
    3: "mar mrz marz maerz mars marzo march",
    4: "apr april avr avril aprile",
    5: "mai mag magg maggio may",
    6: "jun juni juin giu giugno june",
    7: "jul juli juil juillet lug luglio july",
    8: "aug august aout ago agosto",
    9: "sep sept september septembre set sett settembre",
    10: "okt oktober oct octobre ott ottobre october",
    11: "nov november novembre",
    12: "dez dezember dec decembre dic dicembre december",
}
MONTHS = {w: m for m, words in _MONTH_WORDS.items() for w in words.split()}
# a Roman numeral month, as on some stamps ('12. III. 2024')
MONTHS.update({r: m for m, r in enumerate("i ii iii iv v vi vii viii ix x xi xii".split(), 1)})
_WORD = r"([^\W\d_]+)"
# after spaces are removed: day, an ordinal ending ('1er mars', '1st'), the month word, the year ('12.MRZ.2024',
# '5mars2019', '7.Mai76'); an English month-first date ('Mar 12, 2024'); a month word and a four-digit year ('Mai 2019')
_DAY_MONTH_YEAR = re.compile(r"(\d{1,2})(?:er|re|st|nd|rd|th|°|º)?\.?" + _WORD + r"\.?(\d{4}|\d{2})\.?")
_MONTH_DAY_YEAR = re.compile(_WORD + r"\.?(\d{1,2})\.(\d{4}|\d{2})\.?")
_MONTH_YEAR = re.compile(_WORD + r"\.?(\d{4})\.?")


def month_number(word: str) -> int | None:
    """The month a written month word names (DE, FR, IT, EN; accents and case ignored), or None."""
    folded = "".join(c for c in unicodedata.normalize("NFKD", word.lower()) if not unicodedata.combining(c))
    return MONTHS.get(folded)


def _month_word_date(s: str) -> str | None:
    """A date written with a month word, in the dotted form the number patterns read ('12.MRZ.2024' -> '12.3.2024',
    'Mai2019' -> '5.2019'); None when there is no month word or the word is no month."""
    for rx, order in ((_DAY_MONTH_YEAR, "dmy"), (_MONTH_DAY_YEAR, "mdy"), (_MONTH_YEAR, "my")):
        m = rx.fullmatch(s)
        if not m:
            continue
        parts = dict(zip(order, m.groups()))
        month = month_number(parts["m"])
        if month is None:
            continue
        return f"{parts['d']}.{month}.{parts['y']}" if "d" in parts else f"{month}.{parts['y']}"
    return None


def _readings(raw: str) -> list[str]:
    """Normalised spellings of one written date: separators become dots and a month word its number. A slash between
    numbers in a dotted date can be a separator or the stroke of a 1 ('19/1.16' is 19.1.16 or 19.11.16), so both
    readings are kept."""
    s = re.sub(r"\s+", "", raw or "").replace(",", ".").replace("-", ".")
    worded = _month_word_date(s.replace("/", "."))
    if worded:
        return [worded]
    if "/" in s and "." in s:
        return [s.replace("/", "."), s.replace("/", ".1")]
    return [s.replace("/", ".")]


# The reasons the counter routes on by their exact words (frontend/src/features/counter/model.ts): a year-only entry
# with no other doubt is checked against the engine, a crossed-out one is listed apart and never sent.
YEAR_ONLY = "only the year is written"
CROSSED = "the row may be crossed out or entered by mistake"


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
            why = YEAR_ONLY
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


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):  # a redirect could point off this machine
        return None


# no proxy from the environment, no redirects: a request goes to the loopback host it names or nowhere
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())


def _loopback(url: str) -> None:
    """Refuses a URL whose host does not resolve only to loopback addresses (checked at every request)."""
    host = urlparse(url).hostname
    if not host:
        raise PermissionError("the booklet reader needs a base URL on this machine")
    try:
        addrs = {a[4][0] for a in socket.getaddrinfo(host, None)}
    except OSError as e:
        raise PermissionError(f"the booklet reader's host {host!r} does not resolve: {e}") from e
    if not addrs or not all(ipaddress.ip_address(a.split("%")[0]).is_loopback for a in addrs):
        raise PermissionError(f"the booklet reader runs on this machine only; {host!r} is not a loopback address")


def _open(req: urllib.request.Request, timeout: float):
    _loopback(req.full_url)
    return _OPENER.open(req, timeout=timeout)


def _openai_read(model: str, image: bytes, media_type: str) -> dict:
    url = os.environ["BOOKLET_BASE_URL"].rstrip("/") + "/chat/completions"
    body = {"model": model, "temperature": 0, "max_tokens": 8000, "messages": [{"role": "user", "content": [
        {"type": "image_url", "image_url": {"url": f"data:{media_type};base64,{base64.b64encode(image).decode()}"}},
        {"type": "text", "text": PROMPT}]}]}
    req = urllib.request.Request(url, json.dumps(body).encode(), {
        "Content-Type": "application/json", "Authorization": "Bearer " + os.environ.get("BOOKLET_API_KEY", "none")})
    with _open(req, float(os.environ.get("BOOKLET_TIMEOUT", "120"))) as resp:
        out = _json_of(json.loads(resp.read())["choices"][0]["message"]["content"])
    # the boxes a model draws are not used, as on the Ollama path: on real photos they came back as corners instead of
    # x, y, w, h and, read either way, drifted down the table by half a row per row (Bora, #82)
    for r in out.get("rows") or []:
        if isinstance(r, dict):
            r["box"] = None
            r.pop("cut", None)  # only the code that cut the photo says which half a row came from, never a model
    return out


# The local reader. Measured on the 12 pack photos with gemma4:e4b (5 Dec 2026): the time went to thinking tokens
# (about 1,000 per photo) and to verbose rows (about 165 tokens each, the table heading repeated in every row), not to
# the image. So thinking is off, each page is read on its own at 1024 px, rows are grouped under their table, and the
# output is constrained to a JSON schema; on the L40S that read gave 60 exact and 0 confidently wrong entries, the 4 it
# could not match all flagged unclear, with at most 461 output tokens per page. With most layers on the CPU (16 of 43
# on the GPU, or none) the same read wrote one date with a 3 for an 8 and marked it clear; the second read at 1400 px
# disagreed and made it unclear, so the second read is on by default.
LOCAL_PROMPT = """You are transcribing one photo of a Swiss vaccination booklet ({view}). Copy, never interpret.

Return one JSON object and nothing else:
{{"person": {{"birth_date_raw": str|null, "postcode_locality": str|null, "canton": str|null}},
 "tables": [{{{side}"heading": str, "rows": [{{"date": str, "date_alt": str|null, "product": str, "lot": str|null,
   "exp": str|null, "legible": "clear"|"uncertain"|"illegible", "note": str|null}}]}}]}}

Rules:
- One entry in "tables" per vaccination table with at least one filled line, {order}. heading: the printed title
  of the table exactly as printed (first line only).
- One row per filled line of that table, top to bottom. Skip empty lines.
- date: the date exactly as written, character for character ("3.4.15", "19/1.16", "1977"). Never expand a
  two-digit year, never reorder, never complete a missing part.
- date_alt: if any character of the date could be read another way (a slash that may be a 1, a 7 that may be a 1,
  a 3 that may be an 8), the other reading written the same way; else null.
- product: the vaccine or product text of the row as written (for a sticker, its product name line only).
- lot and exp: only from a printed sticker ("Lot: ...", "EXP: ..."); the expiry is never a vaccination date.
- legible: "clear" only when every character of the date and the product is certain.
- note: anything a pharmacist should know about the row (crossed out, copied entry "recopié", written in another
  table than its vaccine, a stamp without a date); else null.
- person: only from a personal-details page, if shown: the birth date as written, postcode and place, and the
  two-letter canton code of that place. No names.
Write the JSON on one line, without indentation or line breaks.
"""
_S, _N = {"type": "string"}, {"type": ["string", "null"]}
PAGE_ROWS = 30  # the schema's row bound for one table
ROW_TOKENS = 60  # measured: 461 output tokens for a 7-row page
PAGE_TOKENS = PAGE_ROWS * ROW_TOKENS + 400  # plus the person block and the table headings
UNSPLIT = "the photo was read without splitting its pages (Pillow is not installed)"


def _local_prompt(page: bool) -> str:
    if page:
        return LOCAL_PROMPT.format(view="one page of a double-page spread", side="", order="top to bottom")
    return LOCAL_PROMPT.format(view="a double page", side='"side": "left"|"right", ',
                               order="left page first, each page top to bottom")


def _local_schema(page: bool) -> dict:
    """LOCAL_PROMPT's object as a JSON schema: Ollama constrains decoding to it, so a read cannot run on past it."""
    row = {"type": "object", "required": ["date", "date_alt", "product", "lot", "exp", "legible", "note"],
           "properties": {"date": _S, "date_alt": _N, "product": _S, "lot": _N, "exp": _N,
                          "legible": {"enum": ["clear", "uncertain", "illegible"]}, "note": _N}}
    table = {"type": "object", "required": ([] if page else ["side"]) + ["heading", "rows"],
             "properties": {**({} if page else {"side": {"enum": ["left", "right"]}}),
                            "heading": _S, "rows": {"type": "array", "maxItems": PAGE_ROWS, "items": row}}}
    person = {"type": "object", "required": ["birth_date_raw", "postcode_locality", "canton"],
              "properties": {"birth_date_raw": _N, "postcode_locality": _N, "canton": _N}}
    return {"type": "object", "required": ["person", "tables"],
            "properties": {"person": person, "tables": {"type": "array", "maxItems": 12, "items": table}}}


# Where a landscape spread is cut into its two pages, as fractions of the photo's width (after EXIF rotation): each
# page runs 2% past the middle, so the gutter is in both. An entry read from one cut carries that cut as photo_half.
CUTS = {"left": (0.0, 0.52), "right": (0.48, 1.0)}


def _pages(image: bytes, max_side: int) -> list[tuple[bytes, str | None, bool]] | None:
    """The images to read as (bytes, side, one page): a landscape spread as its left and right page (each 2% past the
    middle, so the gutter is in both), a portrait photo as one page, long side at most max_side, JPEG quality 85.
    None when Pillow is missing."""
    try:
        from PIL import Image, ImageOps  # optional: the rest of the reader is standard library
    except ImportError:
        return None
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(image))).convert("RGB")
    w, h = im.size
    parts = [(None, 0.0, 1.0)]
    split = os.environ.get("BOOKLET_SPLIT", "1") == "1"
    if split and w > h:
        parts = [(k, a, b) for k, (a, b) in CUTS.items()]
    out = []
    for side, a, b in parts:
        p = im.crop((round(a * w), 0, round(b * w), h))
        if max_side and max(p.size) > max_side:
            p.thumbnail((max_side, max_side), Image.LANCZOS)
        buf = io.BytesIO()
        p.save(buf, "JPEG", quality=85)
        out.append((buf.getvalue(), side, side is not None or (split and w <= h)))
    return out


def _ollama_chat(model: str, image: bytes, page: bool) -> dict:
    url = _ollama_base()
    # num_predict: the cap holds a page filled to the schema's PAGE_ROWS rows, and a spread twice that (a cap of 1,024
    # held only about 15 rows). The schema ends the JSON on its own, so a short page costs nothing more; a read past
    # the cap is cut and fails loudly.
    cap = int(os.environ.get("BOOKLET_NUM_PREDICT") or (PAGE_TOKENS if page else 2 * PAGE_TOKENS))
    # the context keeps the 3,072 tokens for image and prompt that the measured setting (4,096 with a 1,024 cap) left
    ctx = int(os.environ.get("BOOKLET_NUM_CTX") or cap + 3072)
    opts = {"temperature": 0, "num_ctx": ctx, "num_predict": cap}
    for k in ("num_gpu", "num_thread"):  # optional: GPU layers and CPU threads, when Ollama's own choice is poor
        if os.environ.get("BOOKLET_" + k.upper()):
            opts[k] = int(os.environ["BOOKLET_" + k.upper()])
    body = {"model": model, "stream": True, "format": _local_schema(page), "think": False, "options": opts,
            "messages": [{"role": "user", "content": _local_prompt(page), "images": [base64.b64encode(image).decode()]}]}
    req = urllib.request.Request(url + "/api/chat", json.dumps(body).encode(), {"Content-Type": "application/json"})
    limit = float(os.environ.get("BOOKLET_TIMEOUT", "300"))
    content = _stream(req, limit)
    if content is None:
        raise ValueError(f"the reader's output was cut off at {cap} tokens")
    return _json_of(content)


def _repeating(text: str, rows: int = 12, reps: int = 4, shortest: int = 40, longest: int = 1200) -> bool:
    """The text ends in one stretch written over and over: a model caught in a loop (Bora, #82: qwen3-vl:4b looped
    past 2,800 tokens on one spread). A real page can repeat a row: several illegible doses of one product give
    identical rows, and the most filled lines in one printed table of the data-pack booklets (the organisers' new ones
    included) is 10. So the repeats must hold at least `rows` objects (a schema row is one object; 12 is more than a
    full table) and number at least `reps`: one row looping is stopped after 12 rows, a cycle of 5 rows after 4
    cycles. `longest` (characters) bounds the cycle: about 10 schema rows, caught well below the token cap."""
    for p in range(shortest, min(longest, len(text) // reps) + 1):
        tail = text[-p:]
        n = max(reps, -(-rows // max(1, tail.count("{"))))
        if n * p > len(text):
            continue
        if all(text[-(k + 1) * p:-k * p] == tail for k in range(1, n)):
            return True
    return False


def _stream(req: urllib.request.Request, limit: float) -> str | None:
    """The model's answer, read as Ollama streams it. Stops the call when it runs past `limit` seconds in all or
    starts repeating itself, so a stuck read fails in minutes instead of running to the token cap at a few tokens
    a second; returns None when the output was cut at the token cap. One JSON object per line; a server that answers
    in one piece (stream off) sends one object, which may span several lines, and is parsed whole."""
    start = time.monotonic()
    parts: list[str] = []
    checked = 0
    reason = None
    with _open(req, limit) as resp:
        lines = iter(resp)
        for line in lines:
            if not line.strip():
                continue
            try:
                r = json.loads(line)
            except ValueError:
                r = json.loads(line + b"".join(lines))  # one object over several lines, e.g. pretty-printed
                if r.get("error"):
                    raise RuntimeError(f"the reader failed: {r['error']}")
                parts.append((r.get("message") or {}).get("content") or "")
                reason = r.get("done_reason") or reason
                break
            if r.get("error"):
                raise RuntimeError(f"the reader failed: {r['error']}")
            parts.append((r.get("message") or {}).get("content") or "")
            reason = r.get("done_reason") or reason
            if r.get("done"):
                break
            if time.monotonic() - start > limit:
                raise TimeoutError(f"the reader took longer than {limit:.0f} s")
            text = "".join(parts)
            if len(text) - checked >= 64:
                checked = len(text)
                if _repeating(text):
                    raise ValueError("the reader repeated itself and was stopped")
    if reason == "length":
        return None
    return "".join(parts)


def _ollama_read(model: str, image: bytes, media_type: str, max_side: int | None = None) -> dict:
    """One read by one local model, in PROMPT's row format: each page in turn, sides set from the half that was sent.
    'cut' is the half of the photo a row was read from, set only when the code cut the photo (never the model's side)."""
    pages = _pages(image, max_side or int(os.environ.get("BOOKLET_MAX_SIDE", "1024")))
    views = pages if pages is not None else [(image, None, False)]
    person, rows = None, []
    for img, side, page in views:
        rd = _ollama_chat(model, img, page)
        p = rd.get("person") or {}
        if person is None and any(p.values()):
            person = p
        for t in rd.get("tables") or []:
            for r in t.get("rows") or []:
                rows.append({"side": side or t.get("side"), "cut": side, "section_heading": t.get("heading"),
                             "date_raw": r.get("date"), "date_alt": r.get("date_alt"), "product_raw": r.get("product"),
                             "sticker": bool(r.get("lot")), "lot": r.get("lot"), "expiry_raw": r.get("exp"),
                             "legible": r.get("legible"), "note": r.get("note"), "box": None})
    out = {"person": person or {}, "rows": rows}
    if pages is None:
        out["unsplit"] = True
    return out


def _ollama_base() -> str:
    url = os.environ.get("BOOKLET_BASE_URL", "http://127.0.0.1:11434").rstrip("/")
    return url[:-3] if url.endswith("/v1") else url


def provider_settings() -> tuple[str, list[str]]:
    """The provider and models in use; refuses anything that leaves this machine, with no override."""
    provider = os.environ.get("BOOKLET_PROVIDER", "ollama")
    if provider not in ("ollama", "openai"):
        raise PermissionError(f"BOOKLET_PROVIDER {provider!r} is not a local provider (ollama or openai on this machine)")
    _loopback(os.environ.get("BOOKLET_BASE_URL", "http://127.0.0.1:11434"))
    models = [m.strip() for m in os.environ.get("BOOKLET_MODELS", LOCAL_MODELS).split(",") if m.strip()]
    for m in models:
        if re.search(r"cloud", m, re.I) or "/" in m:
            raise PermissionError(f"model {m!r} names a cloud or remote model; the booklet reader uses local models only")
    return provider, models


_LOCAL_CHECKED: set[tuple[str, str]] = set()


def _check_ollama_local(models: list[str]) -> None:
    """Ollama serves some models from a remote host under a local name: /api/show says so (remote_host, remote_model)."""
    base = _ollama_base()
    for m in models:
        if (base, m) in _LOCAL_CHECKED:
            continue
        req = urllib.request.Request(base + "/api/show", json.dumps({"model": m}).encode(), {"Content-Type": "application/json"})
        with _open(req, 30) as resp:
            info = json.loads(resp.read())
        if info.get("remote_host") or info.get("remote_model"):
            raise PermissionError(f"Ollama serves {m!r} from a remote host; the booklet reader uses local models only")
        _LOCAL_CHECKED.add((base, m))


def transcribe(image: bytes, media_type: str = "image/jpeg") -> list[dict]:
    """The independent reads of one photo, in parallel; a read that fails is dropped (all failing raises)."""
    provider, models = provider_settings()
    if provider == "ollama":
        _check_ollama_local(models)
    fn = {"ollama": _ollama_read, "openai": _openai_read}[provider]
    jobs = [(fn, m, image, media_type) for m in models]
    if provider == "ollama" and os.environ.get("BOOKLET_SECOND_READ", "1") == "1":
        # the same model again on the pages at 1400 px: a different image gives a partly independent read, and every
        # entry the two reads disagree on becomes unclear
        jobs += [(fn, m, image, media_type, 1400) for m in models]
    # local reads run one after the other: a 4 GB card holds one model, so parallel reads would only swap models
    with ThreadPoolExecutor(1 if provider == "ollama" else len(models)) as ex:
        futs = [ex.submit(*j) for j in jobs]
    reads, errors = [], []
    for f in futs:
        try:
            reads.append(f.result())
        except Exception as e:  # noqa: BLE001 - one failed read leaves the other; both failing is reported
            errors.append(f"{type(e).__name__}: {e}")
    if not reads:
        raise RuntimeError("; ".join(errors))
    if errors:  # fewer reads than asked for: nothing the missing read would have doubted can be taken as checked
        reads[0]["failed_reads"] = errors
    return reads


# --- from transcription to entries ------------------------------------------------------------------------------

def _fold(word: str) -> str:
    """A product word with the handwriting confusion 'rn' read as 'm' undone ('Comimaty' is Comirnaty)."""
    return word.replace("rn", "m")


# The names a near spelling may stand for: the brand names of the product list (and the two brands the alias table
# holds itself), never a generic word, so 'Haemophilus influenzae', a Hib dose, does not become influenza.
_BRANDS = {_fold(k): k for k in PRODUCTS if len(k) >= 5 and (k not in DOSE_ALIASES or k in ("shingrix", "zostavax"))}
# How close a written word must be to a brand name (difflib ratio after _fold). Measured on the 814 cached local reads
# of the organisers' new booklets (B7 to B11, R1, R2; 24 read settings): at 0.82 and above, 112 of the 114 distinct
# unknown spellings in a general table name a vaccine the two gold transcriptions list in that booklet ('Shingix*'
# 0.93, 'Comimaty' 1.0, 'RSME-Immun' 0.90, 'Boostix' 0.93); the other two are 'Menvax', read as Mencevax where the
# booklet has Menveo. At 0.80 'Booster', 'Pneumo' and 'Menvaxo' come in, and below 0.78 the 'Tetra' of 'Typhoid
# Tetra' reads as Tetravac.
NEAR = 0.82


def near_product(product: str | None) -> tuple[str, str] | None:
    """(the known product, the vaccine it counts for) that a product the list does not know is a near spelling of
    ('Shingix*' -> shingrix, herpes_zoster); None when no word of five letters or more is that close, or the close
    names count for different vaccines. A near spelling is a guess: the entry that uses it is always unclear."""
    text = re.sub(r"[®™*()\[\]]", " ", (product or "").lower())
    words = re.findall(r"[a-zà-ÿ0-9]+(?:-[a-zà-ÿ0-9]+)*", text)
    words += [a + "-" + b for a, b in zip(words, words[1:])]  # 'Pevrenar 20' as 'pevrenar-20'
    hits: dict[str, float] = {}
    for w in words:
        if len(re.sub(r"[^a-zà-ÿ]", "", w)) < 5:
            continue
        for k in difflib.get_close_matches(_fold(w), _BRANDS, n=5, cutoff=NEAR):
            r = difflib.SequenceMatcher(None, _fold(w), k).ratio()
            hits[_BRANDS[k]] = max(r, hits.get(_BRANDS[k], 0.0))
    families = {DOSE_ALIASES.get(PRODUCTS[k], PRODUCTS[k]) for k in hits}
    if len(families) != 1:
        return None
    best = max(hits, key=lambda k: (hits[k], k))
    return best, families.pop()


def _near(row: dict) -> tuple[str, str] | None:
    """The near product a row's vaccine rests on: only when its product is unknown and its table names no assessed
    vaccine (a general table such as 'Andere Impfungen'); in a named table the table decides, as before."""
    product = (row.get("product_raw") or "").strip()
    if not product or resolve_dose_name(re.sub(r"[()\[\]]", " ", product)):
        return None
    if heading_vaccine(row.get("section_heading")) not in (None, "other"):
        return None
    return near_product(product)


def _vaccine(row: dict, near: bool = True) -> tuple[str | None, str | None]:
    """(name for /api/decide, the vaccine it counts for): the product decides when the engine knows it, then a near
    spelling of a known product in a general table (near=False leaves that out), else the table it is written in."""
    product = (row.get("product_raw") or "").strip()
    # the brand in brackets is part of the name: 'Pneumokokken (Pneumovax 23)' is PPV23, 'Zoster-Lebendimpfstoff
    # (Zostavax)' the live zoster vaccine (the product list drops bracketed text, so the brand would be lost)
    comp = resolve_dose_name(re.sub(r"[()\[\]]", " ", product))
    hv = heading_vaccine(row.get("section_heading"))
    # 'BiTePer + Polio', 'bTPa-IPV', 'Di-Te-Polio' in the diphtheria-tetanus table: a misspelled combination keeps only
    # its polio word, yet the table and the 'TePer'/'TPa'/'Di-Te' fragment say it is a tetanus combination; a
    # polio-only name stays 'other'
    if comp and DOSE_ALIASES.get(comp, comp) == "other" and hv == "dtp_booster" \
            and set(re.findall(r"[a-zà-ÿ]+", product.lower())) & {"polio", "ipv"} \
            and re.search(r"te\s*-?\s*per|tpa?(?![a-z])|(?<![a-z])d?t[ée]?p|dite|di\s*-\s*te(?![a-z])|tetan", product.lower()):
        return hv, hv
    if comp:
        return product, DOSE_ALIASES.get(comp, comp)
    guess = _near(row) if near else None
    if guess:
        return product, guess[1]
    return (hv, hv) if hv else (None, None)


_LOT = re.compile(r"(?:lot|ch\.?-?\s?b\.?|charge|batch)\s*(?:no\.?|nr\.?)?\s*[:.#]?\s*(.+)", re.I)
_EXP = re.compile(r"(?:exp(?:iry)?|verw(?:endbar)?\.?\s*bis|use\s+by)\s*[:.]?\s*(.+)", re.I)
_STICKER_FIELD = re.compile(r"[\r\n]+|\s(?=(?:lot|exp)\b\s*[:.])", re.I)


def _sticker(row: dict) -> dict:
    """A sticker copied whole into the product (name line, antigen line, 'Lot: ...', 'EXP: ...'), as qwen3-vl did
    in 7 of 7 rows of a real spread (Bora, #82): the name is the first line the product list knows, else the first
    line; lot and expiry come from their own lines when the reader left them empty. The full text stays as
    product_text."""
    text = row.get("product_raw") or ""
    parts = [x.strip() for x in _STICKER_FIELD.split(text) if x and x.strip()]
    if len(parts) <= 1:
        return row
    names, lot, exp = [], None, None
    for x in parts:
        if (m := _LOT.fullmatch(x)) and lot is None:
            lot = m.group(1).strip()
        elif (m := _EXP.fullmatch(x)) and exp is None:
            exp = m.group(1).strip()
        else:
            names.append(x)
    known = [x for x in names if resolve_dose_name(re.sub(r"[()\[\]]", " ", x))]
    out = {**row, "product_raw": (known or names or [""])[0], "product_text": text}
    if lot and not row.get("lot"):
        out["lot"], out["sticker"] = lot, True
    if exp and not row.get("expiry_raw"):
        out["expiry_raw"] = exp
    return out


_DITTO = re.compile(r"[\"'″〃„“”]+|dito|ditto|detto|idem|id\.?|dto\.?|do\.?|ebenso", re.I)


def _ditto(rows: list[dict]) -> list[dict]:
    """A ditto mark ('dito', '〃') as the product means the product of the row above in the same table."""
    out, last = [], {}
    for r in rows:
        k = (r.get("side"), r.get("section_heading"))
        if _DITTO.fullmatch((r.get("product_raw") or "").strip()) and k in last:
            r = {**r, "product_raw": last[k], "ditto": True}
        if (r.get("product_raw") or "").strip():
            last[k] = r["product_raw"]
        out.append(r)
    return out


def _edits(a: str, b: str) -> int:
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i]
        for j, y in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y)))
        prev = cur
    return prev[-1]


def _product_doubt(row: dict, vacc: str | None) -> str | None:
    """Why the vaccine of a row rests on its table alone: the product text names more than one vaccine, or names
    nothing the reader knows ('IXCHIQ' stuck in the FSME table, 'Zeckenimpfung' in the influenza table). A misspelling
    one letter from a known product of the table's own vaccine keeps the table: every unknown product gemma4:e4b wrote
    in a named table of the held-out photos (44 rows, 'Infantix hexa', 'Infantrix hexa') is one letter from 'infanrix'."""
    product = (row.get("product_raw") or "").strip()
    if not product or resolve_dose_name(re.sub(r"[()\[\]]", " ", product)) or vacc is None:
        return None  # no product text (the table decides, as before), a known product, or already unclear
    words = re.findall(r"[a-zà-ÿ0-9]+", product.lower())
    fams = {DOSE_ALIASES[PRODUCTS[w]] for w in words if w in PRODUCTS} - {"other"}
    if len(fams) > 1:
        return f"the row names more than one vaccine ({product}): each needs its own entry"
    if heading_vaccine(product) == vacc:
        return None  # 'Grippeimpfung' in the influenza table
    if any(len(w) >= 5 and _edits(w, p) <= 1 for w in words for p, c in PRODUCTS.items()
           if DOSE_ALIASES.get(c, c) == vacc and len(p) >= 5):
        return None
    return f"the product '{product}' is not one the reader knows; only the table says it is {vacc}"


def _key(row: dict) -> tuple:
    return (row.get("side"), heading_vaccine(row.get("section_heading")))


def _ratio_apart(x: str, y: str) -> float:
    return _edits(x, y) / max(len(x), len(y), 1)


def _date_apart(a: dict, b: dict, birth: date | None) -> float:
    """0 when two rows' dates can be the same day, else the share of characters that differ (0 to 1)."""
    ra, rb = ((r.get("date_raw") or "").strip() for r in (a, b))
    if set(parse_date(ra, birth)[0]) & set(parse_date(rb, birth)[0]):
        return 0.0
    return _ratio_apart(re.sub(r"\s+", "", ra.lower()), re.sub(r"\s+", "", rb.lower()))


def _product_apart(a: dict, b: dict) -> float:
    """0 when two rows name the same known product, else the share of characters that differ (0 to 1)."""
    ca, cb = (resolve_dose_name(re.sub(r"[()\[\]]", " ", r.get("product_raw") or "")) for r in (a, b))
    if ca is not None and ca == cb:
        return 0.0
    return _ratio_apart(*(re.sub(r"[^a-z0-9]", "", (r.get("product_raw") or "").lower()) for r in (a, b)))


# What leaving a row of one read without a partner costs in the alignment below: a pair is kept only when its date
# and product distance together stay under twice this. Swept from 0.1 to 2.0 on the same 814 cached reads: a larger
# gap pairs more rows, finds more gold doses and makes more of them sure, and from 0.40 on it also makes more entries
# sure but wrong. 0.35 is the largest gap that stays below position matching on that count: 80 sure-but-wrong
# entries against 82, 1884 gold doses found against 1548, and 5 entries offering another line's gold date as a
# reading against 96.
GAP = 0.35


def _same_product(a: dict, b: dict) -> bool:
    """Two rows name the same product: the same known product, or spellings as close as a near spelling (NEAR)."""
    if _product_apart(a, b) == 0.0:
        return True
    x, y = (_fold(re.sub(r"[^a-z0-9]", "", (r.get("product_raw") or "").lower())) for r in (a, b))
    return bool(x and y) and difflib.SequenceMatcher(None, x, y).ratio() >= NEAR


def _align(rows_a: list[dict], rows_b: list[dict], birth: date | None) -> tuple[list[dict | None], list[bool]]:
    """Each row of A paired with at most one row of B, in page order, so that the summed date and product distance
    plus GAP for every row left alone is least (edit-distance alignment): the partner of each row of A (None for no
    partner), and whether a row of either read was left alone above it."""
    n, m = len(rows_a), len(rows_b)
    cost = [[_date_apart(a, b, birth) + _product_apart(a, b) for b in rows_b] for a in rows_a]
    best = [[0.0] * (m + 1) for _ in range(n + 1)]
    for i in range(n + 1):
        for j in range(m + 1):
            if i or j:
                best[i][j] = min(([best[i - 1][j - 1] + cost[i - 1][j - 1]] if i and j else [])
                                 + ([best[i - 1][j] + GAP] if i else []) + ([best[i][j - 1] + GAP] if j else []))
    out: list[dict | None] = [None] * n
    path: list[int | None] = []  # in reverse page order: the row of A, or None for a row of B left alone
    i, j = n, m
    while i or j:
        if i and j and best[i][j] == best[i - 1][j - 1] + cost[i - 1][j - 1]:
            out[i - 1] = rows_b[j - 1]
            path.append(i - 1)
            i, j = i - 1, j - 1
        elif i and best[i][j] == best[i - 1][j] + GAP:
            path.append(i - 1)
            i -= 1
        else:
            path.append(None)
            j -= 1
    below = [False] * n
    gap = False
    for a in reversed(path):
        if a is None or out[a] is None:
            if a is not None:
                below[a] = gap
            gap = True
        else:
            below[a] = gap
    return out, below


def _match(rows_a: list[dict], rows_b: list[dict], birth: date | None = None) -> tuple[list[dict | None], list[bool]]:
    """For each row of read A, the row of read B that is the same line of the same table, aligned by date and product
    within the table (None when B has no such row), and whether one of the two reads has a line the other lacks
    above it in that table. Aligning by position paired a row with its neighbour as soon as one read skipped a line,
    and offered the neighbour's date as another reading."""
    groups_a: dict[tuple, list[int]] = {}
    groups_b: dict[tuple, list[dict]] = {}
    for i, r in enumerate(rows_a):
        groups_a.setdefault(_key(r), []).append(i)
    for r in rows_b:
        groups_b.setdefault(_key(r), []).append(r)
    out: list[dict | None] = [None] * len(rows_a)
    shifted = [False] * len(rows_a)
    for k, idx in groups_a.items():
        partners, below = _align([rows_a[i] for i in idx], groups_b.get(k, []), birth)
        for i, partner, b in zip(idx, partners, below):
            out[i], shifted[i] = partner, b
    return out, shifted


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


def _crop(box) -> dict:
    """The row box as fractions of the uploaded image; anything else (missing, not four numbers, outside 0..1, empty)
    is the no-box value {x, y, w, h} = 0."""
    if not (isinstance(box, (list, tuple)) and len(box) == 4
            and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in box)):
        return dict.fromkeys("xywh", 0.0)
    try:
        x, y, w, h = (float(v) for v in box)
    except OverflowError:  # an integer too large for a float is no box either
        return dict.fromkeys("xywh", 0.0)
    if not (0 <= x < 1 and 0 <= y < 1 and 0 < w and 0 < h and x + w <= 1.0001 and y + h <= 1.0001):
        return dict.fromkeys("xywh", 0.0)
    # an edge past 1 by rounding only is pulled back onto the image, so every returned box lies within 0..1
    return {"x": x, "y": y, "w": min(w, 1 - x), "h": min(h, 1 - y)}


# A row whose own text says it was struck out or entered by mistake ('falsche Person', 'annulé', 'storniert'): the
# reader often copies that remark into the note and keeps the row, so the remark alone decides it is not a given dose.
# Whole words only, so a name that merely begins like a remark (Cancellara, Stornetta, Biffiger, Falschlunger) is none.
_CANCELLED = re.compile(r"\bfalsch(?=(?:e[mnrs]?)?\b)|\birrt(?:[üu]|ue)m\w*|\bstorn(?:o|iert\w*|ierung|at[oaie])\b"
                        r"|\bannul(?:é|ée|és|ées|ation|liert\w*|lierung|lat[oaie]|led)\b|\w*gestrichen\b"
                        r"|\bung(?:[üu]|ue)ltig\w*|\bcrossed\b|\bstruck\b|\bstrike(?:through|out|d)?\b"
                        r"|\bcancel(?:l?ed|lation|lat[oaie])?\b|\bvoid\b|\bwrong patient\b|\berreurs?\b"
                        r"|\bfaux patient\b|\bbarr[ée](?:e|s|es)?\b|\bray[ée](?:e|s|es)?\b|\bbiff(?:[ée](?:e|s|es)?|ure)\b"
                        r"|\bfehler(?:haft\w*)?\b|\bfehleintrag\w*|\bnicht verabreicht|\bnicht geimpft|\bnon administr"
                        r"|\bnon effectu|\berror[ei]\b|\bsbagliat[oaie]\b", re.I)
# The name of a doctor or a pharmacy is no remark, even when it is spelled like one ('Cachet du Dr A. Barré', 'Pharmacie
# Barré', 'Rayé Pharmacie'), so it is taken out before the search. A remark after the name still counts ('Dr A. Barré,
# annulé'), and so does one written where a name could follow a stamp word ('Stempel ungültig', 'Dr. Huber Storno').
_NAME = r"[A-ZÀ-ÖØ-Þ][\w'’-]*"
_NOT_REMARK = r"(?!(?i:" + _CANCELLED.pattern + r"))"
_PLACE = r"(?i:apotheke|pharmacie|farmacia|pharmacy)"
_OF = r"(?:(?:du|de|des|la|le|am|zum|zur|der|di|della|dello)\s+)*"
_TITLE_NAME = re.compile(r"\b(?:(?i:dr|dre|drs|prof|pd|med|méd|docteur|doktor|dott)(?:\.\s*|\s+))+(?:[A-ZÀ-ÖØ-Þ]\.\s*)*"
                         + _NAME + r"(?:\s+" + _NOT_REMARK + _NAME + r"){0,2}")
_PLACE_NAME = re.compile(r"\b(?:" + _PLACE + r"|(?i:praxis|cabinet))\s+" + _OF + _NAME + r"(?:\s+" + _NOT_REMARK + _NAME
                         + r"){0,2}|\b" + _NAME + r"[\s-]+(?=" + _PLACE + r"\b)")
_STAMP_NAME = re.compile(r"\b(?i:cachet|stempel|timbro)\s+" + _OF + r"(?:" + _NOT_REMARK + _NAME + r"\s*){1,3}")


def _cancelled(text: str) -> re.Match | None:
    """The remark that voids the row, if its text has one outside a stamp or a doctor's name."""
    return _CANCELLED.search(_STAMP_NAME.sub(" ", _PLACE_NAME.sub(" ", _TITLE_NAME.sub(" ", text))))


# a dose given in the USA is written month first, so 06/05/2019 there is 5 June, not 6 May
_US = re.compile(r"\bUSA\b|\bU\.\s?S\.|united states|[ée]tats[- ]unis|vereinigte staaten|stati uniti|\bamerica\b"
                 r"|\bamerika\b|\bam[ée]rique\b|new york", re.I)
# a US place on the row or its stamp: 'Austin, TX 78701', 'Boston, MA' (state codes are capitals, so no re.I)
_US_STATE = re.compile(r",\s*(?:AL|AK|AZ|AR|CA|CO|CT|DC|DE|FL|GA|HI|IA|ID|IL|IN|KS|KY|LA|MA|MD|ME|MI|MN|MO|MS|MT|NC|ND|NE"
                       r"|NH|NJ|NM|NV|NY|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VA|VT|WA|WI|WV|WY)\b")
_SLASH = re.compile(r"(\d{1,2})/(\d{1,2})/(\d{2}|\d{4})")


def _month_first(raw: str, birth: date | None, us: bool) -> tuple[list[str], str | None, bool]:
    """The month-first readings of a slash date and why they matter: (dates, reason, day-first is impossible)."""
    m = _SLASH.fullmatch(re.sub(r"\s+", "", raw or ""))
    if not m:
        return [], None, False
    a, b = int(m.group(1)), int(m.group(2))
    found = []
    for y in _year(m.group(3), birth):
        try:
            found.append(date(y, a, b).isoformat())
        except ValueError:
            pass
    if not found:
        return [], None, False
    if b > 12:  # 03/14/2018: no 14th month, so it can only be month first
        return found, "the date is written month first (US order)", True
    if a != b and us:
        return found, "the date is written with slashes in a US context: day and month order are not certain", False
    return [], None, False


def _photo_half(cut) -> dict | None:
    """The half of the photo an entry was read from, as {x, y, w, h} fractions of the photo the reader got (EXIF
    rotation applied, the frame the browser shows): only for a row read from a cut the code made, else None."""
    if not isinstance(cut, str) or cut not in CUTS:
        return None
    a, b = CUTS[cut]
    return {"x": a, "y": 0.0, "w": round(b - a, 6), "h": 1.0}


def entries_from(reads: list[dict], birth: date | None = None, language: str = "en") -> dict:
    """The BookletRead answer from one or more reads of the same photo, notes in `language` (de, fr, en). The first
    read is the base; every other read can only add doubt, never remove it."""
    base = reads[0]
    rows = _ditto([_sticker(r) for r in base.get("rows") or [] if (r.get("date_raw") or r.get("product_raw"))])
    birth = birth or _birth(reads)
    aligned = [_match(rows, _ditto([_sticker(r) for r in rd.get("rows") or []]), birth) for rd in reads[1:]]
    others = [partners for partners, _ in aligned]
    # one date on the photo that only reads month first (03/14/2018) means whoever wrote there writes month first
    photo_month_first = any(_month_first(r.get("date_raw") or "", birth, False)[2] for r in rows)
    # a slash date among dotted dates was written by someone else, maybe abroad, where the month may come first
    photo_dotted = any(re.search(r"\d\.\d", r.get("date_raw") or "") for r in rows)
    entries = []
    for i, row in enumerate(rows):
        why: list[str] = []
        raw = (row.get("date_raw") or "").strip()
        dates, dwhy = parse_date(raw, birth)
        matched = [o[i] for o in others if o[i]]
        text = " ".join(str(r.get(k) or "") for r in [row] + matched
                        for k in ("product_raw", "note", "lot", "date_raw", "section_heading"))
        us = bool(_US.search(text) or _US_STATE.search(text)) or photo_month_first
        mf, mwhy, only = _month_first(raw, birth, us or photo_dotted)
        if mwhy and not us and not only:
            mwhy = ("the date is written with slashes while the other dates on the page use dots: it may be in another "
                    "country's order, so day and month are not certain")
        if only:
            dates, dwhy = mf, None
        if dwhy:
            why.append(dwhy)
        if mwhy:
            dates += [d for d in mf if d not in dates]
            why.append(mwhy)
        hit = _cancelled(" ".join(str(r.get(k) or "") for r in [row] + matched
                                    for k in ("note", "product_raw", "date_raw")))
        if hit:
            why.append(f"{CROSSED} ('{hit.group(0)}' is written next to it)")
        name, vacc = _vaccine(row)
        # a second read's date is another reading of this row only when it names the same product or vaccine
        same = [o[i] for o in others if o[i] and (_same_product(row, o[i])
                                                  or (vacc is not None and _vaccine(o[i], near=False)[1] == vacc))]
        for alt, second in [(row.get("date_alt"), False)] + [(o.get("date_raw"), True) for o in same]:
            if alt and alt.strip() != raw:
                more, _ = parse_date(alt, birth)
                new = [d for d in more if d not in dates]
                if new:
                    dates += new
                    why.append(f"another reading of the date is {alt.strip()}")
                elif not more and second:
                    # the same line read again with a date that reads as no date ('103.2019' for '8.03.2019')
                    why.append(f"a second read gives the date as {alt.strip()}")
        if any(shifted[i] for _, shifted in aligned):
            # one read has a line the other lacks above this row: a read that lost a line can give a row the date or
            # product of its neighbour, and both reads can then agree on it
            why.append("a second read lists a different number of lines above this entry in the table, so the lines "
                       "may be shifted")
        written = (row.get("product_raw") or "").strip()
        product = written or None
        guess = _near(row)  # not None exactly when _vaccine took the vaccine from a near spelling
        if guess:
            why.append(f"the product '{written}' is not one the reader knows; it reads like {guess[0]}, so the vaccine "
                       f"{vacc} is a guess")
            # the known name first, so a confirmed entry counts as that product (PCV20 is not any pneumococcal dose),
            # and the writing in brackets, so the check card shows both
            name = product = f"{guess[0][:1].upper()}{guess[0][1:]} ({written})"
        seconds = []
        for o in others:
            if o[i] is None:
                why.append("a second read did not find this entry")
                continue
            # a near spelling in the second read is no agreement: only a product the list knows counts
            v2 = _vaccine(o[i], near=False)[1]
            if v2 != vacc:
                why.append(f"a second read gives the vaccine as {(o[i].get('product_raw') or '?').strip()}")
            if v2 and resolve_dose_name(re.sub(r"[()\[\]]", " ", o[i].get("product_raw") or "")) \
                    and set(parse_date(raw, birth)[0]) & set(parse_date(o[i].get("date_raw") or "", birth)[0]):
                seconds.append((o[i], v2))
        adopted = vacc is None and len({v for _, v in seconds}) == 1
        if adopted:
            # the first read wrote an unknown product, a second read of the same line on the same day a known one:
            # that vaccine is offered, and the entry stays unclear (the 'second read gives' reason above)
            name, vacc = (seconds[0][0].get("product_raw") or "").strip(), seconds[0][1]
            product = f"{name} ({written})" if written else name
        if vacc is None:
            why.append("the vaccine is not recognised")
        pd = None if guess or adopted else _product_doubt(row, vacc)
        if pd:
            why.append(pd)
        if row.get("legible") in ("uncertain", "illegible"):
            why.append("the handwriting is not certain")
        exp = _expiry(row.get("expiry_raw"))
        first = dates[0] if dates else None
        # a year alone stands for every day of that year: it lies before the birth date only when its last day does,
        # and it is never the birth date itself (the counter checks the days from the birth date on)
        year_only = dwhy == YEAR_ONLY and len(dates) == 1
        if first and date.fromisoformat(first) > TODAY:
            why.append("the date lies after today")
        if first and birth and (date(int(first[:4]), 12, 31) if year_only else date.fromisoformat(first)) < birth:
            why.append("the date lies before the birth date")
        if first and birth and not year_only and date.fromisoformat(first) == birth:
            why.append(("the date is the birth date: it may be the birth date copied into the table rather than a dose given "
                       "that day"))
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
            "product": product,
            "lot": row.get("lot"),
            "expiry_raw": row.get("expiry_raw"),
            "confidence": 0.95 if not why else 0.5,
            "unclear": bool(why),
            "unclear_reason": "; ".join(why) if why else None,
            "alternatives": dates[1:],
            "note": row.get("note") or (_other_table_note(hv, language) if hv and vacc and hv not in (vacc, "other")
                                         and vacc != "other" else None),
            "crop": _crop(box),
            "photo_half": _photo_half(row.get("cut")),
        })
    person = next((rd.get("person") for rd in reads if (rd.get("person") or {}).get("birth_date_raw")
                   or (rd.get("person") or {}).get("canton")), None)
    return {"entries": entries, "person": {"birth_date": birth.isoformat() if birth else None,
                                           "birth_date_raw": (person or {}).get("birth_date_raw"),
                                           "canton": (person or {}).get("canton")} if person else None,
            "reads": len(reads)}


def _other_table_note(hv: str, language: str) -> str:
    """The note on a dose written in another vaccine's table, naming that table in the request language."""
    labels = i18n.LABELS.get(hv)
    table = labels[i18n.LANG_IX.get(language, 0)] if labels else hv
    return i18n.text("booklet_note_other_table", language, {"table": table})


def read(image: bytes, media_type: str = "image/jpeg", birth: date | None = None, language: str | None = None) -> dict:
    """POST /api/booklet/read: the photo's entries, notes in the request language (German when none is sent, as in
    /api/decide)."""
    reads = transcribe(image, media_type)
    out = entries_from(reads, birth, language or "de")
    doubts = ([UNSPLIT] if any(rd.get("unsplit") for rd in reads) else []) + \
        (["a second read of the photo failed"] if reads[0].get("failed_reads") else [])
    for e in out["entries"] if doubts else []:
        reasons = ([e["unclear_reason"]] if e["unclear_reason"] else []) + doubts
        e.update(unclear=True, confidence=0.5, unclear_reason="; ".join(reasons))
    if provider_settings()[0] == "ollama" and booklet_locate.enabled():
        try:  # the row each entry sits in; without it an entry keeps the half of the photo it was read from
            booklet_locate.locate(image, out["entries"], _open, _ollama_base())
        except Exception:  # noqa: BLE001 - locating is display only and never changes what was read
            pass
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
