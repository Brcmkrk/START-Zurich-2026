"""booklet_locate: the table row that holds each entry's date, found from the ruling lines around the box a grounding
model gives for the date. The model is stubbed here; the pages are drawn, so the true row is known to the pixel."""
import io
import json

import pytest

from navigator import booklet, booklet_locate

Image = pytest.importorskip("PIL.Image")
ImageDraw = pytest.importorskip("PIL.ImageDraw")

W, H = 800, 1000
RULES = [200, 260, 320, 380, 440]  # y of each ruling line at x = 0; a row is the frame between two of them
LEFT, RIGHT = 60, 740


def _page(slope: float = 0.0) -> bytes:
    """A cream page with a ruled table; with a slope, every line climbs by slope px per px (a page shot at an angle)."""
    im = Image.new("L", (W, H), 235)
    d = ImageDraw.Draw(im)
    for y in RULES:
        d.line([(LEFT, y + slope * LEFT), (RIGHT, y + slope * RIGHT)], fill=150, width=2)
    for x in (LEFT, 260, RIGHT):  # column lines cross every rule
        d.line([(x, RULES[0] + slope * x), (x, RULES[-1] + slope * x)], fill=150, width=2)
    buf = io.BytesIO()
    im.convert("RGB").save(buf, "JPEG", quality=95)
    return buf.getvalue()


def _opener(boxes: list, sent: list | None = None):
    """Answers every grounding request with these boxes (0..1000 of the image sent), recording the items asked for."""
    def open_fn(req, timeout):
        body = json.loads(req.data)
        if sent is not None:
            sent.append(body["messages"][0]["content"])
        answer = json.dumps([{"date": "x", "bbox_2d": b} for b in boxes])
        return io.BytesIO(json.dumps({"message": {"content": answer}}).encode())
    return open_fn


def _box(x1, y1, x2, y2):
    return [round(x1 / W * 1000), round(y1 / H * 1000), round(x2 / W * 1000), round(y2 / H * 1000)]


def _entry(date_raw: str, product: str = "Boostrix") -> dict:
    return {"date_raw": date_raw, "product": product, "photo_half": None,
            "crop": {"x": 0.0, "y": 0.0, "w": 0.0, "h": 0.0}}


def test_the_outline_is_the_row_between_the_two_rules_around_the_date():
    e = _entry("04.06.2019")
    assert booklet_locate.locate(_page(), [e], _opener([_box(100, 280, 200, 300)]), "http://127.0.0.1:11434") == 1
    (tl, tr, br, bl) = e["row_outline"]
    assert tl[1] * H == pytest.approx(260, abs=3) and bl[1] * H == pytest.approx(320, abs=3)
    assert tl[0] * W == pytest.approx(LEFT, abs=6) and tr[0] * W == pytest.approx(RIGHT, abs=6)
    assert e["crop"]["y"] * H == pytest.approx(260, abs=3) and e["crop"]["h"] * H == pytest.approx(60, abs=5)


def test_a_page_shot_at_an_angle_gets_a_slanted_outline():
    slope = 0.04
    e = _entry("04.06.2019")
    cy = 290 + slope * 150
    booklet_locate.locate(_page(slope), [e], _opener([_box(100, cy - 10, 200, cy + 10)]), "http://127.0.0.1:11434")
    (tl, tr, br, bl) = e["row_outline"]
    assert tl[1] * H == pytest.approx(260 + slope * tl[0] * W, abs=4)
    assert tr[1] * H == pytest.approx(260 + slope * tr[0] * W, abs=4)
    assert br[1] * H == pytest.approx(320 + slope * br[0] * W, abs=4)
    xs, ys = [p[0] for p in e["row_outline"]], [p[1] for p in e["row_outline"]]
    c = e["crop"]  # the bounds of the outline as sent, to the last digit
    assert (c["x"], c["y"]) == (min(xs), min(ys))
    assert c["x"] + c["w"] == pytest.approx(max(xs), abs=1e-9) and c["y"] + c["h"] == pytest.approx(max(ys), abs=1e-9)


def test_each_entry_gets_its_own_row():
    a, b = _entry("01.02.2010"), _entry("03.04.2015")
    booklet_locate.locate(_page(), [a, b], _opener([_box(100, 220, 200, 240), _box(100, 400, 200, 420)]), "http://x")
    assert a["row_outline"][0][1] * H == pytest.approx(200, abs=3)
    assert b["row_outline"][0][1] * H == pytest.approx(380, abs=3)


def test_two_entries_the_model_put_in_one_place_keep_their_half():
    a, b = _entry("09.04.1976", "Polio"), _entry("09.04.1976", "Tetanus")
    sent = []
    n = booklet_locate.locate(_page(), [a, b], _opener([_box(100, 280, 200, 300)] * 2, sent), "http://x")
    assert n == 0 and "row_outline" not in a and "row_outline" not in b
    # a repeated date is told apart by its vaccine; a date written once is not, so the box stays on the date
    assert "09.04.1976 (Polio)" in sent[0] and "09.04.1976 (Tetanus)" in sent[0]


def test_a_date_written_once_is_asked_for_without_its_vaccine():
    sent = []
    booklet_locate.locate(_page(), [_entry("04.06.2019")], _opener([_box(100, 280, 200, 300)], sent), "http://x")
    assert '"04.06.2019"' in sent[0] and "Boostrix" not in sent[0]


@pytest.mark.parametrize("boxes", [[], [None], [[0, 0, 0, 0]], [_box(100, 500, 200, 520)]])
def test_no_answer_a_bad_box_or_no_rule_around_it_leaves_the_entry_as_it_was(boxes):
    e = _entry("04.06.2019")
    before = dict(e)
    assert booklet_locate.locate(_page(), [e], _opener(boxes), "http://x") == 0
    assert e == before


def test_a_ditto_mark_is_not_located():
    e = _entry("〃")
    calls = []
    booklet_locate.locate(_page(), [e], _opener([], calls), "http://x")
    assert calls == [] and "row_outline" not in e


def test_a_failed_request_leaves_the_entries_alone():
    def boom(req, timeout):
        raise OSError("connection refused")
    e = _entry("04.06.2019")
    assert booklet_locate.locate(_page(), [e], boom, "http://x") == 0 and "row_outline" not in e


def test_read_locates_only_on_the_local_provider_and_only_when_enabled(monkeypatch):
    calls = []
    monkeypatch.setattr(booklet, "transcribe", lambda image, media_type: [{}])
    monkeypatch.setattr(booklet, "entries_from", lambda reads, birth, lang: {"entries": [_entry("04.06.2019")]})
    monkeypatch.setattr(booklet_locate, "locate", lambda *a: calls.append(a) or 0)
    monkeypatch.setenv("BOOKLET_LOCATE", "0")
    booklet.read(b"img")
    assert calls == []
    monkeypatch.setenv("BOOKLET_LOCATE", "1")
    booklet.read(b"img")
    assert len(calls) == 1 and calls[0][2] is booklet._open
    monkeypatch.setattr(booklet_locate, "locate", lambda *a: 1 / 0)
    assert booklet.read(b"img")["booklet_id"] == "upload"  # a failure in locating never fails the read
