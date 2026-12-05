"""Questions the eight vaccines do not answer (/api/ask with decision null): the answer names what was asked and where
to check it. A vaccine the Swiss plan covers points to its chapter and page of D01 (DE and FR share page numbers); a
travel vaccine or a trip abroad points to a travel-medicine consultation (D01 3.3 a, p38: travel recommendations are
published by the EKRM and are not in the plan); anything else to a doctor. Medicines, after-care and Liechtenstein get
a plain 'not in this tool' with the place to check, never the eight-vaccine screen."""
import pytest

from navigator import quotes
from navigator.ask import OOS_POINTER, ask
from navigator.i18n import T


def _ask(q, table, lang=None, **extra):
    req = {"question": q, **extra}
    if lang:
        req["language"] = lang
    return ask(req, table)


@pytest.mark.parametrize("q,lang,where", [
    ("Frau, 24 Jahre, Basel, möchte die HPV-Impfung.", "de", "Kapitel 1.4 b, Seite 14"),
    ("Femme de 24 ans, Bâle, veut le vaccin HPV.", "fr", "chapitre 1.4 b, page 14"),
    ("Woman, 24, Basel, wants the HPV vaccine.", "en", "chapter 1.4 b, page 14"),
])
def test_plan_vaccine_points_to_its_chapter_and_page(synth_table, q, lang, where):
    r = _ask(q, synth_table, lang)
    assert r["decision"] is None and r["missing"] == []
    item = r["read"]["out_of_scope"][0]
    assert item["vaccine"] == "hpv" and isinstance(item["words"], str)
    assert item["pointer"]["kind"] == "plan"
    cite = item["pointer"]["citations"][0]
    assert (cite["doc_id"], cite["page"], cite["section"]) == ("D01", 14, "1.4 b")
    assert where in r["answer"] and "HPV" in r["answer"]


@pytest.mark.parametrize("q,vaccine,pages", [
    ("Mann 35, Bern, Masern-Impfung nachholen?", "mmr", [16]),
    ("Femme 45 ans, Genève, vaccin contre la varicelle ?", "varicella", [16, 31]),
    ("Frau 50, Zug, Hepatitis-B-Impfung?", "hepatitis", [22, 23]),
    ("Man 30, Zurich, rabies vaccine?", "rabies", [30]),
])
def test_each_plan_vaccine_has_its_own_pages(synth_table, q, vaccine, pages):
    r = _ask(q, synth_table)
    item = next(o for o in r["read"]["out_of_scope"] if o["vaccine"] == vaccine)
    assert [c["page"] for c in item["pointer"]["citations"]] == pages
    for p in pages:
        assert f" {p})" in r["answer"] or f" {p};" in r["answer"]


@pytest.mark.parametrize("q,lang", [
    ("Frau 30, Zürich, Gelbfieber-Impfung für eine Reise nach Brasilien?", "de"),
    ("Femme 30 ans, Zurich, vaccin contre la fièvre jaune avant un voyage au Brésil ?", "fr"),
])
def test_travel_vaccine_points_to_travel_medicine(synth_table, q, lang):
    r = _ask(q, synth_table, lang)
    assert r["decision"] is None
    kinds = [o["pointer"]["kind"] for o in r["read"]["out_of_scope"]]
    assert kinds == ["travel"], "one travel pointer, not a second one for the trip"
    assert "www.healthytravel.ch" in r["answer"]
    assert r["read"]["out_of_scope"][0]["pointer"]["citations"][0]["page"] == 38


def test_other_vaccine_points_to_a_doctor(synth_table):
    r = _ask("Mann 40, Zürich, Mpox-Impfung?", synth_table, "de")
    assert r["read"]["out_of_scope"][0]["pointer"] == {"kind": "doctor", "citations": []}
    assert "Ärztin oder den Arzt" in r["answer"]


@pytest.mark.parametrize("q,lang", [
    ("Ein Mann (33) aus Basel fliegt im März nach Vietnam: welche Impfungen soll er machen?", "de"),
    ("Homme de 33 ans de Bâle qui part au Vietnam en mars : quels vaccins faire ?", "fr"),
    ("A 33-year-old man from Basel is flying to Vietnam in March. Which vaccines should he get?", "en"),
])
def test_trip_abroad_is_not_the_eight_vaccine_screen(synth_table, q, lang):
    r = _ask(q, synth_table, lang)
    assert r["decision"] is None
    item = r["read"]["out_of_scope"][0]
    assert item["vaccine"] == "travel_vaccines" and "viet" in item["words"].lower()
    assert "www.healthytravel.ch" in r["answer"]


def test_named_vaccine_before_a_trip_keeps_its_answer_and_adds_the_travel_pointer(synth_table):
    r = _ask("Mann 40, Bern, FSME-Impfung vor der Reise nach Österreich?", synth_table, "de")
    assert [v["vaccine"] for v in r["decision"]["vaccines"]] == ["tbe"]
    assert "www.healthytravel.ch" in r["answer"]


@pytest.mark.parametrize("q", ["Frau 70, Basel, Ferien in Zermatt, Grippeimpfung?",
                               "Femme 70 ans, Bâle, vacances à Montreux, vaccin grippe ?",
                               "Mann 70, Basel, keine Reise geplant, Grippeimpfung?"])
def test_a_swiss_holiday_or_no_trip_is_no_travel_item(synth_table, q):
    r = _ask(q, synth_table)
    assert r["read"]["out_of_scope"] == []
    assert r["decision"] is not None


@pytest.mark.parametrize("q,lang", [
    ("Wie hoch ist die Ibuprofen-Dosierung für eine Patientin von 68 Jahren aus Luzern?", "de"),
    ("Quelle posologie d'ibuprofène pour une patiente de 68 ans de Lucerne ?", "fr"),
])
def test_medicine_question_is_not_a_vaccination_answer(synth_table, q, lang):
    r = _ask(q, synth_table, lang)
    assert r["decision"] is None and r["read"]["off_topic"]["kind"] == "not_vaccination"
    assert r["answer"] == T["ask_not_vaccination"][0 if lang == "de" else 1]


@pytest.mark.parametrize("q,lang", [
    ("Frau 64 aus Thun: darf sie nach der Grippeimpfung Sport treiben?", "de"),
    ("Femme de 64 ans, Thoune : peut-elle faire du sport après le vaccin grippe ?", "fr"),
])
def test_after_care_alone_is_not_the_eligibility_verdict(synth_table, q, lang):
    r = _ask(q, synth_table, lang)
    assert r["decision"] is None and r["read"]["off_topic"]["kind"] == "aftercare"
    assert r["answer"].startswith(T["ask_aftercare"][0 if lang == "de" else 1])


def test_after_care_beside_an_eligibility_question_adds_a_line(synth_table):
    r = _ask("Mann 70, Basel, Grippeimpfung heute fällig? Und welche Nebenwirkungen gibt es?", synth_table, "de")
    assert r["decision"] is not None
    assert T["ask_aftercare"][0] in r["answer"]


@pytest.mark.parametrize("q,lang", [("Frau, 66, wohnt in Schaan in Liechtenstein, möchte die Grippeimpfung.", "de"),
                                    ("Femme de 66 ans, Schaan (FL), vaccin contre la grippe ?", "fr")])
def test_liechtenstein_says_the_table_covers_the_26_cantons(synth_table, q, lang):
    # missing is empty: with missing ['canton'] the counter shows only the canton picker and hides this answer (the
    # answer itself asks for the pharmacy's Swiss canton)
    r = _ask(q, synth_table, lang)
    assert r["decision"] is None and r["missing"] == []
    assert "26" in r["answer"] and r["read"]["outside_switzerland"]


def test_pointer_quotes_are_verbatim_on_their_page():
    cites = {c for _, cs in OOS_POINTER.values() for c in cs}
    assert cites
    if quotes.pages("D01") is None:
        # without pdftotext or the data pack the checker returns 'skipped' for every quote: report a skip, not a pass
        pytest.skip("no source text (pdftotext or DATAPACK_DIR missing)")
    for c in cites:
        ok, why = quotes.check(c)
        assert ok, (c.page, c.quote, why)


def test_new_texts_have_three_languages_and_no_em_dash():
    for key in ("ask_oos_plan", "ask_oos_where", "ask_oos_travel", "ask_oos_doctor", "ask_not_vaccination",
                "ask_aftercare", "ask_liechtenstein"):
        assert len(T[key]) == 3 and all(s and "—" not in s for s in T[key])
