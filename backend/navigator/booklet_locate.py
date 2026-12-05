"""Where each booklet entry sits on the photo: the table row (the frame between two ruling lines) that holds its date.

The reader's own boxes drifted about half a row per row (#82), so the entries carried only the half of the photo they
were read from. This finds the row in two steps:

1. A grounding model (qwen3-vl, local Ollama) is given the dates the reader read on one page and returns the box of each
   date's text. Grounding a known string is a short answer, about 2 s a page, and lands on the date itself.
2. The code follows the table's ruling lines from that date: the nearest line above and below it in the date's column,
   each traced left and right to the table's edges. The four ends give the row's outline, a quadrilateral that follows
   a page photographed at an angle.

A row whose lines cannot be followed (no line within reach, an outline that does not hold the date, a height out of
proportion to the date) gets no outline, and the entry keeps the photo half. Nothing here changes what was read.
"""
from __future__ import annotations

import base64
import io
import json
import os
import re
import urllib.request

PROMPT = ("Vaccination booklet page. Locate each of these dates, written by hand or printed in a table: {items}. "
          "A date given with a vaccine in brackets is the one in that vaccine's row. Answer with JSON only, one item per "
          'date in the same order: [{{"date": "...", "bbox_2d": [x1, y1, x2, y2]}}], the box tight around the date '
          "text itself, never around the vaccine.")

LOCATE_MODEL = "qwen3-vl:8b-instruct"
SEND_SIDE = 1280  # long side of the page image sent for grounding; its boxes come back in 0..1000 of that image


def enabled() -> bool:
    return os.environ.get("BOOKLET_LOCATE", "1") == "1"


def _ground(open_fn, base: str, model: str, page_jpeg: bytes, items: list[str], timeout: float) -> list | None:
    body = {"model": model, "stream": False, "think": False, "options": {"temperature": 0, "num_predict": 60 * len(items) + 40},
            "messages": [{"role": "user", "content": PROMPT.format(items=json.dumps(items, ensure_ascii=False)),
                          "images": [base64.b64encode(page_jpeg).decode()]}]}
    req = urllib.request.Request(base + "/api/chat", json.dumps(body).encode(), {"Content-Type": "application/json"})
    with open_fn(req, timeout) as resp:
        text = json.loads(resp.read())["message"]["content"]
    m = re.search(r"\[.*\]", text, re.S)
    if not m:
        return None
    items = json.loads(m.group(0))
    boxes = []
    for it in items if isinstance(items, list) else []:
        b = it.get("bbox_2d") if isinstance(it, dict) else None
        ok = isinstance(b, list) and len(b) == 4 and all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in b)
        boxes.append([float(v) / 1000 for v in b] if ok and 0 <= b[0] < b[2] <= 1000 and 0 <= b[1] < b[3] <= 1000 else None)
    return boxes


class _Page:
    """Grey pixels of one page and the tests on them."""

    def __init__(self, im):
        self.g = im.convert("L")
        self.w, self.h = self.g.size
        self.px = self.g.load()

    def background(self, x0: int, y0: int, x1: int, y1: int) -> float:
        vals = sorted(self.px[x, y] for x in range(max(0, x0), min(self.w, x1), 3) for y in range(max(0, y0), min(self.h, y1), 3))
        return vals[int(len(vals) * 0.8)] if vals else 255.0

    def line_px(self, x: int, y: int, depth: float, gap: int) -> bool:
        """A pixel of a thin horizontal line: darker by `depth` than the paper `gap` pixels above and below it. Relative,
        so a shadow or a gradient across the photo moves the paper and the line together."""
        if not (0 <= x < self.w and gap <= y < self.h - gap):
            return False
        v = self.px[x, y]
        return v < min(self.px[x, y - gap], self.px[x, y + gap]) - depth

    def rule_at(self, y: int, xs: range, depth: float, gap: int) -> bool:
        """A ruling line crosses the strip xs at height y: most columns have a line pixel within one pixel of y."""
        hits = sum(1 for x in xs if any(self.line_px(x, y + d, depth, gap) for d in (-1, 0, 1)))
        return hits >= 0.8 * len(xs)

    def band_above(self, y: int, xs: range, depth: float, gap: int) -> bool:
        """The lower edge of a shaded band (a table header) at height y: across most of the strip the pixels above are
        darker than the paper below, over a few pixels, not only on one line."""
        if not (2 * gap <= y < self.h - 2 * gap):
            return False
        # a header's tint is light (on the cream pages about 5% darker than the paper), so this test takes 60% of depth
        hits = sum(1 for x in xs if max(self.px[x, y - gap], self.px[x, y - 2 * gap])
                   < min(self.px[x, y + gap], self.px[x, y + 2 * gap]) - 0.6 * depth)
        return hits >= 0.8 * len(xs)

    def trace(self, x0: int, y0: int, depth: float, max_gap: int, gap: int, floor: float) -> list[tuple[int, int]]:
        """The points of the line through (x0, y0), followed left and right while it continues."""
        pts = [(x0, y0)]
        for step in (4, -4):
            x, y, miss, slope, seen = x0, float(y0), 0, 0.0, [(x0, y0)]
            while 0 <= x + step < self.w and miss * abs(step) <= max_gap:
                x += step
                y += slope * step
                yi = int(round(y))
                if gap <= yi < self.h - gap and max(self.px[x, yi - gap], self.px[x, yi + gap]) < floor:
                    break  # off the paper (the table or desk the booklet lies on): the row ends at the page's edge
                hit = next((int(round(y)) + d for d in (0, -1, 1, -2, 2) if self.line_px(x, int(round(y)) + d, depth, gap)), None)
                if hit is None:
                    miss += 1
                    continue
                miss, y = 0, float(hit)
                seen.append((x, hit))
                if len(seen) >= 6:
                    (xa, ya), (xb, yb) = seen[-6], seen[-1]
                    slope = (yb - ya) / (xb - xa) if xb != xa else 0.0
            pts.extend(seen[1:])
        return pts


def _why(*info):
    if os.environ.get("BOOKLET_LOCATE_DEBUG"):
        print("row_outline:", *info)
    return None


def _overlap(a: list[float], b: list[float]) -> float:
    """Intersection over union of two boxes [x1, y1, x2, y2]."""
    w = min(a[2], b[2]) - max(a[0], b[0])
    h = min(a[3], b[3]) - max(a[1], b[1])
    if w <= 0 or h <= 0:
        return 0.0
    inter = w * h
    return inter / ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter)


def _fit(pts: list[tuple[int, int]]):
    n = len(pts)
    mx = sum(p[0] for p in pts) / n
    my = sum(p[1] for p in pts) / n
    sxx = sum((p[0] - mx) ** 2 for p in pts) or 1.0
    k = sum((p[0] - mx) * (p[1] - my) for p in pts) / sxx
    return lambda x: my + k * (x - mx)


class _Row:
    """One row found around a date: its two ruling lines (as y of x) and how far they were followed."""

    def __init__(self, top, bot, left: int, right: int):
        self.top, self.bot, self.left, self.right = top, bot, left, right


def row_lines(page: _Page, date_box: list[float]) -> _Row | None:
    """The ruling lines above and below one date box (fractions of the page), followed along the row, or None."""
    x1, y1, x2, y2 = (int(date_box[0] * page.w), int(date_box[1] * page.h), int(date_box[2] * page.w), int(date_box[3] * page.h))
    dh, dw = max(4, y2 - y1), max(4, x2 - x1)
    cx, cy = (x1 + x2) // 2, (y1 + y2) // 2
    bg = page.background(x1 - dw, y1 - 4 * dh, x2 + dw, y2 + 4 * dh)
    # ruling lines on a photo are faint and thin (on the cream pages about 15% darker than the paper, 1 to 2 px)
    depth, gap = 0.05 * bg, max(3, dh // 8)
    xs = range(max(0, cx - dw // 3), min(page.w, cx + dw // 3) + 1)
    reach = 4 * dh  # rows are about 2.5 to 3 date heights tall: one row up or down, never the next
    # going up, the first row of a table can end at a shaded header instead of a ruled line
    up = next(((y, page.rule_at(y, xs, depth, gap)) for y in range(y1 + dh // 4, max(0, y1 - reach), -1)
               if page.rule_at(y, xs, depth, gap) or page.band_above(y, xs, depth, gap)), None)
    top = up[0] if up else None
    bot = next((y for y in range(y2 - dh // 4, min(page.h, y2 + reach)) if page.rule_at(y, xs, depth, gap)), None)
    if top is None or bot is None or bot <= top:
        return _why("no line", top, bot)
    # a short gap only: a column line or a stamp crossing the rule is a few pixels; the margin and the gutter beyond
    # the table are wider, so the trace ends at the table's edge and never runs on into the facing page
    max_gap = int(1.5 * dh)
    lines = [page.trace(cx, top, depth, max_gap, gap, 0.6 * bg) if up[1] else [], page.trace(cx, bot, depth, max_gap, gap, 0.6 * bg)]
    if len(lines[1]) < 12 or (up[1] and len(lines[0]) < 12):
        return _why("short trace", top, bot, [len(p) for p in lines])
    fb = _fit(lines[1])
    # a header's edge is not traced: it runs parallel to the row's lower line
    ft = _fit(lines[0]) if up[1] else (lambda x, d=top - fb(cx): fb(x) + d)
    lines = [p for p in lines if p]
    height = fb(cx) - ft(cx)
    # the lines must hold the date and make a row, not a sliver or two rows
    if not (ft(cx) <= cy <= fb(cx)) or not (1.0 * dh <= height <= 5 * dh):
        return _why("shape", top, bot, round(ft(cx)), round(fb(cx)), cy, dh)
    return _Row(ft, fb, min(min(p[0] for p in pts) for pts in lines), max(max(p[0] for p in pts) for pts in lines))


def locate(image: bytes, entries: list[dict], open_fn, base: str) -> int:
    """Sets crop (the row's bounds) and row_outline (its corners) on each entry whose row is found, as fractions of
    the photo; returns how many were found. Entries are grouped by the half they were read from (photo_half)."""
    try:
        from PIL import Image, ImageOps
    except ImportError:
        return 0
    model = os.environ.get("BOOKLET_LOCATE_MODEL", LOCATE_MODEL)
    timeout = float(os.environ.get("BOOKLET_LOCATE_TIMEOUT", "60"))
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(image))).convert("RGB")
    W, H = im.size
    groups: dict[tuple[float, float], list[dict]] = {}
    for e in entries:
        raw = (e.get("date_raw") or "").strip()
        if not re.search(r"\d", raw):  # a ditto mark or an empty date has nothing to point at
            continue
        half = e.get("photo_half") or {"x": 0.0, "w": 1.0}
        groups.setdefault((half["x"], half["w"]), []).append(e)
    found = 0
    for (hx, hw), group in groups.items():
        part = im.crop((round(hx * W), 0, round((hx + hw) * W), H))
        send = part.copy()
        send.thumbnail((SEND_SIDE, SEND_SIDE))
        buf = io.BytesIO()
        send.save(buf, "JPEG", quality=88)
        try:
            # the vaccine is named only for a date written more than once on the half: given for every date, it drew
            # the model's box onto the vaccine's label instead of the date (B4 p3-4, 5 Dec 2026)
            dates = [e["date_raw"].strip() for e in group]
            items = [f"{d} ({(e.get('product') or e.get('section_heading') or '').strip()})" if dates.count(d) > 1 else d
                     for d, e in zip(dates, group)]
            boxes = _ground(open_fn, base, model, buf.getvalue(), items, timeout)
        except Exception:  # noqa: BLE001 - no location is no worse than before: the entries keep their half
            continue
        if not boxes or len(boxes) != len(group):
            continue
        page = _Page(part)
        rows = [(e, row_lines(page, box) if box else None) for e, box in zip(group, boxes)]
        # two entries whose dates the model put in the same place (the same date written twice, told apart by nothing
        # it could use): one of them is wrong and nothing says which, so both keep their half. Two dates written in
        # one row (two doses on one line) are two places and keep their row.
        for i, (e, r) in enumerate(rows):
            if r and any(j != i and boxes[j] and _overlap(boxes[i], boxes[j]) > 0.5 for j in range(len(boxes))):
                rows[i] = (e, None)
        got = [r for _, r in rows if r]
        if not got:
            continue
        # every row of a page's table runs between the same two edges: a sticker or a stamp that hides one row's line
        # near an edge shortens that row's trace, so the table's edges come from all the rows found on the half
        left, right = min(r.left for r in got), max(r.right for r in got)
        for e, r in rows:
            if not r:
                continue
            pts = [(left, r.top(left)), (right, r.top(right)), (right, r.bot(right)), (left, r.bot(left))]
            pts = [[hx + min(max(x / page.w, 0.0), 1.0) * hw, min(max(y / page.h, 0.0), 1.0)] for x, y in pts]
            outline = [[round(x, 5), round(y, 5)] for x, y in pts]
            # crop is the bounds of the outline as sent, so the two never disagree by a rounding step
            xs, ys = [p[0] for p in outline], [p[1] for p in outline]
            e["row_outline"] = outline
            e["crop"] = {"x": min(xs), "y": min(ys), "w": round(max(xs) - min(xs), 5), "h": round(max(ys) - min(ys), 5)}
            found += 1
    return found
