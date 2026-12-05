"""Off-topic reading must never cost a vaccination verdict. A question about something other than the eight vaccines
(a medicine, a symptom, contraception, what to do after a vaccination) gets the plain 'not in this tool' answer, but
only when nothing in the question asks about a vaccine; a vaccine named outside the after-care words keeps its verdict
and gets the after-care line beside it. A stated or negated mention of side effects ('Nebenwirkungen bisher keine') is
a fact, not a question, and changes nothing."""
import pytest

from navigator.ask import ask
from navigator.i18n import T

LI = {"de": 0, "fr": 1, "en": 2}


def _ask(q, table, lang):
    return ask({"question": q, "language": lang}, table)


@pytest.mark.parametrize("q,lang", [
    ("Frau 70, Zürich, Grippeimpfung? Nebenwirkungen?", "de"),
    ("Femme 70 ans, Genève, vaccin grippe ? Effets secondaires ?", "fr"),
    ("Woman 70, Zurich, flu shot? Side effects?", "en"),
    ("Mann 70, Zürich, Grippe? Hat er nach der letzten Impfung Fieber bekommen, Nebenwirkung?", "de"),
    ("Homme 70 ans, Genève, grippe ? Il a eu de la fièvre après le dernier vaccin, effet secondaire ?", "fr"),
])
def test_a_vaccine_question_with_side_effects_keeps_its_verdict_and_adds_the_line(synth_table, q, lang):
    r = _ask(q, synth_table, lang)
    assert r["decision"] is not None, r["answer"]
    assert [v["vaccine"] for v in r["decision"]["vaccines"]] == ["influenza"]
    assert r["read"]["off_topic"]["kind"] == "aftercare" and not r["read"]["off_topic"]["only"]
    assert T["ask_aftercare"][LI[lang]] in r["answer"]


@pytest.mark.parametrize("q,lang", [
    ("Frau 70 aus Zürich, Grippe. Sie hat Rheuma und nimmt Methotrexat. Nebenwirkungen bisher keine.", "de"),
    ("Femme de 70 ans, Zurich, grippe. Elle a une polyarthrite et prend du méthotrexate. Pas d'effets secondaires jusqu'ici.", "fr"),
    ("Woman, 70, Zurich, flu. She has rheumatoid arthritis and takes methotrexate. No side effects so far.", "en"),
])
def test_a_negated_side_effect_mention_keeps_the_doctor_referral(synth_table, q, lang):
    r = _ask(q, synth_table, lang)
    assert r["read"]["off_topic"] is None
    flu = r["decision"]["vaccines"][0]
    assert flu["vaccine"] == "influenza" and flu["status"] == "doctor_needed"
    assert T["ask_aftercare"][LI[lang]] not in r["answer"]


@pytest.mark.parametrize("q,lang", [
    ("Mann 70, Zürich, Grippeimpfung fällig? Und darf er danach Sport machen?", "de"),
    ("Mann 70, Zürich, Grippeimpfung heute, darf er danach duschen?", "de"),
    ("Frau 75, Zürich, Grippeimpfung, darf sie danach Alkohol trinken?", "de"),
    ("Homme 70 ans, Genève, vaccin grippe, peut-il boire de l alcool ensuite ?", "fr"),
    ("Homme 70 ans, Genève, vaccin grippe aujourd'hui, peut-il faire du sport ensuite ?", "fr"),
    ("Man 70, Geneva, flu shot today, can he go to the sauna afterwards?", "en"),
])
def test_after_care_with_danach_or_ensuite_adds_the_line_beside_the_verdict(synth_table, q, lang):
    r = _ask(q, synth_table, lang)
    assert r["read"]["off_topic"] and r["read"]["off_topic"]["kind"] == "aftercare", r["read"]["off_topic"]
    assert r["decision"] is not None and [v["vaccine"] for v in r["decision"]["vaccines"]] == ["influenza"]
    assert T["ask_aftercare"][LI[lang]] in r["answer"]


def test_after_care_alone_with_danach_is_the_after_care_answer(synth_table):
    r = _ask("Mann 70, Zürich, er wurde heute gegen Grippe geimpft. Darf er danach in die Sauna?", synth_table, "de")
    assert r["read"]["off_topic"]["kind"] == "aftercare"
    assert T["ask_aftercare"][0] in r["answer"]


@pytest.mark.parametrize("q,lang", [
    ("Frau 30, Zürich, Kopfschmerzen, was tun?", "de"),
    ("Frau 30, Zürich, hat Fieber, was soll sie nehmen?", "de"),
    ("Femme 30 ans, Genève, a de la fièvre, que prendre ?", "fr"),
    ("Mann 50, Bern, Blutdruck zu hoch, welches Medikament?", "de"),
    ("Frau 30, Zürich, Pille danach?", "de"),
    ("Femme 25 ans, Lausanne, pilule du lendemain ?", "fr"),
    ("Woman 30, Zurich, headache, what should she take?", "en"),
    ("Homme 50 ans, Berne, tension trop haute, quel médicament ?", "fr"),
    ("Mann 70, Zürich, welches Medikament gegen Grippe?", "de"),
    ("Mann 70, Zürich, was soll er gegen Grippe nehmen?", "de"),
    ("Homme 70 ans, Genève, que prendre contre la grippe ?", "fr"),
    ("Homme 70 ans, Genève, quel médicament contre la grippe ?", "fr"),
    ("Man 70, Zurich, which medicine for the flu?", "en"),
])
def test_a_medicine_or_symptom_question_is_not_the_eight_vaccine_screen(synth_table, q, lang):
    r = _ask(q, synth_table, lang)
    assert r["decision"] is None, [v["vaccine"] for v in r["decision"]["vaccines"]]
    assert r["read"]["off_topic"]["kind"] == "not_vaccination"
    assert r["answer"] == T["ask_not_vaccination"][LI[lang]]
    assert r["missing"] == []


@pytest.mark.parametrize("q,lang,n", [
    ("Frau 70, Zürich", "de", 8),
    ("Frau 70, Zürich, was braucht sie?", "de", 8),
    ("Femme 70 ans, Genève, de quoi a-t-elle besoin ?", "fr", 8),
    ("Frau 70, Zürich, nimmt Medikamente gegen Bluthochdruck, Grippe?", "de", 1),
    ("Mann 70, Zürich, Grippeimpfung, welches Medikament darf er danach nehmen?", "de", 1),
    ("Frau 70, Zürich, nimmt Methotrexat. Welche Impfungen braucht sie?", "de", 8),
    ("Frau 70, Zürich, Grippe? Was tun?", "de", 1),
])
def test_a_vaccination_question_with_medicine_words_keeps_the_screen(synth_table, q, lang, n):
    r = _ask(q, synth_table, lang)
    assert r["decision"] is not None, r["answer"]
    assert len(r["decision"]["vaccines"]) == n
    assert not (r["read"]["off_topic"] or {}).get("kind") == "not_vaccination"


@pytest.mark.parametrize("q,lang", [
    ("70-jähriger Mann aus Vaduz, Liechtenstein, Grippeimpfung?", "de"),
    ("Homme de 70 ans de Vaduz, Liechtenstein, vaccin grippe ?", "fr"),
    ("Man, 70, from Vaduz, Liechtenstein, flu shot?", "en"),
])
def test_liechtenstein_answer_is_not_hidden_behind_a_canton_request(synth_table, q, lang):
    # The counter treats missing ['canton'] as a canton request and shows only the canton picker, so the Liechtenstein
    # answer never reached the screen; the answer already tells the pharmacist to give the pharmacy's Swiss canton.
    r = _ask(q, synth_table, lang)
    assert r["decision"] is None and r["missing"] == []
    assert r["answer"].startswith(T["ask_liechtenstein"][LI[lang]])
    assert r["read"]["outside_switzerland"]


def test_liechtenstein_with_a_swiss_pharmacy_canton_gets_the_verdict(synth_table):
    r = _ask("Mann 70 aus Vaduz, Liechtenstein, in unserer Apotheke in Buchs SG, Grippeimpfung?", synth_table, "de")
    assert r["decision"] is not None


@pytest.mark.parametrize("q,lang", [
    ("Frau 70, Zürich, Schmerzen im Arm nach der Grippeimpfung, was tun?", "de"),
    ("Femme 70 ans, Genève, douleur au bras après le vaccin grippe, que faire ?", "fr"),
    ("Woman 70, Zurich, pain in the arm after the flu shot, what to do?", "en"),
    ("Frau 70, Zürich, hatte Fieber nach der Grippeimpfung letztes Jahr. Dieses Jahr wieder?", "de"),
])
def test_a_symptom_after_a_vaccination_adds_the_line_and_keeps_the_verdict(synth_table, q, lang):
    # a symptom after a shot can be a past reaction told beside a new request: the verdict always stays
    r = _ask(q, synth_table, lang)
    assert r["read"]["off_topic"]["kind"] == "aftercare" and not r["read"]["off_topic"]["only"]
    assert [v["vaccine"] for v in r["decision"]["vaccines"]] == ["influenza"]
    assert T["ask_aftercare"][LI[lang]] in r["answer"]


@pytest.mark.parametrize("q,lang", [
    ("Femme 70 ans, Genève, après le vaccin grippe, peut-elle faire du sport ?", "fr"),
    ("Man 70, Zurich, after the flu shot, can he do sport?", "en"),
])
def test_a_shot_word_before_or_after_the_illness_name_is_the_vaccine(synth_table, q, lang):
    r = _ask(q, synth_table, lang)
    assert r["read"]["vaccines"] == ["influenza"]


@pytest.mark.parametrize("q", ["Femme 70 ans, Genève, après une grippe en mars, vaccin ?",
                               "Frau 70, Zürich, nach einer Grippe im März, Impfung?"])
def test_an_illness_after_apres_is_still_the_illness(synth_table, q):
    assert "influenza" not in _ask(q, synth_table, None)["read"]["vaccines"]


BASES = [("Frau 70, Zürich, nimmt Methotrexat, Grippeimpfung?", "de"),
         ("Frau 70, Zürich, Methotrexat, Grippe?", "de"),
         ("Femme 70 ans, Genève, sous méthotrexate, vaccin grippe ?", "fr"),
         ("Femme 70 ans, Genève, méthotrexate, grippe ?", "fr"),
         ("Woman 70, Zurich, on methotrexate, flu shot?", "en")]
TAILS = {"de": [" Welches Medikament gegen Kopfschmerzen?", " Was soll sie gegen Fieber nehmen?", " Kopfschmerzen, was tun?",
                " Nebenwirkungen?", " Darf sie danach Sport machen?", " Pille danach?", " Bisher keine Nebenwirkungen."],
         "fr": [" Quel médicament contre le mal de tête ?", " Que prendre contre la fièvre ?", " Mal de tête, que faire ?",
                " Effets secondaires ?", " Peut-elle faire du sport ensuite ?", " Pilule du lendemain ?", " Pas d'effets secondaires."],
         "en": [" Which medicine for headache?", " What should she take for fever?", " Headache, what to do?",
                " Side effects?", " Can she do sport afterwards?", " Morning-after pill?", " No side effects so far."]}


@pytest.mark.parametrize("base,lang", BASES)
def test_no_off_topic_tail_removes_the_verdict_of_a_named_vaccine(synth_table, base, lang):
    # methotrexate: the verdict of the question alone (a doctor referral) must survive whatever else it asks
    def flu(q):
        r = _ask(q, synth_table, lang)
        assert r["decision"] is not None, (q, r["answer"])
        return next(v for v in r["decision"]["vaccines"] if v["vaccine"] == "influenza")
    alone = flu(base)
    assert "immunosuppressive_therapy" in _ask(base, synth_table, lang)["read"]["patient"]["conditions"]
    for tail in TAILS[lang]:
        v = flu(base + tail)
        assert (v["status"], v["pharmacy"]["value"]) == (alone["status"], alone["pharmacy"]["value"]), (base + tail, v["status"])


@pytest.mark.parametrize("q,lang", [("Mann 70, Zürich, Bluthochdruck, was tun?", "de"),
                                    ("Homme 70 ans, Genève, hypertension, que faire ?", "fr"),
                                    ("Man 70, Zurich, high blood pressure, what to do?", "en")])
def test_a_chronic_condition_with_what_to_do_keeps_the_screen(synth_table, q, lang):
    r = _ask(q, synth_table, lang)
    assert r["decision"] is not None and len(r["decision"]["vaccines"]) == 8
