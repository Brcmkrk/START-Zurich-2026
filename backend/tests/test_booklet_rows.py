"""Booklet rows the counter routes on their reason: a year written alone and a row struck out (invented rows only)."""
from datetime import date

import pytest

from navigator.booklet import CROSSED, YEAR_ONLY, entries_from


def row(**kw):
    base = {"side": "right", "section_heading": "Diphtherie · Tetanus", "date_raw": "14.3.11", "date_alt": None,
            "product_raw": "Td-pur", "sticker": False, "lot": None, "expiry_raw": None, "legible": "clear",
            "note": None, "box": None}
    base.update(kw)
    return base


def one(r, birth=None):
    return entries_from([{"rows": [r]}], birth)["entries"][0]


def test_reason_words_the_counter_routes_on():
    # frontend/src/features/counter/model.ts matches these words exactly
    assert YEAR_ONLY == "only the year is written"
    assert CROSSED == "the row may be crossed out or entered by mistake"
    e = one(row(date_raw="1981"))
    assert (e["date"], e["unclear_reason"], e["alternatives"]) == ("1981-01-01", YEAR_ONLY, [])
    e = one(row(product_raw="Fluarix", section_heading="Grippe", date_raw="2.11.19", note="falsche Person eingetragen"))
    assert e["unclear_reason"] == f"{CROSSED} ('falsch' is written next to it)"


def test_year_only_in_the_birth_year_has_no_second_doubt():
    # born in May 1981: '1981' is still a day of that year from the birth on, never 'before the birth date'
    e = one(row(date_raw="1981"), birth=date(1981, 5, 20))
    assert e["unclear_reason"] == YEAR_ONLY
    # born 1 Jan: the first day of the year is the birth date, which a year alone never claims
    assert one(row(date_raw="1981"), birth=date(1981, 1, 1))["unclear_reason"] == YEAR_ONLY


def test_year_only_wholly_before_the_birth_is_still_implausible():
    e = one(row(date_raw="1979"), birth=date(1981, 5, 20))
    assert "the date lies before the birth date" in e["unclear_reason"]


def test_full_date_before_or_on_the_birth_date_keeps_its_doubt():
    assert "before the birth date" in one(row(date_raw="3.4.81"), birth=date(1981, 5, 20))["unclear_reason"]
    assert "is the birth date" in one(row(date_raw="20.5.81"), birth=date(1981, 5, 20))["unclear_reason"]


@pytest.mark.parametrize("kw", [
    {"product_raw": "Boostrix Polio", "lot": "FALS4471", "note": None},
    {"product_raw": "Fluarix Tetra", "section_heading": "Grippe", "lot": "AFLUA123BB"},
    {"product_raw": "Encepur N", "section_heading": "FSME", "note": "Auffrischung nach 3 Jahren"},
    {"product_raw": "Revaxis", "note": "recopié du carnet précédent"},
    {"product_raw": "Comirnaty", "section_heading": "COVID-19", "note": "Stempel Apotheke Bahnhof"},
    {"product_raw": "Barrière Td", "note": None},
    {"product_raw": "Shingrix", "section_heading": "Herpes zoster", "note": "2. Dosis"},
])
def test_ordinary_rows_are_not_read_as_crossed_out(kw):
    e = one(row(**kw))
    assert CROSSED not in (e["unclear_reason"] or "")


@pytest.mark.parametrize("note", ["falsche Person", "irrtümlich eingetragen", "storniert", "annulé", "barré",
                                  "crossed out", "Fehleintrag", "nicht verabreicht", "errore"])
def test_remarks_that_void_the_row_are_read_as_crossed_out(note):
    e = one(row(note=note))
    assert e["unclear"] and e["unclear_reason"].startswith(CROSSED)
