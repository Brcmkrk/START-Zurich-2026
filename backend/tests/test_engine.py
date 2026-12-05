"""Engine behaviour on an invented cantonal table (runs in CI without the data pack)."""
import json

import pytest

from navigator.engine import decide, InputError
from navigator.server import handle
import navigator.server as server

HEALTHY = dict(conditions=[], immunodeficiency="none", vaccination_record_available=True,
               nursing_home_resident=False, pregnant=False)


def run(table, lang="de", vaccines=None, extra=None, **patient):
    req = {"patient": patient, "language": lang, **(extra or {})}
    if vaccines:
        req["vaccines"] = vaccines
    return decide(req, table)


def by(out):
    return {v["vaccine"]: v for v in out["vaccines"]}


def vals(v):
    return (v["recommended"]["value"], v["pharmacy"]["value"], v["coverage"]["today"]["value"],
            v["coverage"]["from_2027_01_01"]["value"])


def test_reference_case_asks_the_deciding_fact(synth_table):
    """55, ZH, record available, flu + zoster, immune status unknown: the engine asks it and names what it changes."""
    out = run(synth_table, vaccines=["influenza", "herpes_zoster"], canton="ZH", birth_date="1971-03-14",
              pregnant=False, vaccination_record_available=True, conditions=[], nursing_home_resident=False)
    assert out["question"]["field"] == "immunodeficiency"
    assert "herpes_zoster.recommended" in out["question"]["changes"]
    v = by(out)
    assert v["herpes_zoster"]["recommended"]["value"] == "needs_info"
    assert v["influenza"]["pharmacy"]["value"] == "needs_info"  # ZH excludes immunodeficiency
    assert out["coadministration"]["value"] == "same_visit_ok"
    for x in out["vaccines"]:
        for part in (x["recommended"], x["pharmacy"]):
            assert part["citations"], (x["vaccine"], part)


def test_healthy_55_zoster_not_recommended_and_flu_on_request(synth_table):
    v = by(run(synth_table, vaccines=["influenza", "herpes_zoster"], canton="ZH", age_years=55, **HEALTHY))
    assert vals(v["herpes_zoster"]) == ("not_recommended", "allowed", "not_covered", "not_covered")
    assert v["influenza"]["recommended"]["value"] == "optional_on_request"
    assert "None" not in v["herpes_zoster"]["recommended"]["reason"]


def test_turns_65_tomorrow(synth_table):
    """Born 1961-12-06: 64 today, 65 tomorrow. Not covered today; covered by the pharmacy from 1 Jan 2027."""
    v = by(run(synth_table, vaccines=["influenza", "covid19", "herpes_zoster", "pneumococcal"], canton="BS",
               birth_date="1961-12-06", contact_with_risk_persons=False, **HEALTHY))
    for vac in ("influenza", "covid19", "herpes_zoster", "pneumococcal"):
        assert v[vac]["recommended"]["value"] == "due_later", vac
        assert v[vac]["next_due"] == "2026-12-06", vac
        assert v[vac]["coverage"]["today"]["value"] == "not_covered", vac
        assert v[vac]["coverage"]["from_2027_01_01"]["value"] == "covered_pharmacy", vac


def test_age_only_at_threshold_asks_birth_date(synth_table):
    """64 by age only: today the person is 64, so today's verdicts follow that age (D01 p15: zoster from 65); only
    the 1 Jan 2027 column depends on whether the 65th birthday falls before it (D02 p3 counts from the birthday)."""
    out = run(synth_table, vaccines=["herpes_zoster"], canton="BS", age_years=64, **HEALTHY)
    v = by(out)["herpes_zoster"]
    assert v["recommended"]["value"] == "not_recommended"
    assert v["coverage"]["today"]["value"] == "not_covered"
    assert v["coverage"]["from_2027_01_01"]["value"] == "needs_info"
    assert v["coverage"]["from_2027_01_01"]["rule_id"] == "okp.birthday_2027"
    assert out["question"]["field"] == "birth_date"
    assert out["question"]["changes"] == ["herpes_zoster.coverage.from_2027_01_01"]


def test_moderate_immunodeficiency_under_50_points_to_50(synth_table):
    v = by(run(synth_table, vaccines=["herpes_zoster"], canton="BS", birth_date="1980-01-01",
               **{**HEALTHY, "immunodeficiency": "moderate"}))["herpes_zoster"]
    assert v["recommended"]["value"] == "not_recommended"
    assert v["recommended"]["rule_id"] == "hz.rec.age50_immunodeficiency"


def test_rsv_72_nursing_home_unknown_is_asked(synth_table):
    out = run(synth_table, vaccines=["rsv"], canton="BS", age_years=72, **{**HEALTHY, "nursing_home_resident": None})
    assert by(out)["rsv"]["recommended"]["value"] == "needs_info"
    assert out["question"]["field"] == "nursing_home_resident"
    out = run(synth_table, vaccines=["rsv"], canton="BS", age_years=72, **{**HEALTHY, "conditions": ["frailty"],
                                                                        "nursing_home_resident": None})
    assert by(out)["rsv"]["recommended"]["value"] == "recommended"


def test_rsv_table3_columns(synth_table):
    """COPD GOLD II is high risk at 65 to 74 but not very high risk at 18 to 64 (D05 Table 3)."""
    young = by(run(synth_table, vaccines=["rsv"], canton="BS", age_years=50, **{**HEALTHY, "conditions": ["copd"]}))
    old = by(run(synth_table, vaccines=["rsv"], canton="BS", age_years=70, **{**HEALTHY, "conditions": ["copd"]}))
    assert young["rsv"]["recommended"]["value"] == "not_recommended"
    assert old["rsv"]["recommended"]["value"] == "recommended"
    severe = by(run(synth_table, vaccines=["rsv"], canton="BS", age_years=50, **{**HEALTHY, "conditions": ["copd_severe"]}))
    assert severe["rsv"]["recommended"]["value"] == "recommended"


def test_rsv_maternal_window_and_prior_dose(synth_table):
    preg = {**HEALTHY, "pregnant": True, "pregnancy_week": 34, "due_date": "2027-01-20"}
    v = by(run(synth_table, vaccines=["rsv"], canton="BS", age_years=30, **preg))["rsv"]
    assert vals(v) == ("recommended", "allowed", "covered_with_medical_order", "not_covered")
    v = by(run(synth_table, vaccines=["rsv"], canton="BS", age_years=30,
               **{**preg, "history": [{"vaccine": "rsv", "date": "2024-12-01"}]}))["rsv"]
    assert v["recommended"]["value"] == "not_recommended"  # once only, not in later pregnancies (D05 p4)
    v = by(run(synth_table, vaccines=["rsv"], canton="BS", age_years=30, **{**preg, "due_date": "2026-12-12"}))["rsv"]
    assert v["recommended"]["value"] == "not_recommended"  # fewer than 14 days before term


def test_healthy_only_canton_with_pregnancy_refers(synth_table):
    preg = {**HEALTHY, "pregnant": True, "pregnancy_week": 34, "due_date": "2027-01-20"}
    v = by(run(synth_table, vaccines=["influenza"], canton="BE", age_years=30, **preg))["influenza"]
    assert v["pharmacy"]["value"] == "doctor_needed"


def test_tetanus_wound_table10(synth_table):
    base = {**HEALTHY, "dt_basic_complete": True, "history": [{"vaccine": "dT", "date": "2016-06-01"}]}
    dirty = by(run(synth_table, vaccines=["dtp_booster"], canton="BS", age_years=40, **{**base, "injury": "other_wound"}))
    clean = by(run(synth_table, vaccines=["dtp_booster"], canton="BS", age_years=40, **{**base, "injury": "clean_minor"}))
    assert vals(dirty["dtp_booster"]) == ("recommended", "allowed", "covered_with_medical_order", "covered_pharmacy")
    assert clean["dtp_booster"]["recommended"]["value"] == "due_later"  # 26-64 clean wound: 20 years
    incomplete = by(run(synth_table, vaccines=["dtp_booster"], canton="BS", age_years=40,
                        **{**base, "dt_basic_complete": False, "injury": "other_wound"}))["dtp_booster"]
    assert incomplete["pharmacy"]["value"] == "doctor_needed"
    assert incomplete["coverage"]["from_2027_01_01"]["value"] == "covered_with_medical_order"


def test_tetanus_basic_series_unknown_is_asked(synth_table):
    out = run(synth_table, vaccines=["dtp_booster"], canton="BS", age_years=67,
              **{**HEALTHY, "history": [{"vaccine": "dT", "date": "2004-06-01"}]})
    v = by(out)["dtp_booster"]
    assert v["recommended"]["value"] == "recommended"  # a dose is due either way
    assert v["coverage"]["from_2027_01_01"]["value"] == "needs_info"  # booster vs catch-up decides who bills
    assert out["question"]["field"] == "dt_basic_complete"


def test_tetanus_16_24_six_infant_doses_wait_for_25(synth_table):
    hist = [{"vaccine": "dT", "date": d} for d in
            ("2003-08-01", "2003-10-01", "2003-12-01", "2004-12-01", "2008-06-01", "2014-06-01")]
    v = by(run(synth_table, vaccines=["dtp_booster"], canton="BS", birth_date="2003-06-01",
               **{**HEALTHY, "history": hist}))["dtp_booster"]
    assert v["recommended"]["value"] == "due_later"
    assert v["next_due"] == "2028-06-01"


def test_unknown_status_goes_to_doctor(synth_table):
    v = by(run(synth_table, vaccines=["dtp_booster"], canton="ZH", age_years=60,
               **{**HEALTHY, "vaccination_record_available": False}))["dtp_booster"]
    assert vals(v) == ("recommended", "doctor_needed", "covered_with_medical_order", "covered_with_medical_order")


CASES = [
    dict(canton="ZH", birth_date="1971-03-14"),
    dict(canton="ZH", age_years=55, **HEALTHY),
    dict(canton="BE", age_years=30, **{**HEALTHY, "pregnant": True, "pregnancy_week": 34, "due_date": "2027-01-20"}),
    dict(canton="BS", birth_date="1961-12-06", **HEALTHY),
    dict(canton="TI", age_years=45, **HEALTHY),
    dict(canton="NE", age_years=72, **{**HEALTHY, "nursing_home_resident": None}),
    dict(canton="VS", age_years=50, **{**HEALTHY, "conditions": ["asplenia"]}),
    dict(canton="GR", age_years=35, **{**HEALTHY, "history": [{"vaccine": "dT", "date": "2006-06-01"}]}),
    dict(canton="ZH", age_years=80, **{**HEALTHY, "nursing_home_resident": True}),
    dict(canton="BS", age_years=40, **{**HEALTHY, "injury": "other_wound", "history": [{"vaccine": "dT", "date": "2016-06-01"}]}),
    # paths added after the clean-checkout reproduction
    dict(canton="BS", birth_date="1958-11-18", **{**HEALTHY, "vaccination_record_available": None}),
    dict(canton="BS", age_years=30, conditions=[], immunodeficiency="none", vaccination_record_available=True),
    dict(canton="BS", age_years=64, **HEALTHY),
    dict(canton="BS", age_years=32, **{**HEALTHY, "pregnant": True, "pregnancy_week": 36}),
    dict(canton="BS", age_years=44, **{**HEALTHY, "dt_basic_complete": True, "history": [{"vaccine": "dT", "date": "2007-03-01"}]}),
    dict(canton="ZH", birth_date="2011-06-29", **HEALTHY),
    dict(canton="SH", age_years=70, **{**HEALTHY, "conditions": None}),
    dict(canton="TI", birth_date="1958-11-18", **HEALTHY),
    dict(canton="BS", age_years=50, **{**HEALTHY, "conditions": ["heart_failure"]}),
]


@pytest.mark.parametrize("patient", CASES)
def test_language_changes_text_only(synth_table, patient):
    """Switching to French or English changes no value, rule, citation, date or question."""
    outs = {lang: decide({"patient": patient, "language": lang}, synth_table) for lang in ("de", "fr", "en")}

    def skeleton(o):
        q = o["question"]
        return (o["decision_id"], q and (q["field"], tuple(x["value"] for x in q["options"]), tuple(q["changes"])),
                [(v["vaccine"], v["status"], v["next_due"],
                  [(p["value"], p["rule_id"], [c["quote"] for c in p["citations"]])
                   for p in (v["recommended"], v["pharmacy"], v["coverage"]["today"], v["coverage"]["from_2027_01_01"])])
                 for v in o["vaccines"]])
    assert skeleton(outs["de"]) == skeleton(outs["fr"]) == skeleton(outs["en"])


@pytest.mark.parametrize("patient", CASES)
@pytest.mark.parametrize("lang", ["de", "fr", "en"])
def test_rendered_text_is_clean(synth_table, patient, lang):
    """No unfilled template, no Python None and no raw status code reaches the pharmacist."""
    o = decide({"patient": patient, "language": lang}, synth_table)
    texts = [o["headline"], o["disclaimer"]] + ([o["question"]["text"]] + [x["label"] for x in o["question"]["options"]]
                                                 if o["question"] else [])
    for v in o["vaccines"]:
        texts += [v["label"]] + [p["reason"] for p in (v["recommended"], v["pharmacy"], v["coverage"]["today"],
                                                       v["coverage"]["from_2027_01_01"])]
        texts += [c["step"] + " " + c["value"] for c in v["calculation"]]
    for t in texts:
        assert "None" not in t and "{" not in t and "_" not in t, t


@pytest.mark.parametrize("patient", CASES)
def test_question_only_touches_open_verdicts(synth_table, patient):
    """Every verdict the question can change is open now (needs_info), so no definitive answer was a guess.
    Allowed exceptions: a flu recommendation that a contact answer can raise (on request or due soon)."""
    o = decide({"patient": patient}, synth_table)
    if not o["question"]:
        return
    current = {}
    for v in o["vaccines"]:
        current[f"{v['vaccine']}.recommended"] = v["recommended"]["value"]
        current[f"{v['vaccine']}.pharmacy"] = v["pharmacy"]["value"]
        current[f"{v['vaccine']}.coverage.today"] = v["coverage"]["today"]["value"]
        current[f"{v['vaccine']}.coverage.from_2027_01_01"] = v["coverage"]["from_2027_01_01"]["value"]
    for k in o["question"]["changes"]:
        if k == "influenza.recommended" and current[k] in ("optional_on_request", "due_later"):
            continue
        assert current[k] == "needs_info", (o["question"]["field"], k, current[k])


def test_bad_input_is_422_with_field(synth_table, monkeypatch):
    monkeypatch.setattr(server, "TABLE", synth_table)
    code, body = handle("POST", "/api/decide", json.dumps({"patient": {"canton": "ZX", "age_years": 40}}).encode())
    assert code == 422 and body["error"]["field"] == "patient.canton"
    code, body = handle("POST", "/api/decide", b"{not json")
    assert code == 422
    code, body = handle("POST", "/api/decide", json.dumps({"patient": {"canton": "ZH"}}).encode())
    assert code == 422 and body["error"]["field"] == "patient.birth_date"


def test_server_routes(synth_table, monkeypatch):
    monkeypatch.setattr(server, "TABLE", synth_table)
    code, body = handle("GET", "/api/meta", None)
    assert code == 200 and len(body["cantons"]) == 26 and len(body["vaccines"]) == 8
    code, body = handle("POST", "/api/decide", json.dumps({"patient": {"canton": "BS", "age_years": 70}}).encode())
    assert code == 200 and len(body["vaccines"]) == 8
    assert handle("GET", "/nope", None)[0] == 404


def test_input_errors_raise():
    with pytest.raises(InputError):
        decide({"patient": {"canton": "ZH", "age_years": 40}, "language": "xx"}, None)


def test_decision_log_records_each_decision(synth_table, monkeypatch, tmp_path):
    log = tmp_path / "decisions.jsonl"
    monkeypatch.setattr(server, "TABLE", synth_table)
    monkeypatch.setenv("DECISION_LOG", str(log))
    body = json.dumps({"patient": {"canton": "BS", "age_years": 70}, "vaccines": ["influenza"]}).encode()
    code, out = handle("POST", "/api/decide", body)
    handle("POST", "/api/decide", json.dumps({"patient": {"canton": "ZX", "age_years": 4}}).encode())  # rejected: not logged
    lines = [json.loads(x) for x in log.read_text().splitlines()]
    assert code == 200 and len(lines) == 1
    assert lines[0]["decision_id"] == out["decision_id"]
    assert lines[0]["verdicts"]["influenza"]["recommended"][0] == out["vaccines"][0]["recommended"]["value"]
