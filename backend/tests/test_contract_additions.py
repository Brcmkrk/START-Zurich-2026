"""The contract names every field the engine adds (contracts/openapi.yaml, read as text: no YAML parser in CI)."""
import pathlib

import pytest

from navigator.engine import PATIENT_FIELDS, decide

OPENAPI = (pathlib.Path(__file__).resolve().parents[2] / "contracts" / "openapi.yaml").read_text()


@pytest.mark.parametrize("name", ["severe_vaccine_reaction", "acute_illness", "egg_allergy", "next_if_given_today",
                                  "status_text", "status_note", "input", "on_request"])
def test_contract_names_the_field(name):
    assert f"{name}:" in OPENAPI or f", {name}]" in OPENAPI


@pytest.mark.parametrize("name", ["severe_vaccine_reaction", "acute_illness", "egg_allergy"])
def test_engine_accepts_the_patient_field(name):
    assert name in PATIENT_FIELDS


def test_every_vaccine_key_is_in_the_contract():
    d = decide({"patient": {"canton": "BS", "age_years": 70}})
    for v in d["vaccines"]:
        for key in v:
            assert f"        {key}:" in OPENAPI, key


def test_contract_names_the_last_dose_patient_fact():
    assert "^last_dose" in OPENAPI and "patternProperties" in OPENAPI
