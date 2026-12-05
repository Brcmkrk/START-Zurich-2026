"""Bora's real-photo findings on #82: a sticker copied whole into the product, and a read that loops for minutes."""
import io
import json

import pytest

from navigator import booklet


def _row(product, **kw):
    return {"side": "left", "section_heading": "Weitere Impfungen", "date_raw": "12.3.2024", "date_alt": None,
            "product_raw": product, "sticker": False, "lot": None, "expiry_raw": None, "legible": "clear",
            "note": None, "box": None, **kw}


def test_a_whole_sticker_in_the_product_gives_the_name_lot_and_expiry():
    r = booklet._sticker(_row("MenQuadfi\nMeningokokken ACWY\nLot: U7A12B\nEXP: 2027-03"))
    assert r["product_raw"] == "MenQuadfi"
    assert (r["lot"], r["expiry_raw"], r["sticker"]) == ("U7A12B", "2027-03", True)
    assert r["product_text"].startswith("MenQuadfi\n")


def test_the_known_line_wins_over_an_unknown_first_line():
    r = booklet._sticker(_row("Impfstoff gegen Gürtelrose\nShingrix\nLot: X1"))
    assert r["product_raw"] == "Shingrix"


def test_lot_and_expiry_on_the_name_line_are_split_off():
    r = booklet._sticker(_row("Boostrix Lot: AC52B EXP: 05/2027"))
    assert (r["product_raw"], r["lot"], r["expiry_raw"]) == ("Boostrix", "AC52B", "05/2027")


def test_a_lot_the_reader_already_gave_is_kept():
    r = booklet._sticker(_row("Boostrix\nLot: OTHER", lot="AC52B"))
    assert (r["product_raw"], r["lot"]) == ("Boostrix", "AC52B")


def test_a_one_line_product_is_left_alone():
    row = _row("Grippeimpfung")
    assert booklet._sticker(row) is row


def test_the_whole_sticker_entry_counts_for_its_vaccine():
    rows = [_row("MenQuadfi\nMeningokokken ACWY\nLot: U7A12B\nEXP: 2027-03")]
    out = booklet.entries_from([{"person": {}, "rows": rows}])
    e = out["entries"][0]
    assert e["counts_for"] == "meningococcal_acwy"
    assert e["product"] == "MenQuadfi"
    assert e["lot"] == "U7A12B"
    assert "not recognised" not in (e["unclear_reason"] or "")


class _Stream(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def _lines(chunks, done_reason="stop", done=True):
    out = [json.dumps({"message": {"content": c}, "done": False}) for c in chunks]
    if done:
        out.append(json.dumps({"message": {"content": ""}, "done": True, "done_reason": done_reason}))
    return _Stream(("\n".join(out) + "\n").encode())


def _answer(n):
    rows = [{"date": f"{d}.3.20", "date_alt": None, "product": "Boostrix", "lot": None, "exp": None,
             "legible": "clear", "note": None} for d in range(1, n + 1)]
    return json.dumps({"person": {}, "tables": [{"heading": "Tetanus", "rows": rows}]})


def test_a_streamed_answer_is_joined(monkeypatch):
    text = _answer(7)
    monkeypatch.setattr(booklet, "_open", lambda req, timeout: _lines([text[i:i + 9] for i in range(0, len(text), 9)]))
    out = booklet._ollama_chat("gemma4:e4b", b"img", True)
    assert len(out["tables"][0]["rows"]) == 7


def test_a_read_that_repeats_itself_is_stopped_before_the_cap(monkeypatch):
    row = '{"date": "?", "date_alt": null, "product": "Boostrix", "lot": null, "exp": null, "legible": "uncertain", "note": null}, '
    head = '{"person": {}, "tables": [{"heading": "Tetanus", "rows": ['
    seen = []

    def chunks():
        yield head
        for _ in range(10_000):  # never ends on its own
            seen.append(1)
            yield row

    class Loop(_Stream):
        def __iter__(self):
            for c in chunks():
                yield (json.dumps({"message": {"content": c}, "done": False}) + "\n").encode()

    monkeypatch.setattr(booklet, "_open", lambda req, timeout: Loop())
    with pytest.raises(ValueError, match="repeated itself"):
        booklet._ollama_chat("qwen3-vl:4b-instruct", b"img", True)
    assert len(seen) < 20  # stopped within a few rows past a full table


def test_a_read_past_the_time_limit_is_stopped(monkeypatch):
    clock = iter(range(0, 10_000, 100))
    monkeypatch.setattr(booklet.time, "monotonic", lambda: next(clock))
    monkeypatch.setenv("BOOKLET_TIMEOUT", "250")
    text = _answer(7)
    monkeypatch.setattr(booklet, "_open", lambda req, timeout: _lines([text[i:i + 9] for i in range(0, len(text), 9)]))
    with pytest.raises(TimeoutError):
        booklet._ollama_chat("gemma4:e4b", b"img", True)


def test_a_read_cut_at_the_cap_fails(monkeypatch):
    monkeypatch.setattr(booklet, "_open", lambda req, timeout: _lines(['{"person": {}, "tables": [{"head'], "length"))
    with pytest.raises(ValueError, match="cut off"):
        booklet._ollama_chat("gemma4:e4b", b"img", True)


def test_real_rows_that_differ_only_in_the_date_are_no_loop():
    rows = "".join(f'{{"date": "{d}.3.20", "product": "Boostrix", "legible": "clear", "note": null}}, ' for d in range(1, 31))
    assert not booklet._repeating(rows)
    assert booklet._repeating(rows + '{"date": "?", "product": "Boostrix", "legible": "clear", "note": null}, ' * 16)


def _cycle_caught_after(k):
    """Characters written before a loop through k different rows is stopped (None: never)."""
    rows = [f'{{"date": "?", "date_alt": null, "product": "Product{i}", "lot": null, "exp": null, "legible": "illegible", '
            f'"note": null}}, ' for i in range(k)]
    text = '{"person": {}, "tables": [{"heading": "X", "rows": ['
    for n in range(400):
        text += rows[n % k]
        if booklet._repeating(text):
            return len(text)
    return None


def test_a_loop_through_several_rows_is_stopped_well_below_the_cap():
    # The cap is 2,200 tokens, about 7,000 characters of this schema. A cycle of up to 10 rows must stop before it.
    for k in (1, 2, 3, 5, 6, 10):
        at = _cycle_caught_after(k)
        assert at is not None and at < 5000, (k, at)


def test_a_table_of_identical_illegible_rows_is_no_loop():
    # Codex's reproduction of #103: four illegible doses of one product on one date are a plausible page, and a
    # full table of them (the largest printed table in the data pack, new booklets included, has 10 filled lines)
    # must not be stopped either.
    row = '{"date": "?", "date_alt": null, "product": "Boostrix", "lot": null, "exp": null, "legible": "illegible", "note": null}, '
    head = '{"person": {}, "tables": [{"heading": "Tetanus", "rows": ['
    for n in (4, 7, 11):
        assert not booklet._repeating(head + row * n), n


def test_a_pretty_printed_answer_in_one_piece_is_read(monkeypatch):
    text = _answer(3)
    whole = json.dumps({"message": {"content": text}, "done": True, "done_reason": "stop"}, indent=2)
    monkeypatch.setattr(booklet, "_open", lambda req, timeout: _Stream(whole.encode()))
    out = booklet._ollama_chat("gemma4:e4b", b"img", True)
    assert len(out["tables"][0]["rows"]) == 3


def test_a_pretty_printed_answer_cut_at_the_cap_fails(monkeypatch):
    whole = json.dumps({"message": {"content": '{"person": {}, "tab'}, "done": True, "done_reason": "length"}, indent=2)
    monkeypatch.setattr(booklet, "_open", lambda req, timeout: _Stream(whole.encode()))
    with pytest.raises(ValueError, match="cut off"):
        booklet._ollama_chat("gemma4:e4b", b"img", True)


def test_the_openai_path_drops_model_boxes(monkeypatch):
    content = json.dumps({"person": {}, "rows": [_row("Boostrix", box=[0.1, 0.2, 0.9, 0.3])]})
    resp = _Stream(json.dumps({"choices": [{"message": {"content": content}}]}).encode())
    monkeypatch.setenv("BOOKLET_BASE_URL", "http://127.0.0.1:8080/v1")
    monkeypatch.setattr(booklet, "_open", lambda req, timeout: resp)
    out = booklet._openai_read("local", b"img", "image/jpeg")
    assert out["rows"][0]["box"] is None
