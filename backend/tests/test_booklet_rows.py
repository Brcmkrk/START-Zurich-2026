"""Booklet rows the counter routes on their reason: a year written alone and a row struck out (invented rows only)."""
from datetime import date

import pytest

from navigator.booklet import CROSSED, YEAR_ONLY, _cancelled, entries_from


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
                                  "crossed off", "Fehleintrag", "nicht verabreicht", "errore"])
def test_remarks_that_void_the_row_are_read_as_crossed_out(note):
    e = one(row(note=note))
    assert e["unclear"] and e["unclear_reason"].startswith(CROSSED)


STAMPS = ["Cachet du Dr L. Cancellara, Sion", "Stempel Apotheke Biffiger, Visp", "Farmacia Stornetta, Lugano",
          "Cachet du Dr A. Barré", "Signatur Dr. Huber", "Annulla Apotheke", "Dr. Falschlunger",
          "Dr méd. Biffi", "Dr. med. R. Rayer", "Prof. Dr. Storno", "Timbro Farmacia Annulli", "Praxis Strickler",
          "Apotheke Storchen", "Pharmacie Rayé", "Pharmacie Barré, Sion", "Stempel Apotheke Barré, Visp",
          "Cachet Pharmacie Barré", "Rayé Pharmacie", "Barré Apotheke", "Docteur A. Barré", "Dr.Barré",
          "Storno-Apotheke Thun", "Dott. Annullo"]
REMARKS_BY_A_NAME = ["Cachet du Dr A. Barré, annulé", "Dr L. Cancellara: cancelled", "Dr. Huber Storno",
                     "Dr. Huber, falsch eingetragen", "Stempel ungültig", "Stempel Apotheke Muster, storniert",
                     "Pharmacie du Lac, barré", "Apotheke Muster: Fehleintrag", "Dr.Barré, gestrichen"]
REMARK_FORMS = ["durchgestrichen", "ungültig", "Storno", "STORNIERT", "void", "VOID", "annulliert", "annulée",
                "annullato", "cancelled", "canceled", "cancellato", "biffé", "rayée", "BARRÉ", "faux patient",
                "wrong patient", "non administré", "non effectué", "par erreur", "sbagliato", "Irrtum", "Fehler",
                "fehlerhafter Eintrag", "strikethrough", "struck through", "crossed out", "Falscher Eintrag",
                "nicht geimpft"]


@pytest.mark.parametrize("note", STAMPS)
def test_a_stamp_or_doctor_named_like_a_remark_keeps_a_sure_dose(note):
    # a sure, legible row whose note is only a stamp or a name stays a dose: a name is no remark
    e = one(row(date_raw="12.3.19", product_raw="Boostrix Polio", sticker=True, lot="AB12C", note=note))
    assert (e["unclear"], e["unclear_reason"], e["date"]) == (False, None, "2019-03-12")


@pytest.mark.parametrize("note", REMARKS_BY_A_NAME)
def test_a_remark_beside_a_stamp_or_a_name_still_voids_the_row(note):
    e = one(row(date_raw="12.3.19", product_raw="Boostrix Polio", sticker=True, lot="AB12C", note=note))
    assert e["unclear"] and e["unclear_reason"].startswith(CROSSED)


@pytest.mark.parametrize("text", REMARK_FORMS)
def test_every_remark_form_is_still_found(text):
    assert _cancelled(text)


@pytest.mark.parametrize("text", ["Cancellara", "Stornetta", "Biffiger", "Falschlunger", "Cancellieri", "Annulla",
                                  "Barrett", "Barrière", "Fehraltorf", "Storchen", "Strickhof", "Rayer"])
def test_a_word_that_only_begins_like_a_remark_is_none(text):
    assert _cancelled(text) is None


# products, notes and names that must never read as a remark; a bare 'Void' or 'Storno' note is a remark and is left out
ORDINARY = ["Boostrix Polio", "Revaxis", "Td-pur", "Ditanrix", "Infanrix hexa", "Engerix-B 20", "Twinrix 720/20",
            "FSME-Immun CC", "Encepur N", "Shingrix", "Prevenar 13", "Prevenar 20", "Vaxneuvance", "Arexvy", "Abrysvo",
            "Menveo", "MenQuadfi", "Nimenrix", "Comirnaty XBB.1.5", "Spikevax", "Nuvaxovid", "Fluarix Tetra",
            "Influvac Tetra", "Vaxigrip Tetra", "Efluelda", "Stamaril", "Priorix-Tetra", "M-M-RvaxPro", "Varivax",
            "Gardasil 9", "Rabipur", "Havrix 1440", "Vivotif", "Ixiaro", "Dukoral", "Rappel annuel", "Nachimpfung",
            "Auffrischimpfung", "2. Dosis", "Booster", "Rappel", "Impfung gut vertragen", "leichte Rötung",
            "Arzt: Dr. Fehr", "Praxis Strickler", "Annulla Apotheke", "Dr. med. Annuß", "Apotheke Storchen",
            "Storchen-Apotheke Zürich", "Dr. Falschlunger", "Dr. Cancellieri", "Strickhof", "Lot AB12C", "Ch.-B. 7X91",
            "Fehraltorf", "Biffiger Apotheke", "Rayé Pharmacie", "Dr Barré"]


@pytest.mark.parametrize("text", ORDINARY)
def test_ordinary_products_notes_and_names_are_no_remark(text):
    assert _cancelled(text) is None


@pytest.mark.parametrize("text", ["Void", "Storno"])
def test_a_bare_void_or_storno_note_is_a_remark(text):
    assert _cancelled(text)
