"""Immunosuppressants named by their active substance. D01 p24 (3.1 h) lists JAK inhibitors among the severely
immunosuppressed and "Personen unter Biologika, Azathioprin, niedrig dosiertem Methotrexat" in the lower group; D01 p30
(3.1 l) names B-cell depleting therapies among the treatments that cause severe immunosuppression. A drug name is read
as immunosuppressive therapy; a JAK inhibitor or an anti-CD20 antibody also fixes the grade at severe, any other name
leaves the grade to be asked as for 'Biologika'."""
import pytest

from navigator.ask import extract

LOWER = ["adalimumab", "infliximab", "etanercept", "certolizumab", "golimumab", "tocilizumab", "ustekinumab",
         "mycophenolat", "ciclosporin", "tacrolimus", "sirolimus", "everolimus", "cyclophosphamid", "leflunomid"]
SEVERE = ["tofacitinib", "baricitinib", "upadacitinib", "filgotinib", "rituximab", "ocrelizumab", "ofatumumab",
          "obinutuzumab"]


@pytest.mark.parametrize("drug", LOWER + SEVERE)
@pytest.mark.parametrize("template", ["Frau 60, Bern, nimmt {d}, Grippeimpfung?",
                                      "Femme de 60 ans, Berne, sous {d}, vaccin contre la grippe ?"])
def test_drug_name_is_immunosuppressive_therapy(drug, template):
    p = extract(template.format(d=drug.capitalize()))["patient"]
    assert "immunosuppressive_therapy" in p["conditions"]
    if drug in SEVERE:
        assert p["immunodeficiency"] == "severe"
    else:
        assert p.get("immunodeficiency") != "severe"


@pytest.mark.parametrize("q", ["Frau 60, Bern, nimmt Biologika, Grippeimpfung?",
                               "Frau 60, Bern, nimmt Adalimumab, Grippeimpfung?"])
def test_a_biologic_by_name_reads_like_biologika(q):
    p = extract(q)["patient"]
    assert p["conditions"] == ["immunosuppressive_therapy"] and "immunodeficiency" not in p


def test_a_drug_named_as_not_taken_is_no_condition():
    p = extract("Mann 60, Bern, kein Rituximab, keine Vorerkrankungen, Grippe?")
    assert "immunosuppressive_therapy" not in (p.get("conditions") or [])


def test_inhaled_asthma_with_a_named_biologic_stays_immunosuppressed():
    p = extract("Frau 40, Bern, Asthma mit Inhalation, zusätzlich Tocilizumab, Grippe?")["patient"]
    assert "immunosuppressive_therapy" in p["conditions"]
