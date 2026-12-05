"""The counter's status-chip e2e (frontend/e2e/statusChip.spec.ts) replays real /api/ask answers, stored in
frontend/e2e/fixtures/status-chip.json. This test recomputes them from the engine, so the fixture cannot drift from
what the engine says. Regenerate after an intended change: PYTHONPATH=backend python backend/tests/test_status_chip_fixture.py
"""
import json
import pathlib

from navigator.ask import ask

FIXTURE = pathlib.Path(__file__).resolve().parents[2] / "frontend" / "e2e" / "fixtures" / "status-chip.json"
QUESTIONS = {
    "pregnant_ge": "Frau 30, Genf, schwanger in der 28. Woche, keine Immunschwäche, keine Vorerkrankungen, "
                   "Impfausweis vorhanden, Grippeimpfung?",
    "fever_zh": "Mann 30, Zürich, keine Immunschwäche, hat heute 39 Grad Fieber, FSME-Impfung?",
    "zoster_catch_up": "67-jährige Frau aus Aarau, keine Immunschwäche, erste Shingrix-Dosis am 15.09.2026. "
                       "Wann die zweite?",
}


def _answers(table=None):
    return {k: {"question": q, "response": ask({"question": q, "language": "de"}, table)} for k, q in QUESTIONS.items()}


def _chip(resp):
    return [(v["vaccine"], v["status"], v["status_note"], v["status_text"], v["pharmacy"]["value"])
            for v in resp["decision"]["vaccines"]]


def test_fixture_matches_the_engine(pack_table):
    stored = json.loads(FIXTURE.read_text())
    for key, now in _answers(pack_table).items():
        assert _chip(stored[key]["response"]) == _chip(now["response"]), key


if __name__ == "__main__":
    FIXTURE.write_text(json.dumps(_answers(), ensure_ascii=False, indent=1) + "\n")
