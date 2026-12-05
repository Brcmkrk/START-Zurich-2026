"""Finding 4a: /api/ask reads "Diabetes Typ 2" as the condition code diabetes_organ (diabetes affecting heart, lungs
or kidneys) without asking whether the organs are affected.

Every risk list names diabetes only with organ involvement or a stated severity; plain type 2 diabetes is on none:
- Influenza, D01 p25 (3.1 e): "Stoffwechselstörungen mit Auswirkung auf die Funktion von Herz, Lungen oder Nieren
  (wie zum Beispiel Diabetes ...)"; D02 p7 (4.6): "Diabetes mit Auswirkung auf die Funktion von Herz, Lungen oder
  Nieren".
- Pneumococcal, D01 p27: "Diabetes mellitus mit Auswirkung auf die Funktion von Herz, Lungen oder Nieren: ab
  Diagnose"; D02 p11 (4.8): same wording.
- COVID-19, D01 p29 (3.1 k): "Diabetes mellitus, mit Spätkomplikationen oder HbA1c von 8 % oder mehr", or "Mindestens
  zwei kardiovaskulären Risikofaktoren (einer davon Diabetes oder arterielle Hypertonie)"; D02 p17-18 (4.16): same.
- RSV, D05 p8 (Tabelle 3): 65-74 high risk "Diabetes mellitus mit Endorganschäden"; 18-64 very high risk: no entry.

So the organ question stays open: the reader must not tick diabetes_organ from the words "Diabetes Typ 2", and a
58-year-old with only that statement is not yet a pneumococcal or influenza risk person.

Sentences are verbatim from design/consumer/j10_fresh_pairs.py (DE) and j01/j03 (DE, age typed in the panel as 58).
Run from backend/ with DATAPACK_DIR set; it uses the real cantonal table only to run the request path and asserts
nothing that comes from that table."""
import json

import pytest

import navigator.server as server
from navigator.canton import default_table

J10_DE = ("Grüezi, mein Vater ist 58 Jahre alt, hat Diabetes Typ 2 und wohnt in St. Gallen. Er möchte sich gegen "
          "Pneumokokken und Grippe impfen lassen. Geht das bei Ihnen, und zahlt das die Krankenkasse?")
J03_DE = ("Grüezi, mein Vater ist 58, hat Diabetes Typ 2 und wohnt in St. Gallen. Er möchte sich gegen Lungenentzündung "
          "und Grippe impfen lassen. Ist Efluelda besser als Vaxigrip? Geht das bei Ihnen, und zahlt das die "
          "Krankenkasse?")

CASES = [
    pytest.param({"question": J10_DE}, id="j10_de"),
    # the consumer run typed the age 58 into the panel; the panel sends it back as a patient fact
    pytest.param({"question": J03_DE, "patient": {"age_years": 58}}, id="j03_de_age_from_panel"),
]


@pytest.fixture
def table(monkeypatch):
    t = default_table()
    if t is None:
        pytest.skip("DATAPACK_DIR not set or cantonal table missing")
    monkeypatch.setattr(server, "TABLE", t)
    return t


def post_ask(body):
    code, out = server.handle("POST", "/api/ask", json.dumps(body).encode())
    assert code == 200, out
    return out


@pytest.mark.parametrize("body", CASES)
def test_type2_diabetes_is_not_read_as_diabetes_with_organ_effects(table, body):
    out = post_ask(body)
    conds = out["read"]["patient"].get("conditions") or []
    assert "diabetes_organ" not in conds, (
        f"reader turned {out['read']['evidence'].get('conditions')} into diabetes_organ without asking about organ "
        f"involvement; read conditions = {conds}")


@pytest.mark.parametrize("body", CASES)
def test_type2_diabetes_alone_does_not_make_a_risk_recommendation(table, body):
    out = post_ask(body)
    assert out["decision"] is not None, out.get("missing")
    rec = {v["vaccine"]: v["recommended"] for v in out["decision"]["vaccines"]}
    for vac in ("pneumococcal", "influenza"):
        if vac in rec:
            assert rec[vac]["value"] != "recommended", (
                f"{vac} recommended at 58 from 'Diabetes Typ 2' alone: rule {rec[vac]['rule_id']}, "
                f"reason '{rec[vac]['reason']}'")
