"""Immunosuppressants named by their active substance. D01 p24 (3.1 d) lists JAK inhibitors among the severely
immunosuppressed and "Personen unter Biologika, Azathioprin, niedrig dosiertem Methotrexat" in the lower group; the
footnote on D01 p30 (to 3.1 k) names B-cell depleting therapies and a combination of different immunosuppressants among
the treatments that cause severe immunosuppression. A drug name is read as immunosuppressive therapy; a JAK inhibitor,
an anti-CD20 antibody or two different immunosuppressants fix the grade at severe, any other single name leaves the
grade to be asked as for 'Biologika'."""
import pytest

from navigator.ask import ask, extract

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
    p = extract("Mann 60, Bern, nimmt kein Rituximab mehr? Nein: nie Rituximab erhalten, keine Vorerkrankungen. Grippe?")
    assert "immunosuppressive_therapy" not in (p.get("conditions") or [])


def test_inhaled_asthma_with_a_named_biologic_stays_immunosuppressed():
    p = extract("Frau 40, Bern, Asthma mit Inhalation, zusätzlich Tocilizumab, Grippe?")["patient"]
    assert "immunosuppressive_therapy" in p["conditions"]


@pytest.mark.parametrize("drug", ["Tacrolimus", "Cyclophosphamid", "Mycophenolat", "Adalimumab"])
def test_a_drug_without_a_grade_in_the_plan_asks_the_grade(synth_table, drug):
    r = ask({"question": f"Frau 35, Bern, nimmt {drug}, Gürtelrose-Impfung?"}, synth_table)
    assert r["decision"]["question"]["field"] == "immunodeficiency"
    assert r["decision"]["vaccines"][0]["recommended"]["value"] == "needs_info"


@pytest.mark.parametrize("q", ["Frau 60, Bern, nimmt Methotrexat und Adalimumab, Grippeimpfung?",
                               "Femme de 60 ans, Berne, sous azathioprine et tacrolimus, vaccin grippe ?"])
def test_two_different_immunosuppressants_are_a_combination_therapy(q):
    assert extract(q)["patient"]["immunodeficiency"] == "severe"


def test_one_drug_named_twice_is_no_combination():
    assert "immunodeficiency" not in extract("Frau 60, Bern, nimmt Adalimumab, seit 2020 Adalimumab, Grippe?")["patient"]
