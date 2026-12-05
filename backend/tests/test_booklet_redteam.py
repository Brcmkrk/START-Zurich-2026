"""Booklet reader: rows a faithful transcription gives that the table alone must not decide (no model call, synthetic
rows and invented people only)."""
import pytest

from navigator.booklet import entries_from, heading_vaccine

DTP_HIB = "Diphtérie · Tétanos · Polio · Haemophilus influenzae b"


def row(heading, date_raw, product, side="right", note=None):
    return {"side": side, "section_heading": heading, "date_raw": date_raw, "date_alt": None, "product_raw": product,
            "sticker": False, "lot": None, "expiry_raw": None, "legible": "clear", "note": note, "box": None}


def one(rows, person=None):
    return entries_from([{"person": person or {}, "rows": rows}])["entries"]


def test_hib_heading_is_not_influenza():
    assert heading_vaccine(DTP_HIB) == "dtp_booster"
    assert heading_vaccine("Grippe (Influenza)") == heading_vaccine("Grippe saisonnière (influenza)") == "influenza"


@pytest.mark.parametrize("heading,product", [
    (DTP_HIB, "Dultavax®"),                                   # a brand the product list does not know
    ("Frühsommer-Meningoenzephalitis (FSME)", "IXCHIQ®"),     # a travel vaccine stuck in the FSME table
    ("Grippe (Influenza)", "Zeckenimpfung"),                  # a TBE dose written in the influenza table
    ("Grippe (Influenza)", "Efluelda + Comirnaty"),           # two vaccines in one row
])
def test_unknown_product_is_not_decided_by_the_table(heading, product):
    (e,) = one([row(heading, "12.4.25", product)])
    assert e["unclear"]


@pytest.mark.parametrize("heading,product,family", [
    ("Diphtherie · Tetanus · Pertussis · Poliomyelitis", "Infantix hexa", "dtp_booster"),  # misspelt known product
    ("Grippe (Influenza)", "Grippeimpfung", "influenza"),
    (DTP_HIB, "Di-Te-Polio", "dtp_booster"),
])
def test_table_still_decides_a_near_or_generic_name(heading, product, family):
    (e,) = one([row(heading, "12.4.25", product)])
    assert (e["counts_for"], e["unclear"]) == (family, False)


def test_bracketed_brand_and_ditto():
    a, b, c = one([row("Pneumokokken", "3.11.19", "Pneumokokken (Pneumovax 23)"), row("Pneumokokken", "14.11.24", "dito"),
                   row("Herpes zoster (Gürtelrose)", "2.6.17", "Zoster-Lebendimpfstoff (Zostavax)", side="left")])
    assert (a["counts_for"], b["counts_for"], c["counts_for"]) == ("ppv23", "ppv23", "zoster_live")


def test_birth_date_in_a_row_is_not_a_dose():
    (e,) = one([row(DTP_HIB, "3.4.68", "naissance")], person={"birth_date_raw": "03.04.1968"})
    assert e["unclear"] and "birth date" in e["unclear_reason"]


def test_slash_date_among_dotted_dates_keeps_both_orders():
    a, b = one([row("Autres vaccinations", "11/02/2016", "Tdap (Adacel)"), row("Autres vaccinations", "4.3.19", "Twinrix")])
    assert a["unclear"] and {a["date"], *a["alternatives"]} == {"2016-02-11", "2016-11-02"}
    assert not b["unclear"]
    (c,) = one([row("Autres vaccinations", "11/02/2016", "Tdap", note="CVS Pharmacy, Austin, TX 78701")])
    assert c["unclear"] and "2016-11-02" in c["alternatives"]


def test_a_full_page_fits_the_output_cap(monkeypatch):
    """A page filled to the schema's row bound must fit the reader's token cap, or the whole photo fails to read."""
    import io
    import json

    from navigator import booklet

    sent = []

    class Resp(io.BytesIO):
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def fake_open(req, timeout):
        sent.append(json.loads(req.data))
        rows = [{"date": f"{d}.3.20", "date_alt": None, "product": "Boostrix", "lot": None, "exp": None,
                 "legible": "clear", "note": None} for d in range(1, booklet.PAGE_ROWS + 1)]
        content = json.dumps({"person": {}, "tables": [{"heading": "Tetanus", "rows": rows}]})
        return Resp(json.dumps({"message": {"content": content}, "done_reason": "stop"}).encode())

    for k in ("BOOKLET_NUM_PREDICT", "BOOKLET_NUM_CTX"):
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setattr(booklet, "_open", fake_open)
    for page in (True, False):
        out = booklet._ollama_chat("gemma4:e4b", b"img", page)
        opts = sent[-1]["options"]
        assert len(out["tables"][0]["rows"]) == booklet.PAGE_ROWS
        assert opts["num_predict"] >= booklet.PAGE_ROWS * booklet.ROW_TOKENS * (1 if page else 2)
        assert opts["num_ctx"] >= opts["num_predict"] + 3072
        assert sent[-1]["format"]["properties"]["tables"]["items"]["properties"]["rows"]["maxItems"] == booklet.PAGE_ROWS
