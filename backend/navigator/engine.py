"""decide(): request dict -> decision dict (contracts/openapi.yaml). Pure function of the facts, the coded rules and
the cantonal table. The question is chosen by evaluating the rules over each candidate value of every unknown fact
and keeping the fact whose answer changes the most verdicts."""
import hashlib, json
from datetime import date

from . import ENGINE_VERSION, sources as S
from .canton import CANTONS, default_table
from .conditions import CONDITIONS
from .facts import Patient, Dose, VACCINES, TODAY
from .i18n import text, LABELS, CALC, QUESTIONS, LANG_IX, fmt_date
from .rules import RULES, Result, V

CANDIDATES = {  # field -> values to try (order = priority on ties)
    "immunodeficiency": ["none", "moderate", "severe"],
    "pregnant": [False, True],
    "vaccination_record_available": [True, False],
    "nursing_home_resident": [False, True],
    "stays_in_tbe_area": [False, True],
    "contact_with_risk_persons": [False, True],
}


class InputError(ValueError):
    def __init__(self, msg, field=None):
        super().__init__(msg)
        self.field = field


def _date(v, field):
    if v in (None, ""):
        return None
    try:
        return date.fromisoformat(v) if isinstance(v, str) else v
    except ValueError:
        raise InputError(f"Invalid date '{v}', use YYYY-MM-DD.", field)


def parse_patient(d: dict) -> Patient:
    canton = (d.get("canton") or "").upper()
    if canton not in CANTONS:
        raise InputError(f"Unknown canton code '{d.get('canton')}'. Use one of the 26 two-letter codes from /api/meta.",
                         "patient.canton")
    conds = d.get("conditions")
    if conds is not None:
        bad = [c for c in conds if c not in CONDITIONS]
        if bad:
            raise InputError(f"Unknown condition codes {bad}; see /api/meta.", "patient.conditions")
        conds = tuple(conds)
    imm = d.get("immunodeficiency")
    if imm not in (None, "none", "moderate", "severe"):
        raise InputError("immunodeficiency must be none, moderate, severe or null.", "patient.immunodeficiency")
    hist = tuple(Dose(h["vaccine"], _date(h["date"], "patient.history.date"), h.get("product"),
                      h.get("source", "booklet"), h.get("confirmed", True)) for h in d.get("history") or [])
    p = Patient(canton=canton, birth_date=_date(d.get("birth_date"), "patient.birth_date"), age_years=d.get("age_years"),
                pregnant=d.get("pregnant"), pregnancy_week=d.get("pregnancy_week"),
                due_date=_date(d.get("due_date"), "patient.due_date"), immunodeficiency=imm, conditions=conds,
                nursing_home_resident=d.get("nursing_home_resident"),
                vaccination_record_available=d.get("vaccination_record_available"),
                contact_with_risk_persons=d.get("contact_with_risk_persons"),
                stays_in_tbe_area=d.get("stays_in_tbe_area"), injury=d.get("injury"), history=hist)
    if p.birth_date is None and p.age_years is None:
        raise InputError("Give birth_date or age_years.", "patient.birth_date")
    if p.birth_date and p.birth_date > TODAY:
        raise InputError("birth_date is after today.", "patient.birth_date")
    return p


def evaluate(p: Patient, vaccines, table, ipv=False) -> dict[str, Result]:
    out = {}
    for v in vaccines:
        if (p.age() or 0) < 16 and p.age() is not None:
            from .rules import _young
            out[v] = _young(p, v, table)
        elif v == "dtp_booster":
            out[v] = RULES[v](p, table, product_has_ipv=ipv)
        else:
            out[v] = RULES[v](p, table)
    return out


def signature(res: dict[str, Result]) -> dict:
    return {f"{v}.{k}": getattr(r, a).value for v, r in res.items()
            for k, a in (("recommended", "recommended"), ("pharmacy", "pharmacy"), ("coverage.today", "today"),
                         ("coverage.from_2027_01_01", "from_2027"))}


def best_question(p: Patient, vaccines, table, ipv, base_sig):
    best = None
    for field, values in CANDIDATES.items():
        if getattr(p, field) is not None:
            continue
        if field == "pregnant" and (p.age() or 0) >= 50:
            continue
        if field == "stays_in_tbe_area" and p.canton != "TI":
            continue
        changed = set()
        for val in values:
            sig = signature(evaluate(p.with_(**{field: val}), vaccines, table, ipv))
            changed |= {k for k in sig if sig[k] != base_sig[k]}
        if changed and (best is None or len(changed) > len(best[1])):
            best = (field, changed, values)
    # conditions: try each code alone
    if p.conditions is None:
        changed, codes = set(), []
        base_none = signature(evaluate(p.with_(conditions=()), vaccines, table, ipv))
        for code in CONDITIONS:
            sig = signature(evaluate(p.with_(conditions=(code,)), vaccines, table, ipv))
            diff = {k for k in sig if sig[k] != base_none[k]} | {k for k in base_none if base_none[k] != base_sig[k]}
            if diff:
                changed |= diff
                codes.append(code)
        if changed and (best is None or len(changed) > len(best[1])):
            best = ("conditions", changed, codes)
    if p.pregnant and p.pregnancy_week is None:
        sig = signature(evaluate(p.with_(pregnancy_week=34, due_date=date(2027, 1, 15)), vaccines, table, ipv))
        changed = {k for k in sig if sig[k] != base_sig[k]}
        if changed and best is None:
            best = ("pregnancy_week", changed, None)
    return best


def render_v(v: V, lang: str) -> dict:
    return {"value": v.value, "rule_id": v.rule_id, "reason": text(v.key, lang, v.params),
            "citations": [c.to_json() for c in dict.fromkeys(v.cites)]}


def render_calc(r: Result, lang: str) -> list:
    out = []
    li = LANG_IX.get(lang, 0)
    for key, params, rule_id in r.calc:
        label = CALC.get(key, (key,) * 3)[li]
        val = ", ".join(f"{k}={fmt_date(v, lang)}" for k, v in params.items() if v is not None)
        out.append({"step": label, "value": val, "rule_id": rule_id})
    return out


def decide(req: dict, table=None) -> dict:
    table = table or default_table()
    lang = req.get("language") or "de"
    if lang not in LANG_IX:
        raise InputError("language must be de, fr, en or it.", "language")
    today = req.get("today") or TODAY.isoformat()
    if today != TODAY.isoformat():
        raise InputError("This prototype evaluates the case date 2026-12-05 only.", "today")
    vaccines = req.get("vaccines") or VACCINES
    bad = [v for v in vaccines if v not in VACCINES]
    if bad:
        raise InputError(f"Unknown vaccines {bad}.", "vaccines")
    ipv = bool(req.get("product_has_ipv"))
    p = parse_patient(req.get("patient") or {})
    res = evaluate(p, vaccines, table, ipv)
    sig = signature(res)
    q = best_question(p, vaccines, table, ipv, sig)
    li = LANG_IX[lang]
    question = None
    if q:
        field, changed, values = q
        qtext, opts = QUESTIONS[field]
        if field == "conditions":
            options = [{"value": c, "label": CONDITIONS[c][["de", "fr", "en"][li]]} for c in values]
        elif opts:
            options = [{"value": v, "label": opts[v][li]} for v in values]
        else:
            options = []
        question = {"field": field, "text": qtext[li], "options": options, "changes": sorted(changed)}
    vacs = []
    for v in vaccines:
        r = res[v]
        vacs.append({
            "vaccine": v, "label": LABELS[v][li], "status": r.status,
            "recommended": render_v(r.recommended, lang), "pharmacy": render_v(r.pharmacy, lang),
            "coverage": {"today": render_v(r.today, lang), "from_2027_01_01": render_v(r.from_2027, lang)},
            "next_due": r.next_due.isoformat() if r.next_due else None,
            "calculation": render_calc(r, lang),
            "conflicts": [{"winner": w.to_json(), "loser": l.to_json(), "precedence_rule": prec} for w, l, prec in r.conflicts],
        })
    co = None
    if len(vaccines) >= 2:
        co = {"value": "same_visit_ok", "rule_id": "coadmin.inactivated", "reason": text("coadmin_ok", lang),
              "citations": [S.D01_COADMIN.to_json()]}
    core = json.dumps({"p": repr(p), "v": vaccines, "sig": sig}, sort_keys=True, default=str)
    did = "d_" + hashlib.sha256(core.encode()).hexdigest()[:12]
    return {"decision_id": did, "today": today, "language": lang,
            "rules_version": f"datapack-2026-12-02 / engine {ENGINE_VERSION}",
            "headline": " · ".join(f"{LABELS[v][li]}: {res[v].status}" for v in vaccines),
            "question": question, "vaccines": vacs, "coadministration": co,
            "disclaimer": text("disclaimer", lang)}


def meta(table=None) -> dict:
    table = table or default_table()
    cantons = []
    for c in CANTONS:
        g = table.general.get(c) if table else None
        cantons.append({"code": c, "name": g.name if g else c})
    return {"today": TODAY.isoformat(),
            "cantons": cantons,
            "vaccines": [{"id": v, "label": {"de": LABELS[v][0], "fr": LABELS[v][1], "en": LABELS[v][2]}} for v in VACCINES],
            "conditions": [{"code": k, "label": {"de": d["de"], "fr": d["fr"], "en": d["en"]},
                            "affects": [f for f in ("flu", "covid", "pcv", "men", "rsv_high", "rsv_very_high") if d.get(f)]}
                           for k, d in CONDITIONS.items()],
            "languages": ["de", "fr", "en"],
            "sources": [{"doc_id": k, **{kk: vv for kk, vv in s.items() if kk != "file"}} for k, s in S.SOURCES.items()]}
