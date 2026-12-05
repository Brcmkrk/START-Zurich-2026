"""Verbatim-quote checker, the start-up source check and the version of the loaded data pack.

Every citation quote must appear on its stated page of the source PDF in the data pack. Page text comes from
pdftotext (poppler) or, where poppler is not installed, from pypdf; without either, or without DATAPACK_DIR, a passage
is "unchecked" and nothing changes. Matching ignores whitespace, soft hyphens, hyphens and dashes (both tools break
lines there), ligatures and the ® sign (it drifts away from its name in the text layer). A quote may cut a product
name out with sources.ELISION; the cut-out text must then be one of sources.ELIDED_NAMES.

source_check() runs every fixed citation against the pack the engine has loaded, once per pack state. A passage that
is no longer on its page means the document changed: finish() then turns each verdict resting on it into needs_info
("Quelle geändert"), so the engine never answers from a passage its source no longer contains. rules_version() names
the pack by its freeze date and a hash of the files the rules read."""
import hashlib, os, re, shutil, subprocess
from dataclasses import dataclass, field
from functools import lru_cache

from . import ENGINE_VERSION
from .sources import SOURCES, Cite, ELISION, ELIDED_NAMES, EDITIONS, registry

_STRIP = re.compile(r"[\s­\-‐‑–®]")
_LIGATURES = {"ﬀ": "ff", "ﬁ": "fi", "ﬂ": "fl", "ﬃ": "ffi", "ﬄ": "ffl"}
_CELL = re.compile(r"^(\w+)!([A-Z]+)(\d+)\b")  # "National_2027!B5 ..." names a cell of the cantonal table
LOCAL_LANGS = sorted({lang for eds in EDITIONS.values() for lang in eds})


def norm(s: str) -> str:
    s = _STRIP.sub("", s)
    for k, v in _LIGATURES.items():
        s = s.replace(k, v)
    return s


def datapack_dir() -> str | None:
    d = os.environ.get("DATAPACK_DIR")
    return d if d and os.path.isdir(d) else None


def extractor() -> str | None:
    """The PDF text tool available here: pdftotext, else pypdf, else None (passages stay unchecked)."""
    if shutil.which("pdftotext"):
        return "pdftotext"
    try:
        import pypdf  # noqa: F401
        return "pypdf"
    except ImportError:
        return None


def _doc_path(d: str, doc_id: str) -> str:
    f = SOURCES[doc_id]["file"]
    return os.path.join(d, f if doc_id == "T01" else os.path.join("01_Official_documents", f))


def pages(doc_id: str) -> list[str] | None:
    """Normalized text of each page of a pack PDF; None when the pack, the file or a text tool is missing."""
    d, ex = datapack_dir(), extractor()
    if not d or not ex or not SOURCES[doc_id]["file"].endswith(".pdf"):
        return None
    path = _doc_path(d, doc_id)
    if not os.path.exists(path):
        return None
    st = os.stat(path)
    return _pages(path, st.st_size, st.st_mtime_ns, ex)


@lru_cache(maxsize=None)
def _pages(path: str, size: int, mtime: int, ex: str) -> list[str]:
    if ex == "pdftotext":
        out = subprocess.run(["pdftotext", path, "-"], capture_output=True, text=True, check=True).stdout
        raw = out.split("\f")
    else:
        import logging
        from pypdf import PdfReader
        logging.getLogger("pypdf").setLevel(logging.ERROR)  # a replaced file is reported as "changed", not as log noise
        raw = [p.extract_text() or "" for p in PdfReader(path).pages]
    return [norm(p) for p in raw]


def _cell(cite: Cite) -> str | None:
    """The normalized text of the table cell a T01 citation names (section "Sheet!B5 ..."), None if it names none."""
    m = _CELL.match(cite.section or "")
    d = datapack_dir()
    if not m or not d:
        return None
    path = _doc_path(d, "T01")
    if not os.path.exists(path):
        return ""
    st = os.stat(path)
    rows = _sheets(path, st.st_size, st.st_mtime_ns).get(m.group(1)) or []
    r, col = int(m.group(3)) - 1, 0
    for ch in m.group(2):
        col = col * 26 + ord(ch) - 64
    return norm(rows[r][col - 1]) if r < len(rows) and col - 1 < len(rows[r]) else ""


@lru_cache(maxsize=4)
def _sheets(path: str, size: int, mtime: int) -> dict:
    from .canton import _read_xlsx  # late: canton is the xlsx reader
    return _read_xlsx(path)


def elided(quote: str, page: str) -> list[str] | None:
    """Match a quote against one normalized page. Returns the cut-out texts (empty for a plain quote) when the quote is
    on the page, else None. Each cut-out must be a name from ELIDED_NAMES (optionally in parentheses), so an
    elision can only hide a product name, never stitch unrelated text together."""
    parts = [norm(p) for p in quote.split(ELISION)]
    if len(parts) == 1:
        return [] if parts[0] and parts[0] in page else None
    names = {norm(n) for n in ELIDED_NAMES}

    def name_at(s: str) -> str | None:
        s = s.strip("()")
        return s if s in names else None

    first = next(i for i, p in enumerate(parts) if p)
    start = page.find(parts[first])
    while start >= 0:
        cut, pos, ok = [], start + len(parts[first]), True
        if first == 1:  # leading elision: the name stands right before the first part
            n = next((x for x in names if page[:start].rstrip("(").endswith(x)), None)
            ok = n is not None
            cut.append(n)
        for p in parts[first + 1:]:
            if not ok:
                break
            if not p:  # trailing elision: the name follows
                n = next((x for x in names if page[pos:].lstrip("(").startswith(x)), None)
                ok = n is not None
                cut.append(n)
                continue
            nxt = page.find(p, pos)
            n = name_at(page[pos:nxt]) if nxt >= 0 else None
            ok = n is not None
            cut.append(n)
            pos = nxt + len(p)
        if ok:
            return cut
        start = page.find(parts[first], start + 1)
    return None


def status(cite: Cite, lang: str | None = None) -> tuple[str, str]:
    """("ok" | "changed" | "unchecked", detail) for the original passage, or for its edition in lang."""
    if lang:
        loc = cite.local(lang)
        if not loc:
            return "unchecked", "no passage in this language"
        doc, page, quote = loc
    else:
        doc, page, quote = cite.doc_id, cite.page, cite.quote
    if doc == "T01":
        text = _cell(cite)
        if text is None:
            return "unchecked", "cantonal row, read from the table at run time" if datapack_dir() else "no data pack"
        return ("ok", "ok") if norm(quote) and norm(quote) == text else ("changed", f"cell {cite.section} differs")
    d = datapack_dir()
    if not d:
        return "unchecked", "no data pack"
    if not os.path.exists(_doc_path(d, doc)):
        # the original missing means its passages cannot be confirmed; an edition (the French plan) is an addition
        # to the pack, so a pack without it only leaves the translation unchecked
        return ("unchecked" if lang else "changed"), f"{SOURCES[doc]['file']} is not in the data pack"
    try:
        ps = pages(doc)
    except Exception as e:  # noqa: BLE001 - a replaced file that is not a readable PDF is a changed source
        return "changed", f"{SOURCES[doc]['file']} cannot be read as PDF ({type(e).__name__})"
    if ps is None:
        return "unchecked", "no PDF text tool (pdftotext or pypdf)"
    if page and 0 < page <= len(ps) and elided(quote, ps[page - 1]) is not None:
        return "ok", "ok"
    found = [i + 1 for i, p in enumerate(ps) if elided(quote, p) is not None]
    return "changed", f"not on page {page}; found on {found}"


def check(cite: Cite, lang: str | None = None) -> tuple[bool, str]:
    """For the tests: (False, detail) only when the passage was checked and is not on its page."""
    st, msg = status(cite, lang)
    if st == "changed" and "not in the data pack" in msg:
        return True, f"skipped ({msg})"
    return st != "changed", ("ok" if st == "ok" else f"skipped ({msg})" if st == "unchecked" else msg)


def key(c) -> tuple:
    """Identity of a citation, for a Cite or its JSON form."""
    if isinstance(c, Cite):
        return c.doc_id, c.page, c.section, c.quote
    return c.get("doc_id"), c.get("page"), c.get("section"), c.get("quote")


@dataclass(frozen=True)
class SourceCheck:
    status: str  # ok: every passage found; changed: at least one is gone; partial / unchecked: could not check all
    extractor: str | None
    checked: int
    unchecked: int
    changed: tuple = ()  # (name, doc_id, page, lang or None, detail)
    failed: frozenset = field(default_factory=frozenset)  # keys of citations whose original passage changed
    failed_local: frozenset = field(default_factory=frozenset)  # (key, lang) whose edition passage changed

    def to_json(self) -> dict:
        return {"status": self.status, "extractor": self.extractor, "checked": self.checked,
                "unchecked": self.unchecked,
                "changed": [{"citation": n, "doc_id": d, "page": p, "language": lg, "detail": m}
                            for n, d, p, lg, m in self.changed]}


def pack_files(d: str) -> list[str]:
    """The pack files the rules read: the official PDFs and both tables (not booklets, slides or stray files)."""
    docs = os.path.join(d, "01_Official_documents")
    out = [os.path.join("01_Official_documents", f) for f in sorted(os.listdir(docs))
           if f.lower().endswith(".pdf")] if os.path.isdir(docs) else []
    return out + [f for f in ("02_Cantonal_table.xlsx", "04_Sources_metadata.xlsx") if os.path.exists(os.path.join(d, f))]


def _fingerprint(d: str) -> tuple:
    out = []
    for rel in pack_files(d):
        st = os.stat(os.path.join(d, rel))
        out.append((rel, st.st_size, st.st_mtime_ns))
    return tuple(out)


def source_check() -> SourceCheck:
    d = datapack_dir()
    return _source_check(d, _fingerprint(d) if d else (), extractor())


@lru_cache(maxsize=4)
def _source_check(d, fp, ex) -> SourceCheck:
    checked = unchecked = 0
    changed, failed, failed_local = [], set(), set()
    for name, c in sorted(registry().items()):
        for lang in [None] + [lg for lg in LOCAL_LANGS if c.local(lg)]:
            st, msg = status(c, lang)
            if st == "unchecked":
                unchecked += 1
                continue
            checked += 1
            if st == "changed":
                doc, page = (c.doc_id, c.page) if lang is None else c.local(lang)[:2]
                changed.append((name, doc, page, lang, msg))
                (failed.add(key(c)) if lang is None else failed_local.add((key(c), lang)))
    state = "changed" if changed else "ok" if not unchecked else "partial" if checked else "unchecked"
    return SourceCheck(state, ex, checked, unchecked, tuple(changed), frozenset(failed), frozenset(failed_local))


def rules_version() -> str:
    """"datapack-<freeze date>+<hash of the pack files> / engine <version>": changes whenever a source file changes."""
    d = datapack_dir()
    if not d:
        return f"datapack-none / engine {ENGINE_VERSION}"
    return _rules_version(d, _fingerprint(d))


def dataset_date() -> str | None:
    """The freeze date the loaded pack states (2026-12-02), or None without a pack or a readable date. Sent beside
    rules_version as its own field, so a reader never has to parse it out of the version string."""
    d = datapack_dir()
    if not d:
        return None
    day = _frozen_on(d)
    return None if day == "unknown" else day


@lru_cache(maxsize=4)
def _rules_version(d: str, fp: tuple) -> str:
    h = hashlib.sha256()
    for rel, _size, _mtime in fp:
        h.update(rel.encode() + b"\0")
        with open(os.path.join(d, rel), "rb") as f:
            h.update(f.read())
    return f"datapack-{_frozen_on(d)}+{h.hexdigest()[:8]} / engine {ENGINE_VERSION}"


def _frozen_on(d: str) -> str:
    """The freeze date the cantonal table states ("Data frozen on: 02.12.2026.") as 2026-12-02, else "unknown"."""
    path = _doc_path(d, "T01")
    if not os.path.exists(path):
        return "unknown"
    st = os.stat(path)
    for row in _sheets(path, st.st_size, st.st_mtime_ns).get("README") or []:
        m = re.search(r"Data frozen on:\s*(\d{2})\.(\d{2})\.(\d{4})", " ".join(row))
        if m:
            return f"{m.group(3)}-{m.group(2)}-{m.group(1)}"
    return "unknown"


def _walk(x, fn):
    if isinstance(x, dict):
        fn(x)
        for v in x.values():
            _walk(v, fn)
    elif isinstance(x, list):
        for v in x:
            _walk(v, fn)


def finish(out: dict, lang: str) -> dict:
    """Last step of decide(), on the rendered decision: (1) every verdict that cites a passage the loaded pack no
    longer contains becomes needs_info "Quelle geändert"; (2) in a French answer each plan citation also carries the
    same passage from the French plan (quote_local, page_local, doc_local). Values, rule ids and the original
    citations stay language-independent, so the German and French answers stay identical in substance."""
    from .i18n import text, STATUS, LANG_IX  # late: i18n is display text only
    sc = source_check()
    reg = {key(c): c for c in registry().values()}

    def localize(d):
        if "doc_id" in d and "quote" in d:
            c = reg.get(key(d))
            if c and c.local(lang) and (key(c), lang) not in sc.failed_local:
                d.update({k: v for k, v in c.to_json(lang).items() if k.endswith("_local")})

    _walk(out, localize)
    if not sc.failed:
        return out

    def hold(v) -> bool:
        bad = [c for c in v.get("citations") or [] if key(c) in sc.failed]
        if not bad or v.get("rule_id") == "source.changed":
            return False
        where = _where_all(bad, lang)
        v.update({"value": "needs_info", "rule_id": "source.changed",
                  "reason": text("source_changed", lang, {"source": where})})
        return True

    li = LANG_IX.get(lang, 0)
    touched = False
    for vac in out.get("vaccines") or []:
        held = {}
        for part in ("recommended", "pharmacy"):
            if isinstance(vac.get(part), dict):
                held[part] = hold(vac[part])
        for part in ("today", "from_2027_01_01"):
            if isinstance((vac.get("coverage") or {}).get(part), dict):
                held[part] = hold(vac["coverage"][part])
        if any(held.values()):
            touched = True
            vac["status"] = "info_missing"
            # the status line and its clause belong to the verdict that is held: the chip shows the open status
            if "status_text" in vac:
                vac["status_text"] = STATUS["info_missing"][li][:1].upper() + STATUS["info_missing"][li][1:]
            if "status_note" in vac:
                vac["status_note"] = None
            if held.get("recommended"):
                for k in ("next_due", "next_if_given_today"):
                    if k in vac:
                        vac[k] = None
    if isinstance(out.get("coadministration"), dict):
        hold(out["coadministration"])
    if touched and out.get("vaccines"):
        # a held vaccine reads as open; the others keep their line, with its clause or date
        parts = (out.get("headline") or "").split(" · ")
        mine = parts if len(parts) == len(out["vaccines"]) else [None] * len(out["vaccines"])
        out["headline"] = " · ".join(
            f"{v['label']}: {STATUS[v['status']][li]}" if v["status"] == "info_missing" or not old else old
            for v, old in zip(out["vaccines"], mine))
    return out


def _where_all(cites: list, lang: str) -> str:
    """Each changed document once, with each of its changed pages once, in the order the verdict cites them:
    "RSV-Bulletin, S. 4, 6; Kantonale Tabelle"."""
    pages: dict[str, list] = {}
    for c in cites:
        got = pages.setdefault(c.get("title") or c.get("doc_id"), [])
        if c.get("page") and c["page"] not in got:
            got.append(c["page"])
    word = "S." if lang == "de" else "p."
    return "; ".join(f"{t}, {word} {', '.join(map(str, ps))}" if ps else t for t, ps in pages.items())


def _where(c: dict, lang: str) -> str:
    """The document and page whose passage changed, as the reason names it."""
    title, p = c.get("title") or c.get("doc_id"), c.get("page")
    return f"{title}, {'S.' if lang == 'de' else 'p.'} {p}" if p else title
