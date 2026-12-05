"""Finding 8: herpes zoster, 45 years, severe immunodeficiency, canton VS.

The OKP verdicts (today and from 1 Jan 2027) carry the value covered_with_medical_order, and that value is right: D02
p19 (4.17) lists "Personen ab 18 Jahren, die derzeit an einer schweren Immunschwäche leiden" as a covered indication.
The citations attached to both cells name only the 65+ row and the 50+ row of 4.17, neither of which a 45-year-old
meets, so the cell cites no passage that supports its value. Runs on the real cantonal table (skipped without
DATAPACK_DIR); no text from that table is used here."""
import json
import os

import pytest

import navigator.server as server
from navigator import quotes
from navigator.canton import default_table
from navigator.sources import Cite

BODY = {"patient": {"canton": "VS", "age_years": 45, "immunodeficiency": "severe", "conditions": [], "pregnant": False,
                    "history": []}, "vaccines": ["herpes_zoster"], "language": "fr"}

# D02 p19, 4.17, "Impfung bei Personen mit erhöhtem Risiko", third indication row.
D02_ROW_18_SEVERE = "Personen ab 18 Jahren, die derzeit an einer schweren Immunschwäche leiden"


@pytest.fixture
def verdict(monkeypatch):
    if not os.environ.get("DATAPACK_DIR"):
        pytest.skip("DATAPACK_DIR not set: the data pack stays outside the repo")
    table = default_table()
    if table is None:
        pytest.skip("cantonal table not found under DATAPACK_DIR")
    monkeypatch.setattr(server, "TABLE", table)
    code, out = server.handle("POST", "/api/decide", json.dumps(BODY).encode())
    assert code == 200, out
    return out["vaccines"][0]


def test_expected_quote_is_verbatim_on_d02_p19():
    ok, msg = quotes.check(Cite("D02", 19, "4.17", D02_ROW_18_SEVERE))
    assert ok, msg


def test_recommended_cites_the_18_severe_row_of_d01(verdict):
    rec = verdict["recommended"]
    assert rec["value"] == "recommended" and rec["rule_id"] == "hz.rec.age18_severe"
    assert any(c["doc_id"] == "D01" and c["page"] == 24 and "≥ 18 Jahren" in c["quote"]
               and "schweren Immunschwäche" in c["quote"] for c in rec["citations"])


@pytest.mark.parametrize("cell", ["today", "from_2027_01_01"])
def test_coverage_cites_the_d02_row_that_covers_a_45_year_old(verdict, cell):
    v = verdict["coverage"][cell]
    # the value itself is right (D02 p19 row for >= 18 with severe immunodeficiency; before 2027 only a doctor bills,
    # from 2027 Art. 4a para 1bis keeps immunodeficiency on a medical order, D03 p3)
    assert v["value"] == "covered_with_medical_order"
    d02 = [c["quote"] for c in v["citations"] if c["doc_id"] == "D02" and c["page"] == 19]
    assert any("ab 18 Jahren" in q and "schweren Immunschwäche" in q for q in d02), d02
    # rows the patient does not meet are no support for this patient's coverage
    assert not [q for q in d02 if q.startswith(("Personen ab 65 Jahren", "Personen ab 50 Jahren"))], d02
