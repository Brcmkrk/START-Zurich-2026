"""The 15 pharmacist cases against the real cantonal table (skipped without DATAPACK_DIR).
Expected values were settled source by source against an independent answer key derived from the same documents;
where the two disagreed, the comment names the decision and the page it rests on."""
import pytest

from navigator.canton import CANTONS
from navigator.engine import decide

H = dict(conditions=[], immunodeficiency="none", vaccination_record_available=True, nursing_home_resident=False, pregnant=False)
DT = lambda d: [{"vaccine": "dT", "date": d}]

# id: (patient, request extras, expected question field, {vaccine: (recommended, pharmacy, today, from 2027)})
CASES = {
    # flu at 55 without risk: "auf Wunsch" (D01 p25) plus the contact question, rather than needs_info
    "C1": ({"canton": "ZH", "age_years": 55, **H}, {}, "contact_with_risk_persons",
           {"influenza": ("optional_on_request", "allowed", "not_covered", "not_covered"),
            "herpes_zoster": ("not_recommended", "allowed", "not_covered", "not_covered")}),
    "C2": ({"canton": "ZH", "age_years": 55, **H, "conditions": ["autoimmune_immunosuppressed"], "immunodeficiency": "moderate"}, {}, None,
           {"influenza": ("recommended", "doctor_needed", "covered_with_medical_order", "covered_with_medical_order"),
            "herpes_zoster": ("recommended", "doctor_needed", "covered_with_medical_order", "covered_with_medical_order")}),
    "C3": ({"canton": "FR", "age_years": 55, **H}, {}, "contact_with_risk_persons",
           {"influenza": ("optional_on_request", "allowed", "not_covered", "not_covered"),
            "herpes_zoster": ("not_recommended", "doctor_needed", "not_covered", "not_covered")}),
    # VD dT is follow-up only: a booster after earlier doses is a follow-up dose, so allowed
    "C4": ({"canton": "VD", "age_years": 67, **H, "dt_basic_complete": True, "history": DT("2004-06-01")}, {}, None,
           {"dtp_booster": ("recommended", "allowed", "covered_with_medical_order", "covered_pharmacy"),
            "herpes_zoster": ("recommended", "followup_doses_only", "covered_with_medical_order", "covered_with_medical_order")}),
    "C5": ({"canton": "NE", "age_years": 72, **H, "nursing_home_resident": None}, {}, "nursing_home_resident",
           {"pneumococcal": ("recommended", "doctor_needed", "covered_with_medical_order", "covered_with_medical_order"),
            "rsv": ("needs_info", "doctor_needed", "not_covered", "not_covered")}),
    # BE "healthy persons" does not address pregnancy: safe reading is a doctor's order (OKP needs one from 2027 too)
    "C6": ({"canton": "BE", "age_years": 30, **H, "pregnant": True, "pregnancy_week": 34, "due_date": "2027-01-20"}, {}, None,
           {"rsv": ("recommended", "doctor_needed", "covered_with_medical_order", "not_covered"),
            "influenza": ("recommended", "doctor_needed", "covered_with_medical_order", "covered_with_medical_order"),
            "dtp_booster": ("recommended", "doctor_needed", "covered_with_medical_order", "covered_with_medical_order")}),
    "C7": ({"canton": "TI", "age_years": 45, **H, "stays_in_tbe_area": False}, {}, None,
           {"tbe": ("not_recommended", "allowed", "not_covered", "not_covered")}),
    "C8": ({"canton": "ZH", "age_years": 45, **H, "history": [{"vaccine": "fsme", "date": d} for d in ("2012-04-01", "2012-05-01", "2015-04-01")]}, {}, None,
           {"tbe": ("recommended", "allowed", "covered_with_medical_order", "covered_pharmacy")}),
    # 23, last dose 2014: D01 Table 4 needs the childhood dose count (6 from infancy: none until 25)
    # D01 Table 4, 16-24: with an incomplete series the dose is a catch-up; with a complete one typed as its last
    # dose only, the 2014 dose at 10 or 11 can be the 5th of an infant series (booster after 10 years, due now) or
    # the 6th (next at 25), so the recommendation stays open until the whole booklet is entered
    "C9": ({"canton": "GE", "age_years": 23, **H, "history": DT("2014-06-01")}, {}, "dt_basic_complete",
           {"dtp_booster": ("needs_info", "allowed", "needs_info", "needs_info")}),
    "C10": ({"canton": "BS", "birth_date": "1961-12-06", **H}, {}, "contact_with_risk_persons",
            {"influenza": ("due_later", "allowed", "not_covered", "covered_pharmacy"),
             "covid19": ("due_later", "allowed", "not_covered", "covered_pharmacy"),
             "herpes_zoster": ("due_later", "allowed", "not_covered", "covered_pharmacy")}),
    # unknown status: one dT(pa)-IPV dose then serology (D01 Table 4 note 3), so via a doctor
    "C11": ({"canton": "ZH", "age_years": 60, **H, "vaccination_record_available": False}, {}, None,
            {"dtp_booster": ("recommended", "doctor_needed", "covered_with_medical_order", "covered_with_medical_order")}),
    # asplenia is a risk indication (D02 p11), not one of D03's immunodeficiency examples
    "C12": ({"canton": "VS", "age_years": 50, **H, "conditions": ["asplenia"]}, {}, None,
            {"meningococcal_acwy": ("recommended", "allowed", "covered_with_medical_order", "covered_pharmacy"),
             "pneumococcal": ("recommended", "allowed", "covered_with_medical_order", "covered_pharmacy")}),
    "C13GR": ({"canton": "GR", "age_years": 35, **H, "dt_basic_complete": True, "history": DT("2006-06-01")}, {"product_has_ipv": True}, None,
              {"dtp_booster": ("recommended", "allowed", "covered_with_medical_order", "covered_pharmacy")}),
    "C13FR": ({"canton": "FR", "age_years": 35, **H, "dt_basic_complete": True, "history": DT("2006-06-01")}, {"product_has_ipv": True}, None,
              {"dtp_booster": ("recommended", "doctor_needed", "covered_with_medical_order", "covered_with_medical_order")}),
    "C14": ({"canton": "AG", "age_years": 40, **H, "dt_basic_complete": True, "injury": "other_wound", "history": DT("2016-06-01")}, {}, None,
            {"dtp_booster": ("recommended", "allowed", "covered_with_medical_order", "covered_pharmacy")}),
    "C15": ({"canton": "ZH", "age_years": 80, **H, "nursing_home_resident": True}, {}, None,
            {"covid19": ("recommended", "allowed", "covered_with_medical_order", "covered_pharmacy"),
             "influenza": ("recommended", "allowed", "covered_with_medical_order", "covered_pharmacy"),
             "rsv": ("recommended", "allowed", "not_covered", "not_covered")}),
}


@pytest.mark.parametrize("cid", CASES)
def test_case(pack_table, cid):
    patient, extra, question, expected = CASES[cid]
    out = decide({"patient": patient, "vaccines": list(expected), **extra}, pack_table)
    got = {v["vaccine"]: (v["recommended"]["value"], v["pharmacy"]["value"], v["coverage"]["today"]["value"],
                          v["coverage"]["from_2027_01_01"]["value"]) for v in out["vaccines"]}
    assert got == expected
    assert (out["question"] and out["question"]["field"]) == question


SWEEP = [
    dict(age_years=55, **H), dict(birth_date="1971-03-14"), dict(age_years=70, **{**H, "nursing_home_resident": None}),
    dict(age_years=30, **{**H, "pregnant": True, "pregnancy_week": 33, "due_date": "2027-01-25"}),
    dict(age_years=67, **{**H, "history": DT("2004-06-01")}), dict(age_years=64, **H),
    dict(age_years=45, **{**H, "conditions": ["asplenia", "copd"], "immunodeficiency": "moderate"}),
    dict(birth_date="1958-11-18", **{**H, "vaccination_record_available": None}),
    dict(age_years=32, **{**H, "pregnant": True, "pregnancy_week": 36}),
    dict(age_years=44, **{**H, "dt_basic_complete": True, "history": DT("2007-03-01")}),
    dict(birth_date="2011-06-29", **H),
    dict(age_years=30, conditions=[], immunodeficiency="none"),
]


@pytest.mark.parametrize("canton", CANTONS)
def test_every_canton_answers_cleanly(pack_table, canton):
    """All 26 cantons x 8 vaccines x 12 sample patients: every verdict cited, and the question touches only open verdicts."""
    for patient in SWEEP:
        o = decide({"patient": {"canton": canton, **patient}, "language": "fr"}, pack_table)
        cur = {}
        for v in o["vaccines"]:
            for name, part in (("recommended", v["recommended"]), ("pharmacy", v["pharmacy"]),
                               ("coverage.today", v["coverage"]["today"]), ("coverage.from_2027_01_01", v["coverage"]["from_2027_01_01"])):
                assert part["citations"], (canton, v["vaccine"], name)
                assert "None" not in part["reason"] and "{" not in part["reason"], part["reason"]
                cur[f"{v['vaccine']}.{name}"] = part["value"]
        if o["question"]:
            for k in o["question"]["changes"]:
                if k == "influenza.recommended" and cur[k] in ("optional_on_request", "due_later"):
                    continue
                assert cur[k] == "needs_info", (canton, patient, o["question"]["field"], k, cur[k])
