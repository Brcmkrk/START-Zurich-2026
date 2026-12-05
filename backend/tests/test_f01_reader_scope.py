"""Reader-scope findings on POST /api/ask (consumer run, re-run on b3f683d): what the free-text reader
drops or misreads. Each test posts through server.handle as the counter screen does. Requests without canton or age
return before decide(), so only the last test needs the cantonal table (DATAPACK_DIR); no table text is used here.
Copied into backend/tests/, run it by path (pytest tests/f01_reader_scope.py): its name is outside test_*.py."""
import json
import os

import pytest

import navigator.server as server
from navigator.canton import default_table
from navigator.facts import VACCINES


@pytest.fixture
def api(monkeypatch):
    table = default_table() if os.environ.get("DATAPACK_DIR") else None
    monkeypatch.setattr(server, "TABLE", table)

    def call(body):
        code, out = server.handle("POST", "/api/ask", json.dumps(body).encode())
        assert code == 200, out
        return out
    call.table = table
    return call


# 1a. A vaccine outside the 8 the tool covers (here yellow fever, a travel vaccination) must leave a trace in the
# read part, so the screen can say "not covered by this tool, refer". API design choice, no clinical source.
def test_out_of_scope_vaccine_is_named_not_dropped(api):
    out = api({"question": "je voudrais le vaccin contre le zona et celui contre la fièvre jaune"})
    read = out["read"]
    assert read["vaccines"] == ["herpes_zoster"]
    named = read.get("out_of_scope") or "jaune" in json.dumps(read, ensure_ascii=False).lower()
    assert named, f"yellow fever dropped without trace: read = {read}"


# 1b. A disease word for a covered vaccine must not be dropped: with canton and age it falls back to all 8 vaccines.
# Which vaccines "Meningitis" maps to is a reader design choice: D01 p22 also names TBE "Frühsommer-Meningoenzephalitis".
@pytest.mark.parametrize("question", [
    "Elle veut le vaccin contre la méningite.",
    "Er möchte eine Impfung gegen Meningitis.",
    "Sie möchte sich gegen Hirnhautentzündung impfen lassen.",
])
def test_meningitis_word_reads_meningococcal(api, question):
    read = api({"question": question})["read"]
    assert "meningococcal_acwy" in read["vaccines"], f"{question!r} read as vaccines={read['vaccines']}"


# 2. D01 p15: the pneumococcal vaccination aims at protection "vor IPE und vor ambulant erworbenen
# Pneumokokken-Pneumonien"; D03 p5 (pneumococcal section): "durch Pneumokokken verursachten Pneumonien".
@pytest.mark.parametrize("question,expected", [
    ("Er möchte sich gegen Lungenentzündung und Grippe impfen lassen", ["pneumococcal", "influenza"]),
    ("Il veut le vaccin contre la pneumonie.", ["pneumococcal"]),
])
def test_pneumonia_word_reads_pneumococcal(api, question, expected):
    read = api({"question": question})["read"]
    assert set(expected) <= set(read["vaccines"]), f"{question!r} read as vaccines={read['vaccines']}"


# 3. A stated age without a unit word ("ist 58", "bin 70") or with the short "70j" must be read; today the reader
# drops it and /api/ask asks for the age. API design choice, no clinical source.
@pytest.mark.parametrize("question,age", [
    ("Mein Vater ist 58 und möchte die Grippeimpfung.", 58),
    ("Ich bin 70 und möchte die Grippeimpfung.", 70),
    ("70j, möchte die Grippeimpfung.", 70),
])
def test_age_without_unit_word_is_read(api, question, age):
    out = api({"question": question})
    assert out["read"]["patient"].get("age_years") == age, f"{question!r} read as patient={out['read']['patient']}"
    assert "age" not in out["missing"], f"{question!r}: /api/ask still asks for the age, missing={out['missing']}"


# 6. A question with no vaccine and no person fact recognised (j13) must say it recognised nothing. Today it gets the
# same canton/age prompt as a real vaccine question, and once canton and age are supplied it answers all 8 vaccines.
# API design choice, no clinical source.
NONSENSE = "Mein Hamster singt dienstags Opern, wie viel kostet ein Velo?"


def test_nonsense_question_is_not_handled_like_a_vaccine_question(api):
    nonsense = api({"question": NONSENSE})
    real = api({"question": "Er möchte die Grippeimpfung."})
    assert nonsense["read"]["vaccines"] == [] and nonsense["read"]["patient"] == {}
    assert real["read"]["vaccines"] == ["influenza"]
    assert (nonsense["missing"], nonsense["answer"]) != (real["missing"], real["answer"]), \
        f"nothing recognised, yet the same prompt as a flu question: missing={nonsense['missing']} answer={nonsense['answer']!r}"


def test_nonsense_question_does_not_default_to_all_vaccines(api):
    if api.table is None:
        pytest.skip("DATAPACK_DIR not set: needs the cantonal table to reach decide()")
    out = api({"question": NONSENSE, "patient": {"canton": "ZH", "age_years": 40}})
    got = [v["vaccine"] for v in (out["decision"] or {}).get("vaccines", [])]
    assert got != VACCINES, f"nothing recognised, yet {len(got)} vaccines and {4 * len(got)} verdicts: {got}"
