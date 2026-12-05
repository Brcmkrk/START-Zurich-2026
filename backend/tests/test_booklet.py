"""Booklet reader: the code that turns a transcription into entries (no model call, synthetic rows only)."""
import json
from datetime import date

import pytest

from navigator import booklet, server
from navigator.booklet import entries_from, parse_date


@pytest.mark.parametrize("raw,birth,dates,clear", [
    ("12.06.21", None, ["2021-06-12"], True),            # a century-old reading is dropped without a birth date
    ("14.5.84", date(1959, 8, 2), ["1984-05-14"], True),
    ("07.09.2004", None, ["2004-09-07"], True),
    ("19/1.16", None, ["2016-01-19", "2016-11-19"], False),  # the slash may be the stroke of a 1
    ("4/1.19", None, ["2019-01-04", "2019-11-04"], False),
    ("1977", None, ["1977-01-01"], False),               # year only
    ("05.68", date(1950, 1, 1), ["1968-05-01"], False),  # month and year only
    ("31.02.20", None, [], False),
    ("?.06.2013", None, [], False),
])
def test_parse_date(raw, birth, dates, clear):
    got, why = parse_date(raw, birth)
    assert got == dates
    assert (why is None) == clear


def row(**kw):
    base = {"side": "left", "section_heading": "Grippe", "date_raw": "21.10.24", "date_alt": None,
            "product_raw": "Vaxigrip Tetra", "sticker": False, "lot": None, "expiry_raw": None,
            "legible": "clear", "note": None, "box": [0.1, 0.2, 0.3, 0.05]}
    base.update(kw)
    return base


def test_clear_entry_and_product_over_heading():
    out = entries_from([{"rows": [row(), row(product_raw="Spikevax LP.8.1", date_raw="03.11.25")]}])
    a, b = out["entries"]
    assert (a["counts_for"], a["date"], a["unclear"]) == ("influenza", "2024-10-21", False)
    assert b["counts_for"] == "covid19" and b["note"]  # a COVID dose written on the influenza page says so


def test_two_reads_disagreeing_make_the_entry_unclear():
    out = entries_from([{"rows": [row()]}, {"rows": [row(date_raw="21.10.21")]}])
    e = out["entries"][0]
    assert e["unclear"] and "2021-10-21" in e["alternatives"]


def test_model_doubt_expiry_and_future_dates_are_unclear():
    rows = [row(legible="uncertain"), row(date_raw="01.01.2027"),
            row(section_heading="FSME", product_raw="FSME-Immun", date_raw="3.4.17", expiry_raw="08.2016")]
    e1, e2, e3 = entries_from([{"rows": rows}])["entries"]
    assert e1["unclear"] and e2["unclear"] and e3["unclear"]
    assert "expiry" in e3["unclear_reason"]


def test_unknown_vaccine_is_unclear():
    e = entries_from([{"rows": [row(section_heading="Andere Impfungen", product_raw="Xyzvac")]}])["entries"][0]
    assert e["vaccine"] is None and e["unclear"]


def test_server_reads_multipart(monkeypatch):
    monkeypatch.setattr(booklet, "transcribe", lambda image, mt: [{"rows": [row()]}])
    b = b"XBOUNDARY"
    body = (b"--" + b + b"\r\nContent-Disposition: form-data; name=\"image\"; filename=\"p.jpg\"\r\n"
            b"Content-Type: image/jpeg\r\n\r\n\xff\xd8\xff\xe0fake\r\n--" + b + b"\r\n"
            b"Content-Disposition: form-data; name=\"language\"\r\n\r\nde\r\n--" + b + b"--\r\n")
    code, out = server.handle("POST", "/api/booklet/read", body, "multipart/form-data; boundary=XBOUNDARY")
    assert code == 200 and out["entries"][0]["date"] == "2024-10-21"
    code, out = server.handle("POST", "/api/booklet/read", b"{}", "application/json")
    assert code == 422


def test_server_reader_failure_is_502(monkeypatch):
    def boom(image, mt):
        raise RuntimeError("no credentials")
    monkeypatch.setattr(booklet, "transcribe", boom)
    import base64
    code, out = server.handle("POST", "/api/booklet/read",
                              json.dumps({"image_base64": base64.b64encode(b"\xff\xd8x").decode()}).encode(), "application/json")
    assert code == 502 and out["error"]["code"] == "reader_unavailable"


DTP_TABLE = "Diphtherie / Tetanus / Pertussis / Poliomyelitis"


@pytest.mark.parametrize("product, heading, counts_for", [
    ("DiTePar + Polio", DTP_TABLE, "dtp_booster"),   # misspelled combination in the tetanus table
    ("dTPa-IPV", DTP_TABLE, "dtp_booster"),
    ("dTp-Polio", DTP_TABLE, "dtp_booster"),
    ("IPV", DTP_TABLE, "other"),                      # polio alone stays outside the eight
    ("Polio", DTP_TABLE, "other"),
    ("DiTePar + Polio", "Masern / Mumps / Röteln", "other"),  # the table must agree
])
def test_misspelled_combination_in_the_tetanus_table(product, heading, counts_for):
    assert booklet._vaccine({"product_raw": product, "section_heading": heading})[1] == counts_for
