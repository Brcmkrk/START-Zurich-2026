"""Cantonal table loader. Reads 02_Cantonal_table.xlsx from DATAPACK_DIR at runtime (stdlib only, no pack content in
the repo). Each (canton, vaccine) row keeps its own source, date and status so every pharmacy verdict is cited."""
import os, re, zipfile
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from functools import lru_cache

NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
      "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships"}

TABLE_VACCINE = {
    "Influenza": "influenza", "COVID-19": "covid19", "TBE (FSME)": "tbe",
    "Herpes zoster (shingles)": "herpes_zoster", "Diphtheria-tetanus-pertussis booster (± polio)": "dtp_booster",
    "Pneumococcal": "pneumococcal", "Meningococcal": "meningococcal_acwy", "RSV": "rsv",
}
CANTONS = ["AG", "AI", "AR", "BE", "BL", "BS", "FR", "GE", "GL", "GR", "JU", "LU", "NE", "NW", "OW", "SG", "SH", "SO",
           "SZ", "TG", "TI", "UR", "VD", "VS", "ZG", "ZH"]


@dataclass(frozen=True)
class CantonRule:
    canton: str
    vaccine: str
    permission: str  # allowed | doctor_needed | followup_doses_only
    min_age: int | None
    prescription: str
    note: str
    pharmasuisse: str
    status: str
    source: str
    url: str
    source_date: str
    permission_raw: str = ""  # the cells as written in the sheet, for the citation quote
    min_age_raw: str = ""


@dataclass(frozen=True)
class CantonGeneral:
    canton: str
    name: str
    conditions: str
    source: str
    url: str
    source_date: str
    second_check: str
    status: str
    # parsed flags
    excludes_pregnancy: bool = False
    pregnancy_with_prescription: bool = False
    excludes_immunodeficiency: bool = False
    excludes_autoimmune: bool = False
    healthy_only: bool = False
    side_effect_risk_only: bool = False
    pre_reform_prescription_for_reimbursement: bool = False
    patient_pays: bool = False
    assumed: bool = False  # the table did not verify the canton's general conditions and assumes them


def parse_general(text: str) -> dict:
    t = text.lower()
    return {
        "excludes_pregnancy": bool(re.search(r"pregnan", t)) and not re.search(r"pregnan[a-z]* is not", t),
        "pregnancy_with_prescription": "unless prescribed" in t,
        "excludes_immunodeficiency": bool(re.search(r"immunodeficien|immunocompromised", t)),
        "excludes_autoimmune": "autoimmune" in t,
        "healthy_only": bool(re.search(r"\bhealthy\b|without particular (vaccination )?risk(?! of side)|no vaccine-specific health risk|without particular risks", t)),
        "side_effect_risk_only": "risk of side effects" in t,
        "pre_reform_prescription_for_reimbursement": "prescription is needed" in t,
        "patient_pays": "paid by patient" in t,
        "assumed": "not checked" in t or bool(re.search(r"\bassume", t)),
    }


def _read_xlsx(path: str) -> dict[str, list[list[str]]]:
    with zipfile.ZipFile(path) as z:
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall("m:si", NS):
                shared.append("".join(x.text or "" for x in si.iter(f"{{{NS['m']}}}t")))
        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        target = {r.get("Id"): r.get("Target") for r in rels}
        out = {}
        for s in wb.find("m:sheets", NS):
            rid = s.get(f"{{{NS['r']}}}id")
            t = target[rid].lstrip("/")
            p = t if t.startswith("xl/") else "xl/" + t
            root = ET.fromstring(z.read(p))
            rows = []
            for row in root.iter(f"{{{NS['m']}}}row"):
                cells = {}
                for cnode in row.findall("m:c", NS):
                    ref = cnode.get("r")
                    col = 0
                    for ch in re.match(r"[A-Z]+", ref).group(0):
                        col = col * 26 + ord(ch) - 64
                    v = cnode.find("m:v", NS)
                    typ = cnode.get("t")
                    if typ == "s" and v is not None:
                        val = shared[int(v.text)]
                    elif typ == "inlineStr":
                        val = "".join(x.text or "" for x in cnode.iter(f"{{{NS['m']}}}t"))
                    else:
                        val = v.text if v is not None else ""
                    cells[col] = val
                if cells:
                    rows.append([cells.get(i, "") for i in range(1, max(cells) + 1)])
            out[s.get("name")] = rows
        return out


def _perm(value: str) -> str:
    v = value.strip().lower()
    if v.startswith("allowed"):
        return "allowed"
    if v.startswith("follow-up"):
        return "followup_doses_only"
    return "doctor_needed"


@dataclass
class CantonTable:
    rules: dict = field(default_factory=dict)  # (canton, vaccine) -> CantonRule
    general: dict = field(default_factory=dict)  # canton -> CantonGeneral
    freeze_date: str = "02.12.2026"

    def rule(self, canton: str, vaccine: str) -> CantonRule | None:
        return self.rules.get((canton, vaccine))


def load_table(path: str) -> CantonTable:
    sheets = _read_xlsx(path)
    tab = CantonTable()
    rows = sheets["Rules"]
    head = rows[0]
    ix = {h: i for i, h in enumerate(head)}
    for r in rows[1:]:
        r = r + [""] * (len(head) - len(r))
        canton, vac = r[ix["Canton"]], TABLE_VACCINE.get(r[ix["Vaccine"]])
        if not canton or not vac:
            continue
        age = r[ix["Min. age"]].strip()
        tab.rules[(canton, vac)] = CantonRule(
            canton, vac, _perm(r[ix["Pharmacist may vaccinate"]]), int(float(age)) if re.fullmatch(r"\d+(\.0)?", age) else None,
            r[ix["Prescription needed"]], r[ix["Vaccine-specific note"]], r[ix["pharmaSuisse 11.11.2026"]],
            r[ix["Status"]], r[ix["Source"]], r[ix["Source URL"]], r[ix["Source date"]],
            r[ix["Pharmacist may vaccinate"]], age)
    rows = sheets["Cantons"]
    head = rows[0]
    ix = {h: i for i, h in enumerate(head)}
    for r in rows[1:]:
        r = r + [""] * (len(head) - len(r))
        if not r[0]:
            continue
        text = r[ix["General conditions"]]
        tab.general[r[0]] = CantonGeneral(r[0], r[ix["Canton name"]], text, r[ix["Source"]], r[ix["Source URL"]],
                                          r[ix["Source date"]], r[ix["Second check"]], r[ix["Status"]], **parse_general(text))
    return tab


@lru_cache(maxsize=1)
def default_table() -> CantonTable | None:
    d = os.environ.get("DATAPACK_DIR")
    if not d:
        return None
    p = os.path.join(d, "02_Cantonal_table.xlsx")
    return load_table(p) if os.path.exists(p) else None
