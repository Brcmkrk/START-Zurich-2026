"""Booklet reader: stamped dates with a month word, near spellings of a product, the second read aligned by date and
product, and the reader's note in the request language (synthetic rows only, no pack content)."""
from datetime import date

import pytest

from navigator import booklet
from navigator.booklet import entries_from, parse_date


def row(**kw):
    base = {"side": "left", "section_heading": "Andere Impfungen", "date_raw": "12.03.2024", "date_alt": None,
            "product_raw": "Boostrix", "sticker": False, "lot": None, "expiry_raw": None, "legible": "clear",
            "note": None, "box": None}
    base.update(kw)
    return base


# --- rank 3: stamped dates with a month word ----------------------------------------------------------------------

@pytest.mark.parametrize("raw,birth,want", [
    ("12. MRZ. 2024", None, "2024-03-12"),    # German stamp
    ("22. APR. 2021", None, "2021-04-22"),
    ("02. JUNI 1996", None, "1996-06-02"),
    ("11. NOV. 1996", None, "1996-11-11"),
    ("7.Mai76", None, "1976-05-07"),          # two-digit year: 2076 lies after today
    ("7. Mai 76", date(1950, 1, 1), "1976-05-07"),
    ("5 mars 2019", None, "2019-03-05"),      # French
    ("1er mars 2019", None, "2019-03-01"),
    ("3 août 2020", None, "2020-08-03"),
    ("12. Févr. 2019", None, "2019-02-12"),
    ("12 dic. 2019", None, "2019-12-12"),     # Italian
    ("4 giugno 2018", None, "2018-06-04"),
    ("9 MAG 2017", None, "2017-05-09"),
    ("22 APR 2021", None, "2021-04-22"),      # English
    ("Mar 12, 2024", None, "2024-03-12"),
    ("12-MAR-2024", None, "2024-03-12"),
    ("12/Mar/2024", None, "2024-03-12"),
    ("12 März 2024", None, "2024-03-12"),
    ("12. III. 2024", None, "2024-03-12"),    # Roman numeral month
])
def test_month_word_dates_are_read_as_one_day(raw, birth, want):
    assert parse_date(raw, birth) == ([want], None)


def test_month_word_and_year_only():
    assert parse_date("Mai 2019") == (["2019-05-01"], "only the month and year are written")


@pytest.mark.parametrize("raw", [
    "12 JUI 2020",   # juin or juillet: two months, so no reading
    "12 MA 2020",    # Maerz or Mai
    "28.SSW",        # a pregnancy week, not a date
    "31. FEB. 2020",  # no such day
    "Juni",          # no day and no year
    "12 Xyz 2020",
])
def test_words_that_name_no_single_month_stay_unread(raw):
    assert parse_date(raw) == ([], "the date cannot be read as a date")


def test_number_dates_are_unchanged():
    assert parse_date("19/1.16") == (["2016-01-19", "2016-11-19"], "the date can be read more than one way")
    assert parse_date("3.4.15") == (["2015-04-03"], None)


def test_a_stamped_dose_counts_and_moves_the_booster():
    """The newest dT dose on a stamped line ('12. MRZ. 2024', Boostrix) is a dose, not an unreadable row."""
    (e,) = entries_from([{"rows": [row(section_heading="Tetanus", date_raw="12. MRZ. 2024")]}])["entries"]
    assert (e["counts_for"], e["date"], e["unclear"]) == ("dtp_booster", "2024-03-12", False)


# --- rank 15: near spellings of a product, the second read aligned by date and product -----------------------------

@pytest.mark.parametrize("product,family", [
    ("Shingix*", "herpes_zoster"),
    ("Comimaty", "covid19"),        # 'rn' read as 'm'
    ("RSME-Immun", "tbe"),
    ("Boostix", "dtp_booster"),
    ("Prevenor 20", "pneumococcal"),
])
def test_a_near_spelling_in_a_general_table_is_offered_but_never_sure(product, family):
    """A clean date, a clear hand and a second read that agrees in every character still leave a near spelling
    unclear: it is a guess at the product, which the pharmacist confirms."""
    r = row(product_raw=product)
    (e,) = entries_from([{"rows": [r]}, {"rows": [dict(r)]}])["entries"]
    assert e["counts_for"] == family and e["date"] == "2024-03-12"
    assert e["unclear"] and "product" in e["unclear_reason"] and "reads like" in e["unclear_reason"]
    assert "only the table" not in e["unclear_reason"]  # no table decided it
    assert e["product"].endswith(f"({product})")  # the known name first, the writing in brackets


def test_a_near_spelling_in_the_second_read_is_no_agreement():
    """The first read writes a known product, the second a near spelling of it: that is a disagreement, so the entry
    stays unclear (the second read's spelling does not count as confirming Shingrix)."""
    (e,) = entries_from([{"rows": [row(product_raw="Shingrix")]}, {"rows": [row(product_raw="Shingix*")]}])["entries"]
    assert e["counts_for"] == "herpes_zoster" and e["unclear"] and "second read" in e["unclear_reason"]


@pytest.mark.parametrize("product", [
    "Haemophilus influenzae type b",  # a Hib dose: 'influenzae' is near the generic word, not a brand
    "Booster",                        # a generic word, below the measured similarity
    "Typhoid Tetra",                  # 'Tetra' is too short and too generic to be Tetravac
    "Xyzvac",
])
def test_words_that_are_no_near_spelling_stay_unrecognised(product):
    (e,) = entries_from([{"rows": [row(product_raw=product)]}])["entries"]
    assert e["counts_for"] is None and e["unclear"] and "not recognised" in e["unclear_reason"]


def test_close_names_of_two_vaccines_give_no_guess():
    assert booklet.near_product("Prevnar Bostrix") is None  # pneumococcal and dT: two vaccines, no guess
    assert booklet.near_product("Shingix") == ("shingrix", "herpes_zoster")


def test_in_a_named_table_the_table_still_decides():
    """The near spelling only fills in a general table: in the TBE table 'Ercepur N' stays the table's TBE with the
    existing one-letter rule, unchanged."""
    (e,) = entries_from([{"rows": [row(section_heading="FSME", product_raw="Ercepur N")]}])["entries"]
    assert (e["counts_for"], e["unclear"]) == ("tbe", False)
    (e,) = entries_from([{"rows": [row(section_heading="FSME", product_raw="Shingix")]}])["entries"]
    assert e["counts_for"] == "tbe" and "only the table says" in e["unclear_reason"]


def test_a_second_read_that_names_the_product_fills_in_an_unknown_one():
    """'Pevamar 20' is too far from any product to be a near spelling; the second read of the same line on the same
    day writes 'Prevenar 20'. The vaccine is offered from that read, and the entry stays unclear."""
    a = row(product_raw="Pevamar 20", date_raw="09.11.2023")
    b = row(product_raw="Prevenar 20", date_raw="09.11.2023")
    (e,) = entries_from([{"rows": [a]}, {"rows": [b]}])["entries"]
    assert e["counts_for"] == "pneumococcal" and e["unclear"] and "second read gives the vaccine" in e["unclear_reason"]
    assert "not one the reader knows; only the table" not in e["unclear_reason"]
    assert e["product"] == "Prevenar 20 (Pevamar 20)"


@pytest.mark.parametrize("first,second,vaccine,want", [
    ("Prevenor 20", "Prevenor 20", "pneumococcal", "not_recommended"),  # near spelling of Prevenar 20 (PCV20)
    ("Pevamar 20", "Prevenar 20", "pneumococcal", "not_recommended"),   # vaccine from the second read
    ("Shingix", "Shingix", "herpes_zoster", "catch_up"),                 # one of two doses counts (no dose: due_now)
])
def test_a_confirmed_guess_counts_as_the_product_in_the_engine(first, second, vaccine, want):
    """The pharmacist confirms the check card; the counter sends {vaccine: counts_for, product, booklet, confirmed}.
    The dose then counts as the guessed product: a PCV20 dose ends the pneumococcal recommendation at 70."""
    from navigator.engine import decide
    (e,) = entries_from([{"rows": [row(product_raw=first, date_raw="09.11.2023")]},
                         {"rows": [row(product_raw=second, date_raw="09.11.2023")]}])["entries"]
    assert e["unclear"] and e["counts_for"] == vaccine
    dose = {"vaccine": e["counts_for"], "date": e["date"], "product": e["product"], "source": "booklet", "confirmed": True}
    out = decide({"language": "de", "patient": {"age_years": 70, "canton": "GE", "conditions": [],
                                                 "immunodeficiency": "none", "vaccination_record_available": True,
                                                 "history": [dose]}})
    v = {x["vaccine"]: x for x in out["vaccines"]}[vaccine]
    assert v["status"] == want


def dt(d, product="Boostrix"):
    return row(section_heading="Diphtherie Tetanus", date_raw=d, product_raw=product)


def test_a_line_skipped_by_one_read_does_not_shift_the_other_dates():
    """Read B skipped the first line of the table. Matched by position, every row of A got the date of the row
    above as 'another reading' (7.2.98 for 19.03.2012). Aligned by date and product, each row keeps its own date and
    no alternative from another line."""
    a = [dt("7.2.98"), dt("19.03.2012"), dt("23.08.2020")]
    b = [dt("19.03.2012"), dt("23.08.2020")]
    e1, e2, e3 = entries_from([{"rows": a}, {"rows": b}])["entries"]
    assert e1["unclear"] and "did not find" in e1["unclear_reason"]
    for e, want in ((e2, "2012-03-19"), (e3, "2020-08-23")):
        assert e["date"] == want and e["alternatives"] == []
        assert "another reading" not in (e["unclear_reason"] or "")


def test_lines_below_a_lost_line_stay_unclear_even_when_both_reads_agree():
    """A read that lost a line can give the lines below it a neighbour's date, and the other read can make the same
    mistake: a row below a line only one read has is never sure (measured: cached reads where both reads agreed on a
    wrong date there)."""
    a = [dt("6.9.2004", "Td-pur"), dt("17.04.2017", "Revaxis")]
    b = [dt("1980", "Tetanus"), dt("6.9.2004", "Td-pur"), dt("17.04.2017", "Revaxis")]
    e1, e2 = entries_from([{"rows": a}, {"rows": b}])["entries"]
    assert e1["unclear"] and e2["unclear"] and "shifted" in e1["unclear_reason"]
    assert e1["alternatives"] == [] and e2["alternatives"] == []


def test_lines_above_a_lost_line_can_be_sure():
    a = [dt("19.03.2012"), dt("23.08.2020")]
    b = [dt("19.03.2012"), dt("23.08.2020"), dt("2.2.2024")]
    e1, e2 = entries_from([{"rows": a}, {"rows": b}])["entries"]
    assert (e1["unclear"], e2["unclear"]) == (False, False)


def test_a_misread_digit_on_the_same_line_is_still_offered():
    """The same line read twice with one digit different stays paired, and the other reading is offered."""
    a, b = [dt("21.10.24"), dt("3.4.15")], [dt("21.10.21"), dt("3.4.15")]
    e1, e2 = entries_from([{"rows": a}, {"rows": b}])["entries"]
    assert e1["unclear"] and e1["alternatives"] == ["2021-10-21"]
    assert not e2["unclear"]


def test_a_second_read_with_an_unreadable_date_on_the_same_line_is_a_doubt():
    a, b = [dt("17.04.2017", "Revaxis")], [dt("174.2017", "Revaxis")]
    (e,) = entries_from([{"rows": a}, {"rows": b}])["entries"]
    assert e["unclear"] and "second read gives the date as 174.2017" in e["unclear_reason"]


def test_a_date_from_a_line_with_another_product_is_no_alternative():
    """The partner names another vaccine: that is reported, but its date is not offered as a reading of this one."""
    a = [row(date_raw="12.10.2023", product_raw="Comirnaty")]
    b = [row(date_raw="12.10.2022", product_raw="Boostrix")]
    (e,) = entries_from([{"rows": a}, {"rows": b}])["entries"]
    assert e["unclear"] and "2022-10-12" not in e["alternatives"]


# --- rank 20: the reader's note in the request language -------------------------------------------------------------

@pytest.mark.parametrize("lang,want", [
    ("de", "Im Impfausweis in der Tabelle «Grippe (saisonal)» eingetragen"),
    ("fr", "Inscrit dans le carnet dans le tableau « Grippe (saisonnière) »"),
    ("en", "Written in the booklet's Influenza table"),
])
def test_note_on_a_dose_in_another_table_is_in_the_request_language(monkeypatch, lang, want):
    from navigator import server
    covid = row(section_heading="Grippe", product_raw="Spikevax", date_raw="03.11.25")
    monkeypatch.setattr(booklet, "transcribe", lambda image, mt: [{"rows": [covid]}])
    bnd = b"XBOUNDARY"
    body = (b"--" + bnd + b"\r\nContent-Disposition: form-data; name=\"image\"; filename=\"p.jpg\"\r\n"
            b"Content-Type: image/jpeg\r\n\r\n\xff\xd8\xff\xe0fake\r\n--" + bnd + b"\r\n"
            b"Content-Disposition: form-data; name=\"language\"\r\n\r\n" + lang.encode() + b"\r\n--" + bnd + b"--\r\n")
    code, out = server.handle("POST", "/api/booklet/read", body, "multipart/form-data; boundary=XBOUNDARY")
    assert code == 200
    (e,) = out["entries"]
    assert e["counts_for"] == "covid19" and e["note"].startswith(want)
    assert "—" not in e["note"]


def test_note_without_a_language_is_german_as_in_decide(monkeypatch):
    covid = row(section_heading="Grippe", product_raw="Spikevax", date_raw="03.11.25")
    monkeypatch.setattr(booklet, "transcribe", lambda image, mt: [{"rows": [covid]}])
    (e,) = booklet.read(b"\xff\xd8x")["entries"]
    assert e["note"].startswith("Im Impfausweis")


def test_the_reader_written_note_is_kept_as_written():
    (e,) = entries_from([{"rows": [row(section_heading="Grippe", product_raw="Spikevax", note="recopié")]}],
                        language="de")["entries"]
    assert e["note"] == "recopié"
