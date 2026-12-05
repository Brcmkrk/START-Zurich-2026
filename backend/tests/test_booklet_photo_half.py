"""photo_half: the half of the photo an entry was read from, set only when the code cut a landscape photo into its two
pages (the half is then fixed by the cut that was sent, not by the model). Null when the photo was read whole or the
side came from a model (the openai provider, a whole-spread read, Pillow missing)."""
import io
import json

import pytest

from navigator import booklet

LEFT = {"x": 0.0, "y": 0.0, "w": 0.52, "h": 1.0}
RIGHT = {"x": 0.48, "y": 0.0, "w": 0.52, "h": 1.0}
ZERO = dict.fromkeys("xywh", 0.0)


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    for k in ("BOOKLET_PROVIDER", "BOOKLET_BASE_URL", "BOOKLET_MODELS", "BOOKLET_SPLIT", "BOOKLET_SECOND_READ"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setattr(booklet, "_check_ollama_local", lambda models: None)


def _photo(w: int, h: int, orientation: int | None = None) -> bytes:
    """A photo whose displayed left half is red and right half blue; with an EXIF orientation, the pixels are stored
    turned so that the orientation brings them back to that picture."""
    Image = pytest.importorskip("PIL.Image")
    im = Image.new("RGB", (w, h), (0, 0, 255))
    im.paste((255, 0, 0), (0, 0, w // 2, h))
    buf = io.BytesIO()
    if orientation == 6:  # displayed = stored turned 90 degrees clockwise, so store it turned counter-clockwise
        exif = Image.Exif()
        exif[0x0112] = 6
        im.rotate(90, expand=True).save(buf, "JPEG", exif=exif.tobytes())
    else:
        im.save(buf, "JPEG")
    return buf.getvalue()


def _colour(img: bytes) -> str:
    Image = pytest.importorskip("PIL.Image")
    r, g, b = Image.open(io.BytesIO(img)).convert("RGB").resize((1, 1), Image.BOX).getpixel((0, 0))
    return "red" if r > b else "blue"


def _fake_chat(sent: list, model_side: str = "left"):
    """The model answers one FSME row per image, dated by the colour it was sent, and always claims model_side."""
    def chat(model, img, page):
        c = _colour(img)
        sent.append((c, page))
        date = {"red": "3.4.15", "blue": "8.5.15"}[c]
        table = {"heading": "FSME", "rows": [{"date": date, "date_alt": None, "product": "Encepur", "lot": None,
                                              "exp": None, "legible": "clear", "note": None}]}
        if not page:
            table["side"] = model_side  # only a whole-spread read asks the model for the side
        return {"person": {}, "tables": [table]}
    return chat


def _halves(out: dict) -> dict:
    return {e["date_raw"]: e["photo_half"] for e in out["entries"]}


def test_a_landscape_photo_cut_on_the_local_path_gives_each_entry_its_half(monkeypatch):
    sent = []
    monkeypatch.setattr(booklet, "_ollama_chat", _fake_chat(sent, model_side="left"))
    out = booklet.read(_photo(1600, 1000))
    # the half comes from the cut that was sent, never from the model
    assert _halves(out) == {"3.4.15": LEFT, "8.5.15": RIGHT}
    assert all(e["crop"] == ZERO for e in out["entries"])  # crop is still the row box, and the local reader has none
    assert ("red", True) in sent and ("blue", True) in sent


def test_the_half_is_in_the_frame_after_exif_rotation(monkeypatch):
    """Stored portrait, shown landscape (EXIF 6): the cut and the half are in the frame the browser shows."""
    sent = []
    monkeypatch.setattr(booklet, "_ollama_chat", _fake_chat(sent))
    monkeypatch.setenv("BOOKLET_SECOND_READ", "0")
    out = booklet.read(_photo(1600, 1000, orientation=6))
    assert sent == [("red", True), ("blue", True)]  # left cut = displayed left half
    assert _halves(out) == {"3.4.15": LEFT, "8.5.15": RIGHT}


def test_a_portrait_photo_is_read_whole_and_has_no_half(monkeypatch):
    sent = []
    monkeypatch.setattr(booklet, "_ollama_chat", _fake_chat(sent))
    monkeypatch.setenv("BOOKLET_SECOND_READ", "0")
    out = booklet.read(_photo(1000, 1600))
    assert len(sent) == 1 and sent[0][1] is True
    assert [e["photo_half"] for e in out["entries"]] == [None]


def test_no_split_means_the_side_came_from_the_model_and_no_half(monkeypatch):
    sent = []
    monkeypatch.setattr(booklet, "_ollama_chat", _fake_chat(sent, model_side="right"))
    monkeypatch.setenv("BOOKLET_SPLIT", "0")
    monkeypatch.setenv("BOOKLET_SECOND_READ", "0")
    out = booklet.read(_photo(1600, 1000))
    assert len(sent) == 1 and sent[0][1] is False  # one whole-spread read
    assert [e["photo_half"] for e in out["entries"]] == [None]


def test_without_pillow_the_model_side_gives_no_half(monkeypatch):
    monkeypatch.setattr(booklet, "_pages", lambda image, max_side: None)
    monkeypatch.setenv("BOOKLET_SECOND_READ", "0")

    def chat(model, img, page):
        assert not page
        return {"person": {}, "tables": [{"side": "right", "heading": "FSME", "rows": [
            {"date": "3.4.15", "date_alt": None, "product": "Encepur", "lot": None, "exp": None,
             "legible": "clear", "note": None}]}]}
    monkeypatch.setattr(booklet, "_ollama_chat", chat)
    out = booklet.read(b"\xff\xd8 not decoded")
    assert [e["photo_half"] for e in out["entries"]] == [None]


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def test_the_openai_provider_gives_no_half_even_when_the_model_writes_one(monkeypatch):
    monkeypatch.setenv("BOOKLET_PROVIDER", "openai")
    monkeypatch.setenv("BOOKLET_BASE_URL", "http://127.0.0.1:8000/v1")
    answer = {"person": {}, "rows": [{"side": "right", "cut": "right", "section_heading": "FSME", "date_raw": "3.4.15",
                                      "product_raw": "Encepur", "legible": "clear", "box": [0.5, 0.2, 0.4, 0.05]}]}
    body = json.dumps({"choices": [{"message": {"content": json.dumps(answer)}}]}).encode()
    monkeypatch.setattr(booklet._OPENER, "open", lambda req, timeout=None: _Resp(body))
    out = booklet.read(b"\xff\xd8")
    assert [e["photo_half"] for e in out["entries"]] == [None]
    assert [e["crop"] for e in out["entries"]] == [ZERO]


def test_photo_half_takes_only_the_two_cuts():
    assert booklet._photo_half("left") == LEFT
    assert booklet._photo_half("right") == RIGHT
    for v in (None, "", "middle", 1, ["left"]):
        assert booklet._photo_half(v) is None
