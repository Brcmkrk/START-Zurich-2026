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
        "ZH": ("Persons from 16. Not allowed: pregnancy (unless prescribed), immunodeficiency, autoimmune disease.", {}),
        "BS": ("Persons from 16, all plan vaccinations.", {}),
        "BE": ("Healthy persons from 16.", {}),
        "VS": ("Persons at least 16 without particular risk of side effects.", {}),
        "GR": ("Persons from 16.", {"herpes_zoster": "followup_doses_only", "dtp_booster": "followup_doses_only"}),
        "NE": ("Persons from 16.", {"pneumococcal": "doctor_needed", "rsv": "doctor_needed"}),
        "TI": ("Excluded: pregnant women, immunocompromised patients. Vaccine and act paid by patient.", {}),
        "SH": ("Persons from 16. Cantonal general conditions not checked: assume healthy, non-pregnant persons.",
               {"herpes_zoster": "followup_doses_only"}),
    }
    for code, (text, perms) in spec.items():
        t.general[code] = _general(code, text)
        for v in VACCINES:
            t.rules[(code, v)] = CantonRule(code, v, perms.get(v, "allowed"), 16, "", "", "", "test", "synthetic", "", "01.01.2026")
    return t
