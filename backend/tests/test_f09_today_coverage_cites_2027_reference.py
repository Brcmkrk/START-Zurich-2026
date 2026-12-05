"""Finding 9: the coverage verdict for the case date (5 Dec 2026) cites the KLV Art. 12a reference document in its
version of 1 January 2027 (D02) as if it were the text in force that day.

D02 p1: "Die Version vom 1. Januar 2027 ersetzt die Version vom 1. Juli 2026."
D03 p5 (2.5): "In Art. 12a KLV wird seit dem 1. Januar 2026 in Bezug auf die Impfindikationen, Impfschemata und
zusätzliche spezifische Limitierungen auf das «Referenzdokument prophylaktische Impfungen» verwiesen."

So on 5 Dec 2026 the binding reference document is the version of 1 July 2026, which the data pack does not contain.
D02 can stand in for it only with that said: the verdict has to name the July 2026 version (for example by citing
D02 p1 or D03 p5), or cite a source that is in force on the case date. How the API shows this is a design choice;
the dates above are from the documents.

Run from backend/ with DATAPACK_DIR set (uses the real cantonal table through the HTTP routing function).
"""
import json

import pytest

import navigator.server as server
from navigator.canton import default_table

H = dict(conditions=[], immunodeficiency="none", vaccination_record_available=True, nursing_home_resident=False,
         pregnant=False, contact_with_risk_persons=False)

# One person per vaccine whose coverage today is decided from D02 (value in the comment, as b3f683d returns it).
CASES = {
    "influenza": ("influenza", dict(canton="ZH", birth_date="1955-03-01", **H)),          # covered_with_medical_order
    "covid19": ("covid19", dict(canton="ZH", birth_date="1955-03-01", **H)),              # covered_with_medical_order
    "tbe": ("tbe", dict(canton="ZH", birth_date="1985-03-01", **H)),                      # covered_with_medical_order
    "herpes_zoster": ("herpes_zoster", dict(canton="ZH", birth_date="1955-03-01", **H)),  # covered_with_medical_order
    "dtp_booster": ("dtp_booster", dict(canton="ZH", birth_date="1976-03-01", dt_basic_complete=True,
                                        history=[{"vaccine": "dT", "date": "2005-01-10"}], **H)),
    # 18-64 risk group: D03 p5 (2.4) dates this coverage from 1 July 2026, so a source in force today exists
    "pneumococcal": ("pneumococcal", dict(canton="ZH", birth_date="1976-03-01", **{**H, "conditions": ["copd_severe"]})),
    "meningococcal_acwy": ("meningococcal_acwy", dict(canton="ZH", birth_date="2009-03-01", **H)),
    # maternal RSV: D03 p4 (2.3) puts the 32 0/7 to 36 0/7 wording in the version of 1 July 2026
    "rsv_maternal": ("rsv", dict(canton="ZH", birth_date="1995-03-01", due_date="2027-01-20", **{**H, "pregnant": True})),
    # a not-covered verdict for today rests on D02 p2 (principle) as well
    "covid19_no_indication": ("covid19", dict(canton="ZH", birth_date="1976-03-01", **H)),
}


@pytest.fixture(scope="module")
def table():
    t = default_table()
    if t is None:
        pytest.skip("DATAPACK_DIR not set or cantonal table missing")
    return t


def post(body):
    code, out = server.handle("POST", "/api/decide", json.dumps(body).encode())
    assert code == 200, out
    return out


@pytest.mark.parametrize("case", sorted(CASES))
def test_today_coverage_does_not_rest_on_the_2027_version_alone(table, monkeypatch, case):
    monkeypatch.setattr(server, "TABLE", table)
    vaccine, patient = CASES[case]
    out = post({"patient": patient, "vaccines": [vaccine], "language": "de"})
    assert out["today"] == "2026-12-05"
    today = out["vaccines"][0]["coverage"]["today"]
    cites = today["citations"]
    later = [c for c in cites if "2027" in (c["version"] or "")]
    # precondition: this verdict for 5 Dec 2026 does cite a source whose version starts on 1 Jan 2027
    assert later, f"{case}: no 2027 source cited today ({[c['doc_id'] for c in cites]})"
    names_july = any("1. Juli 2026" in c["quote"] for c in cites)
    assert names_july, (
        f"{case}: coverage today ({today['value']}, {today['rule_id']}) cites "
        f"{sorted({c['doc_id'] + ' ' + c['version'] for c in later})} and nothing naming the version in force on "
        f"2026-12-05 (Referenzdokument vom 1. Juli 2026, D02 p1 / D03 p5)")
