"""Finding 4b: /api/ask reads "méthotrexate pour une polyarthrite" as immunodeficiency = moderate and asks nothing,
although at 45 the level decides the herpes zoster verdict.

D01 p24 (3.1 d) and D02 p19 (4.17) split immunosuppressive therapy into two zoster groups:
- from 50 ("erhöhten aber nicht dem höchsten Risiko"): "Personen unter Biologika, Azathioprin, niedrig dosiertem
  Methotrexat oder niedrig dosierter Kortikosteroid-Erhaltungstherapie";
- from 18: "die aktuell bzw. in absehbarer Zeit eine stark immunsuppressive Behandlung erhalten", for example
  rheumatoid arthritis treated "mit JAK-Inhibitoren oder intensiver Immunsuppression (z. B. Kombinationen von
  Immunsuppressiva, hochdosierten Kortikosteroiden)".
"Methotrexate" alone states neither the low dose nor the absence of a combination, so it does not fix the group; at
45 the group decides whether zoster is recommended (the 18+ group) or not yet (the 50+ group). Asking for an unknown
fact that changes a verdict instead of assuming it is the reader's own contract (ask.py docstring): API design.

The sentence is verbatim from design/consumer/j06_caseB.py. Run from backend/ with DATAPACK_DIR set; the real
cantonal table only runs the request path, and nothing asserted comes from it."""
import json

import pytest

import navigator.server as server
from navigator.canton import default_table

J06_FR = ("Bonjour, j'ai 45 ans, j'habite à Sion. Je prends du méthotrexate pour une polyarthrite. Je voudrais le "
          "vaccin contre le zona et celui contre la fièvre jaune pour un voyage. C'est possible ici et c'est remboursé ?")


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


def test_methotrexate_without_dose_asks_the_immunosuppression_level(table):
    out = post_ask({"question": J06_FR})
    d = out["decision"]
    assert d is not None, out.get("missing")
    hz = next(v for v in d["vaccines"] if v["vaccine"] == "herpes_zoster")
    q = d["question"]
    assert q is not None and "herpes_zoster.recommended" in q["changes"], (
        f"no question about the immunosuppression level; reader set immunodeficiency="
        f"{out['read']['patient'].get('immunodeficiency')!r} from {out['read']['evidence'].get('conditions')}, "
        f"zoster verdict {hz['recommended']['value']!r} ('{hz['recommended']['reason']}'), question={q}")
