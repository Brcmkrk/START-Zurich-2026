"""Fixtures. `pack_table` loads the real cantonal table from DATAPACK_DIR (never committed); `synth_table` is an
invented table with the same structure, so CI can test the engine without the data pack."""
import os
import pytest

from navigator.canton import CantonGeneral, CantonRule, CantonTable, default_table, parse_general
from navigator.facts import VACCINES


@pytest.fixture(scope="session")
def pack_table():
    if not os.environ.get("DATAPACK_DIR"):
        pytest.skip("DATAPACK_DIR not set: the data pack stays outside the repo")
    t = default_table()
    if t is None:
        pytest.skip("cantonal table not found under DATAPACK_DIR")
    return t


def _general(code, text):
    return CantonGeneral(code, f"Synthetic {code}", text, "synthetic", "", "01.01.2026", "", "test", **parse_general(text))


@pytest.fixture(scope="session")
def synth_table():
    """Invented rules, one canton per behaviour the engine must handle."""
    t = CantonTable()
    spec = {  # canton: (general conditions text, permission per vaccine or default)
        "ZH": ("Adults 16 and over. Excluded here: pregnant clients unless prescribed by their doctor, any immunodeficiency, any autoimmune condition.", {}),
        "BS": ("Persons from 16, all plan vaccinations.", {}),
        "BE": ("Healthy persons from 16.", {}),
        "VS": ("Clients aged 16 or more; screen each one for the risk of side effects first.", {}),
        "GR": ("Persons from 16.", {"herpes_zoster": "followup_doses_only", "dtp_booster": "followup_doses_only"}),
        "NE": ("Persons from 16.", {"pneumococcal": "doctor_needed", "rsv": "doctor_needed"}),
        "TI": ("Not for pregnancy or for immunocompromised clients. Vaccine and service are paid by patient directly.", {}),
        "SH": ("Adults 16 and over. Rules for this canton were not checked; we assume healthy clients who are not pregnant.",
               {"herpes_zoster": "followup_doses_only"}),
    }
    for code, (text, perms) in spec.items():
        t.general[code] = _general(code, text)
        for v in VACCINES:
            t.rules[(code, v)] = CantonRule(code, v, perms.get(v, "allowed"), 16, "", "", "", "test", "synthetic", "", "01.01.2026")
    return t


@pytest.fixture(autouse=True)
def _no_row_locating(monkeypatch):
    """booklet.read locates rows through a second local model call; tests that read a booklet stub the reader only, so
    locating stays off unless a test turns it on (test_booklet_locate)."""
    monkeypatch.setenv("BOOKLET_LOCATE", "0")
