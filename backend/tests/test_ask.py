"""Counter questions in DE/FR/EN reach the same facts and the same verdicts (synthetic table, runs in CI)."""
from navigator.ask import ask, extract


def test_case_question_in_three_languages(synth_table):
    qs = {"en": "Patient, 55 years old, wants flu and shingles vaccines today. Allowed together? Covered? Canton Zurich.",
          "de": "Patientin 55 Jahre, ZH, möchte Grippe und Gürtelrose heute. Zusammen möglich? Bezahlt?",
          "fr": "Patiente de 55 ans à Zurich, veut le vaccin contre la grippe et le zona. En même temps ? Remboursé ?"}
    outs = {}
    for lang, q in qs.items():
        r = ask({"question": q}, synth_table)
        assert r["language"] == lang
        assert r["read"]["patient"] == {"age_years": 55, "canton": "ZH"}
        assert r["read"]["vaccines"] == ["influenza", "herpes_zoster"]
        outs[lang] = r["decision"]
    sig = lambda o: [(v["vaccine"], v["recommended"]["value"], v["pharmacy"]["value"]) for v in o["vaccines"]]
    assert sig(outs["en"]) == sig(outs["de"]) == sig(outs["fr"])
    assert outs["fr"]["question"]["field"] == "immunodeficiency"
    assert outs["fr"]["coadministration"]["value"] == "same_visit_ok"


def test_answer_from_pharmacist_wins_over_text(synth_table):
    q = "55 years, Zurich, flu and shingles"
    r = ask({"question": q, "patient": {"immunodeficiency": "none", "conditions": [], "pregnant": False,
                                        "nursing_home_resident": False, "contact_with_risk_persons": False}}, synth_table)
    z = {v["vaccine"]: v for v in r["decision"]["vaccines"]}["herpes_zoster"]
    assert z["recommended"]["value"] == "not_recommended"
    assert "Still to ask" not in r["answer"]


def test_missing_canton_or_age_is_named(synth_table):
    r = ask({"question": "Femme enceinte de 34 semaines, veut le vaccin VRS."}, synth_table)
    assert r["decision"] is None and set(r["missing"]) == {"canton", "age"}
    assert "canton" in r["answer"]


def test_year_only_date_asks_exact_date_when_it_matters(synth_table):
    r = ask({"question": "40 years, Basel, dirty wound today, last tetanus 2016, complete basic immunisation."}, synth_table)
    assert r["read"]["patient"]["injury"] == "other_wound"
    assert r["read"]["patient"]["dt_basic_complete"] is True
    assert r["decision"]["question"]["field"] == "history[0].date"
    v = r["decision"]["vaccines"][0]
    assert v["recommended"]["value"] == "needs_info"  # never the 1 January guess
    r = ask({"question": "40 years, Basel, dirty wound today, last tetanus 2010, complete basic immunisation."}, synth_table)
    assert r["decision"]["vaccines"][0]["recommended"]["value"] == "recommended"  # both ends of 2010 agree


def test_extract_reads_conditions_and_negation():
    x = extract("Mann 60 Jahre aus Genf, Methotrexat wegen rheumatoider Arthritis, nicht schwanger, kein Impfausweis")
    p = x["patient"]
    assert p["canton"] == "GE" and p["age_years"] == 60
    assert set(p["conditions"]) >= {"autoimmune_immunosuppressed", "immunosuppressive_therapy"}
    # methotrexate alone does not grade the immunodeficiency (D01 p24 gives low-dose MTX moderate, higher doses severe),
    # so the level stays open and the engine asks for it
    assert "immunodeficiency" not in p
    assert p["vaccination_record_available"] is False
    assert p["pregnant"] is False
    assert x["evidence"]["canton"] == "Genf"


def test_ask_route(synth_table, monkeypatch):
    import json
    import navigator.server as server
    monkeypatch.setattr(server, "TABLE", synth_table)
    code, out = server.handle("POST", "/api/ask", json.dumps({"question": "70 Jahre, Basel, Grippe?"}).encode())
    assert code == 200 and out["decision"]["vaccines"][0]["vaccine"] == "influenza"
    assert server.handle("POST", "/api/ask", b'{"q": 1}')[0] == 422
