"""Verbatim-quote checker: every citation quote must appear on its stated page of the source PDF.
Reads the PDFs from DATAPACK_DIR with pdftotext (reading order). Normalizes only whitespace, soft hyphens and
hyphens, which pdftotext breaks at line ends."""
import os, re, shutil, subprocess
from functools import lru_cache
from .sources import SOURCES, Cite

_STRIP = re.compile(r"[\s­\-‐‑–]")


def norm(s: str) -> str:
    return _STRIP.sub("", s).replace("ﬁ", "fi").replace("ﬂ", "fl")


def datapack_dir() -> str | None:
    d = os.environ.get("DATAPACK_DIR")
    return d if d and os.path.isdir(d) else None


@lru_cache(maxsize=None)
def pages(doc_id: str) -> list[str] | None:
    d = datapack_dir()
    if not d or not shutil.which("pdftotext"):
        return None
    path = os.path.join(d, "01_Official_documents", SOURCES[doc_id]["file"])
    if not os.path.exists(path):
        return None
    out = subprocess.run(["pdftotext", path, "-"], capture_output=True, text=True, check=True).stdout
    return [norm(p) for p in out.split("\f")]


def check(cite: Cite) -> tuple[bool, str]:
    ps = pages(cite.doc_id)
    if ps is None:
        return True, "skipped (no source text)"
    q = norm(cite.quote)
    if cite.page and 0 < cite.page <= len(ps) and q in ps[cite.page - 1]:
        return True, "ok"
    found = [i + 1 for i, p in enumerate(ps) if q in p]
    return False, f"not on page {cite.page}; found on {found}"
