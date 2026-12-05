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
