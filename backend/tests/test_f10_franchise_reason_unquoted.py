"""Finding 10: the reason text okp_pharmacy says the vaccination is franchise-exempt and the co-payment stays
("franchisebefreit, Selbstbehalt bleibt" / "sans franchise, quote-part due" / "no deductible, co-payment applies"),
but none of the citations on that verdict states it. The statement itself is right; the quote is missing.

D02 p2 (2 Grundsatz): "Seit dem 1. Januar 2026 sind die Impfungen nach Artikel 12a KLV und die dazugehörige
Beratung von der Franchise befreit. Der Selbstbehalt für die Versicherten bleibt unverändert."
D03 p3 (2.1): "Impfungen nach Artikel 12a KLV sind seit dem 1. Januar 2026 zudem von der Franchise befreit."

Run from backend/ with DATAPACK_DIR set (uses the real cantonal table through the HTTP routing function).
"""
import json

import pytest

import navigator.server as server
from navigator.canton import default_table

H = dict(conditions=[], immunodeficiency="none", vaccination_record_available=True, nursing_home_resident=False,
         pregnant=False, contact_with_risk_persons=False)
PATIENT = dict(canton="ZH", birth_date="1955-03-01", **H)  # 71, healthy, record available: influenza from 2027 in the pharmacy

WORD = {"de": "franchisebefreit", "fr": "sans franchise", "en": "no deductible"}
COPAY = {"de": "selbstbehalt", "fr": "quote-part", "en": "co-payment"}


@pytest.fixture(scope="module")
def table():
    t = default_table()
    if t is None:
        pytest.skip("DATAPACK_DIR not set or cantonal table missing")
    return t


def verdict_2027(lang):
    code, out = server.handle("POST", "/api/decide", json.dumps(
        {"patient": PATIENT, "vaccines": ["influenza"], "language": lang}).encode())
    assert code == 200, out
    return out["vaccines"][0]["coverage"]["from_2027_01_01"]


@pytest.mark.parametrize("lang", ["de", "fr", "en"])
def test_franchise_exemption_in_reason_has_a_quote(table, monkeypatch, lang):
    monkeypatch.setattr(server, "TABLE", table)
    v = verdict_2027(lang)
    assert v["rule_id"] == "okp.pharmacy_2027"
    # precondition, so the test cannot pass on a reason that no longer makes the claim
    assert WORD[lang] in v["reason"].lower(), v["reason"]
    assert any("Franchise" in c["quote"] for c in v["citations"]), (
        f"reason says {WORD[lang]!r} but no citation quote states the franchise exemption: "
        f"{[(c['doc_id'], c['page'], c['quote']) for c in v['citations']]}")


@pytest.mark.parametrize("lang", ["de", "fr", "en"])
def test_copayment_in_reason_has_a_quote(table, monkeypatch, lang):
    monkeypatch.setattr(server, "TABLE", table)
    v = verdict_2027(lang)
    assert COPAY[lang] in v["reason"].lower(), v["reason"]
    assert any("Selbstbehalt" in c["quote"] for c in v["citations"]), (
        f"reason says {COPAY[lang]!r} but no citation quote states that the co-payment remains: "
        f"{[(c['doc_id'], c['page']) for c in v['citations']]}")
