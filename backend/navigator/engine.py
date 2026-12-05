"""decide(): request dict -> decision dict (contracts/openapi.yaml). Pure function of the facts, the coded rules and
the cantonal table. The question is chosen by evaluating the rules over each candidate value of every unknown fact
and keeping the fact whose answer changes the most verdicts."""
import hashlib, json, re
from dataclasses import replace
from datetime import date, timedelta

from . import ENGINE_VERSION, sources as S
from . import quotes as Q
from .canton import CANTONS, default_table
from .conditions import CONDITIONS, IMMUNO_RANK, immuno_level
from .facts import Patient, Dose, VACCINES, TODAY, REFORM, add_months, add_years, birth_window, resolve_dose_name
from .i18n import (text, LABELS, CALC, QUESTIONS, CONFIRM_OPTIONS, LANG_IX, PARAM, VALUE, STATUS, fmt_date,
                   LAST_DOSE_Q, LAST_DOSE_UNKNOWN, STATUS_NOTE, STATUS_SINCE)
from .rules import (RULES, Result, V, _young, _merge, child_rule_applies, cantonal_cite, contraindications,
                    DUE_STATUSES, next_if_given_today)

CANDIDATES = {  # field -> values to try (order = priority on ties)
    "immunodeficiency": ["none", "moderate", "severe"],
    "pregnant": [False, True],
    "vaccination_record_available": [True, False],
    "nursing_home_resident": [False, True],
    "stays_in_tbe_area": [False, True],
    "contact_with_risk_persons": [False, True],
    "dt_basic_complete": [True, False],
    "heart_failure_covid_criterion": [True, False],
}
INJURY = (None, "none", "clean_minor", "other_wound")
# Verdicts that wait for the date of the last dose when the record has none of that vaccine: the counter asks for the
# date (contract I1, field "last_dose.<vaccine>"); "unknown" there means an unknown vaccination status.
LAST_DOSE_RULES = {"dtp_booster": ("dtp.rec.last_dose",)}


class InputError(ValueError):
    def __init__(self, msg, field=None):
        super().__init__(msg)
        self.field = field


def _date(v, field):
    if v is None or v == "":
        return None
    if isinstance(v, date):
        return v
    try:
        if not isinstance(v, str):
            raise TypeError
        return date.fromisoformat(v)
    except (ValueError, TypeError):
        raise InputError(f"Invalid date '{v}', use YYYY-MM-DD.", field)


def _int(d: dict, key: str, lo: int, hi: int, field: str):
    v = d.get(key)
    if v is None:
        return None
    if isinstance(v, bool) or not isinstance(v, int) or v < lo or (hi is not None and v > hi):
        bounds = f"from {lo} to {hi}" if hi is not None else f"at least {lo}"
        raise InputError(f"{key} must be a whole number {bounds}, or null.", field)
    return v


BOOL_FIELDS = ("pregnant", "nursing_home_resident", "vaccination_record_available", "contact_with_risk_persons",
               "stays_in_tbe_area", "dt_basic_complete", "heart_failure_covid_criterion",
               "immunodeficiency_present", "pertussis_this_pregnancy", "rsv_previous_dose", "infant_rsv_antibody",
               "tbe_last_only", "severe_vaccine_reaction", "acute_illness", "egg_allergy")
DOSE_SOURCES = ("booklet", "patient", "pharmacist")
# A misspelt key ("pregnent") would otherwise drop a fact without a trace, so unknown keys are refused.
REQUEST_FIELDS = ("patient", "vaccines", "language", "today", "product_has_ipv")
PATIENT_FIELDS = ("canton", "birth_date", "age_years", "pregnant", "pregnancy_week", "due_date", "immunodeficiency",
                  "conditions", "nursing_home_resident", "vaccination_record_available", "contact_with_risk_persons",
                  "stays_in_tbe_area", "injury", "dt_basic_complete", "history", "heart_failure_covid_criterion",
                  "covid19_infection", "immunodeficiency_present", "pertussis_this_pregnancy",
                  "birth_month", "pregnancy_day", "delivery_date", "rsv_previous_dose", "infant_rsv_antibody",
                  "tbe_last_only", "tbe_dose_count", "zoster_dose_count", "severe_vaccine_reaction",
                  "acute_illness", "egg_allergy", "home_canton")
DOSE_FIELDS = ("vaccine", "date", "product", "source", "confirmed")


def _known_keys(d: dict, allowed, prefix: str):
    for k in d:
        if k not in allowed:
            raise InputError(f"Unknown field '{k}'. Allowed: {', '.join(allowed)}.", prefix + str(k))


def _dose(h, i: int) -> Dose:
    f = f"patient.history[{i}]"
    if not isinstance(h, dict) or not isinstance(h.get("vaccine"), str) or not h.get("date"):
        raise InputError("Each history entry needs vaccine (a string) and date (YYYY-MM-DD).", f)
    _known_keys(h, DOSE_FIELDS, f + ".")
    src, conf = h.get("source", "booklet"), h.get("confirmed", True)
    if src not in DOSE_SOURCES:
        raise InputError(f"source must be one of {', '.join(DOSE_SOURCES)}.", f + ".source")
    if not isinstance(conf, bool):
        raise InputError("confirmed must be true or false.", f + ".confirmed")
    product = h.get("product")
    if product is not None and not isinstance(product, str):
        raise InputError("product must be a string or null.", f + ".product")
    if resolve_dose_name(h["vaccine"]) is None and resolve_dose_name(product) is None:
        # a dose the engine cannot place would otherwise count for nothing without a trace
        raise InputError(f"Unknown vaccine name '{h['vaccine']}': use a vaccine id from /api/meta, a component "
                         "(dT, dTpa, dTpa-IPV, PCV20, PPV23, MenC), a product name, or 'other' for a vaccine "
                         "outside the eight.", f + ".vaccine")
    return Dose(h["vaccine"], _date(h["date"], f + ".date"), product, src, conf)


_INFECTION = re.compile(r"(\d{4})-(\d{2})(?:-(\d{2}))?")


def _infection(v, birth: date | None) -> str | None:
    """covid19_infection: null (unknown), "none_recent", "YYYY-MM" or "YYYY-MM-DD"; a real date, not after the case
    date and not before a known birth date (a month counts when any of its days qualifies)."""
    f = "patient.covid19_infection"
    if v is None or v == "none_recent":
        return v
    m = _INFECTION.fullmatch(v) if isinstance(v, str) else None
    if not m:
        raise InputError("covid19_infection must be none_recent, YYYY-MM, YYYY-MM-DD or null.", f)
    y, mo, d = int(m.group(1)), int(m.group(2)), m.group(3)
    try:
        lo = date(y, mo, int(d) if d else 1)
    except ValueError:
        raise InputError(f"covid19_infection '{v}' is not a calendar date.", f)
    if lo > TODAY:
        raise InputError("covid19_infection is after today.", f)
    hi = lo if d else date(y + (mo == 12), mo % 12 + 1, 1) - timedelta(days=1)
    if birth and hi < birth:
        raise InputError("covid19_infection is before birth_date.", f)
    return v


def _last_dose_answers(d: dict) -> dict:
    """Contract I1 answered the way every other question is, as a patient fact named by the question's field:
    'last_dose.<vaccine>' with a date adds the dose the patient states (confirmed), 'unknown' means an unknown
    vaccination status. A counter that maps the answer into history itself sends neither key."""
    keys = [k for k in d if isinstance(k, str) and k.startswith("last_dose.")]
    if not keys:
        return d
    d = dict(d)
    hist = list(d["history"]) if isinstance(d.get("history"), list) else d.get("history")
    for k in keys:
        value, vaccine, f = d.pop(k), k.split(".", 1)[1], "patient." + k
        if vaccine not in VACCINES:
            raise InputError(f"Unknown vaccine '{vaccine}' in {k}: use a vaccine id from /api/meta.", f)
        if value is None:
            continue
        if value == "unknown":
            d["vaccination_record_available"] = False
            continue
        _date(value, f)
        if not isinstance(hist, list):
            hist = []
        hist.append({"vaccine": vaccine, "date": value, "source": "patient", "confirmed": True})
    if hist is not None:
        d["history"] = hist
    return d


def parse_patient(d: dict) -> Patient:
    if not isinstance(d, dict):
        raise InputError("patient must be an object.", "patient")
    d = _last_dose_answers(d)
    _known_keys(d, PATIENT_FIELDS, "patient.")
    canton = d.get("canton")
    canton = canton.upper() if isinstance(canton, str) else ""
    if canton not in CANTONS:
        raise InputError(f"Unknown canton code '{d.get('canton')}'. Use one of the 26 two-letter codes from /api/meta.",
                         "patient.canton")
    home = d.get("home_canton")
    home = home.upper() if isinstance(home, str) else home
    if home is not None and home not in CANTONS:
        raise InputError(f"Unknown home canton code '{d.get('home_canton')}'. Use a two-letter code from /api/meta, or null.",
                         "patient.home_canton")
    for k in BOOL_FIELDS:
        if d.get(k) is not None and not isinstance(d[k], bool):
            raise InputError(f"{k} must be true, false or null.", f"patient.{k}")
    age = _int(d, "age_years", 0, 120, "patient.age_years")
    week = _int(d, "pregnancy_week", 1, 42, "patient.pregnancy_week")
    day = _int(d, "pregnancy_day", 0, 6, "patient.pregnancy_day")
    month = _int(d, "birth_month", 1, 12, "patient.birth_month")
    conds = d.get("conditions")
    if conds is not None and (not isinstance(conds, list) or not all(isinstance(c, str) for c in conds)):
        raise InputError("conditions must be a list of codes from /api/meta, or null.", "patient.conditions")
    if conds is not None:
        bad = [c for c in conds if c not in CONDITIONS]
        if bad:
            raise InputError(f"Unknown condition codes {bad}; see /api/meta.", "patient.conditions")
        conds = tuple(conds)
    imm = d.get("immunodeficiency")
    if imm not in (None, "none", "moderate", "severe"):
        raise InputError("immunodeficiency must be none, moderate, severe or null.", "patient.immunodeficiency")
    if d.get("history") is not None and not isinstance(d["history"], list):
        raise InputError("history must be a list of doses.", "patient.history")
    hist = tuple(_dose(h, i) for i, h in enumerate(d.get("history") or []))
    p = Patient(canton=canton, birth_date=_date(d.get("birth_date"), "patient.birth_date"), age_years=age,
                pregnant=d.get("pregnant"), pregnancy_week=week, pregnancy_day=day,
                due_date=_date(d.get("due_date"), "patient.due_date"), immunodeficiency=imm, conditions=conds,
                nursing_home_resident=d.get("nursing_home_resident"),
                vaccination_record_available=d.get("vaccination_record_available"),
                contact_with_risk_persons=d.get("contact_with_risk_persons"),
                stays_in_tbe_area=d.get("stays_in_tbe_area"), injury=d.get("injury"),
                dt_basic_complete=d.get("dt_basic_complete"), history=hist,
                heart_failure_covid_criterion=d.get("heart_failure_covid_criterion"),
                immunodeficiency_present=d.get("immunodeficiency_present"),
                pertussis_this_pregnancy=d.get("pertussis_this_pregnancy"),
                delivery_date=_date(d.get("delivery_date"), "patient.delivery_date"),
                rsv_previous_dose=d.get("rsv_previous_dose"),
                infant_rsv_antibody=d.get("infant_rsv_antibody"),
                tbe_last_only=d.get("tbe_last_only"),
                tbe_dose_count=_int(d, "tbe_dose_count", 1, None, "patient.tbe_dose_count"),
                zoster_dose_count=_int(d, "zoster_dose_count", 1, None, "patient.zoster_dose_count"),
                severe_vaccine_reaction=d.get("severe_vaccine_reaction"), acute_illness=d.get("acute_illness"),
                egg_allergy=d.get("egg_allergy"), home_canton=home)
    if p.delivery_date and p.delivery_date > TODAY:
        raise InputError("The delivery date cannot be after today.", "patient.delivery_date")
    if p.injury not in INJURY:
        raise InputError("injury must be none, clean_minor, other_wound or null.", "patient.injury")
    if p.birth_date is None and p.age_years is None:
        raise InputError("Give birth_date or age_years.", "patient.birth_date")
    if p.birth_date and p.birth_date > TODAY:
        raise InputError("birth_date is after today.", "patient.birth_date")
    p = p.with_(covid19_infection=_infection(d.get("covid19_infection"), p.birth_date))
    if p.birth_date is None:
        lo, hi = birth_window(p.age_years)
        if month is not None:
            # A birthday month can occur at both ends of the age window. Keep the range unless the year is known.
            if month != TODAY.month:
                first = date(hi.year - (month > TODAY.month), month, 1)
                lo, hi = first, add_months(first, 1) - timedelta(days=1)
        p = p.with_(birth_range=(lo, hi))
    earliest = p.birth_date or (p.birth_range[0] if p.birth_range else None)
    for i, dose in enumerate(p.history):
        # a confirmed dose cannot lie after the case date; an unconfirmed booklet reading goes through its confirm
        # question instead (the reader of a typed question already leaves a future date out and asks for it)
        if dose.confirmed and dose.date > TODAY:
            raise InputError(f"The dose on {dose.date.isoformat()} is after today ({TODAY.isoformat()}). "
                             "Check the date.", f"patient.history[{i}].date")
        # a confirmed dose cannot predate birth (with only an age: the earliest birth date that age allows); an
        # unconfirmed booklet reading goes through its confirm question, where "no" removes it. A dose the patient
        # reports is often only a year or a month, stored as its first day: refused only when its year is earlier.
        if earliest and dose.confirmed and dose.date < earliest and (
                dose.source != "patient" or dose.date.year < earliest.year):
            raise InputError(f"The dose on {dose.date.isoformat()} is dated before birth "
                             f"({'birth_date' if p.birth_date else 'the earliest birth date age_years allows'}: "
                             f"{earliest.isoformat()}). Check the date.", f"patient.history[{i}].date")
    return p


def evaluate(p: Patient, vaccines, table, ipv=False, on=TODAY) -> dict[str, Result]:
    out = {}
    for v in vaccines:
        age = p.age(on)
        if age is not None and age < 16 and not child_rule_applies(v, age):
            out[v] = _young(p, v, table, on)
        elif v == "dtp_booster":
            out[v] = RULES[v](p, table, product_has_ipv=ipv, on=on)
        else:
            out[v] = RULES[v](p, table, on=on)
        contraindications(p, out[v])
    return out


def at_reform(p: Patient) -> Patient:
    """The same person on 1 Jan 2027. Everything is as entered: the gestational age is computed for the
    evaluation date from the due date or the week entered for the case date (Patient.ga_days)."""
    return p


PREGNANCY_AGES = (16, 50)  # asked from the pharmacy minimum age (D03 p3) to below 50


def pregnancy_open(p: Patient) -> bool:
    a = p.age(TODAY)
    return p.pregnant is None and a is not None and PREGNANCY_AGES[0] <= a < PREGNANCY_AGES[1]


def verdicts(p: Patient, vaccines, table, ipv=False) -> dict[str, Result]:
    """Recommendation, pharmacy and today's coverage on 5 Dec 2026; the 2027 coverage from the same rules run on
    1 Jan 2027. Without a birth date the 2027 run is done at both possible ages and kept only where they agree.
    An unanswered pregnancy is evaluated both ways in the same manner: what it can change stays open. So are
    booklet entries not yet confirmed (confirmed: false): without them and with all of them."""
    if any(not d.confirmed for d in p.history):
        r0 = verdicts(p.with_(history=tuple(d for d in p.history if d.confirmed)), vaccines, table, ipv)
        r1 = verdicts(p.with_(history=tuple(replace(d, confirmed=True) for d in p.history)), vaccines, table, ipv)
        return {v: _merge(r0[v], r1[v], "need_confirm_dose", [S.D01_DOCUMENTED], "history_confirmed") for v in vaccines}
    if p.immunodeficiency is None and immuno_level(p) == "moderate":
        # a condition sets only the lowest level it implies; the zoster and RSV groups split moderate from severe
        # (D01 p24: low-dose methotrexate from 50, strong immunosuppression from 18), so the level stays open
        r0 = verdicts(p.with_(immunodeficiency="moderate"), vaccines, table, ipv)
        r1 = verdicts(p.with_(immunodeficiency="severe"), vaccines, table, ipv)
        return {v: _merge(r0[v], r1[v], "need_immuno_level", [S.D01_HZ_50, S.D01_HZ_18], "immunodeficiency") for v in vaccines}
    if pregnancy_open(p):
        r0 = verdicts(p.with_(pregnant=False), vaccines, table, ipv)
        r1 = verdicts(p.with_(pregnant=True), vaccines, table, ipv)
        return {v: _merge(r0[v], r1[v], "need_pregnancy", [S.D03_EX_PREG], "pregnant") for v in vaccines}
    res = evaluate(p, vaccines, table, ipv, TODAY)
    q = at_reform(p)
    if p.birth_date is None and p.age_years is not None:
        if p.birth_range:  # split the stated age's birth dates at the birthday that falls by 1 Jan 2027
            lo, hi = p.birth_range
            cut = add_years(REFORM, -(p.age_years + 1))
            if lo <= cut < hi:
                a = evaluate(q.with_(birth_range=(cut + timedelta(days=1), hi)), vaccines, table, ipv, REFORM)
                b = evaluate(q.with_(birth_range=(lo, cut)), vaccines, table, ipv, REFORM)
            else:
                a = b = evaluate(q, vaccines, table, ipv, REFORM)
        else:
            a = evaluate(q, vaccines, table, ipv, REFORM)
            b = evaluate(q.with_(age_years=p.age_years + 1), vaccines, table, ipv, REFORM)
        later = {}
        for v in vaccines:
            x, y = a[v].from_2027, b[v].from_2027
            later[v] = x if x.value == y.value else V("needs_info", "okp.birthday_2027", "okp_need_birthdate", {},
                                                     list(dict.fromkeys(x.cites + y.cites + [S.D02_AGE_DEF])))
    else:
        r = evaluate(q, vaccines, table, ipv, REFORM)
        later = {v: r[v].from_2027 for v in vaccines}
    gen = table.general.get(p.canton) if table else None
    for v in vaccines:
        res[v].from_2027 = later[v]
        if gen and gen.patient_pays and later[v].value == "covered_pharmacy":
            # the cantonal note that the patient pays predates the federal change of 1 Jan 2027 (D03): federal
            # OKP law decides who pays from that date; the canton still decides whether the pharmacy may vaccinate
            old = cantonal_cite(None, gen)
            res[v].from_2027 = V("covered_pharmacy", later[v].rule_id, "okp_pharmacy_canton_note",
                                 {"canton": p.canton, "date": gen.source_date}, later[v].cites + old)
            res[v].conflicts.append((S.D03_PHARMACY, old[0], "lex_superior"))
    return res


def signature(res: dict[str, Result]) -> dict:
    return {f"{v}.{k}": getattr(r, a).value for v, r in res.items()
            for k, a in (("recommended", "recommended"), ("pharmacy", "pharmacy"), ("coverage.today", "today"),
                         ("coverage.from_2027_01_01", "from_2027"))}


def _same(k: str, a: str, b: str) -> bool:
    """A first dose the canton leaves to the doctor and a dose the canton does not allow are the same decision at
    the counter: the doctor gives it."""
    if k.endswith(".pharmacy"):
        a, b = ("doctor_needed" if x == "followup_doses_only" else x for x in (a, b))
    return a == b


def _changes(base: dict, sig: dict) -> set:
    """Verdicts that differ, ignoring pharmacy and coverage of a vaccine that is not recommended in both."""
    out = set()
    for k in sig:
        if _same(k, sig[k], base[k]):
            continue
        v = k.split(".", 1)[0]
        if not k.endswith(".recommended") and base[f"{v}.recommended"] == sig[f"{v}.recommended"] == "not_recommended":
            continue
        out.add(k)
    return out


def _today_version(v):
    """A verdict for 5 Dec 2026 that rests on D02 (version of 1 Jan 2027) names the version in force that day."""
    if any(c.doc_id == "D02" for c in v.cites) and S.D02_VERSION not in v.cites:
        return replace(v, cites=v.cites + [S.D02_VERSION])
    return v


def best_question(p: Patient, vaccines, table, ipv, base_sig, res=None):
    """The one unknown fact whose answer changes the most verdicts (computed, not listed)."""
    best = None
    for field, values in CANDIDATES.items():
        if getattr(p, field) is not None:
            continue
        if field == "vaccination_record_available" and p.record() is not None:
            continue  # documented doses already show a record
        if field == "pregnant" and not pregnancy_open(p):
            continue
        if field == "stays_in_tbe_area" and (p.home_canton or p.canton) != "TI":
            continue
        if field == "immunodeficiency" and immuno_level(p) == "moderate":
            values = ["moderate", "severe"]
        changed = set()
        for val in values:
            changed |= _changes(base_sig, signature(verdicts(p.with_(**{field: val}), vaccines, table, ipv)))
        # On a tie, ask for the basic series when an available record has no tetanus entries.
        missing_dt_series = field == "dt_basic_complete" and p.record() is True and not p.doses("dtp_booster")
        if changed and (best is None or len(changed) > len(best[1]) or (missing_dt_series and len(changed) == len(best[1]))):
            best = (field, changed, values)
    for i, d in enumerate(p.history):  # an unconfirmed booklet entry: yes keeps it, no removes it
        if d.confirmed:
            continue
        yes = p.with_(history=tuple(replace(x, confirmed=True) if j == i else x for j, x in enumerate(p.history)))
        no = p.with_(history=tuple(x for j, x in enumerate(p.history) if j != i))
        changed = set()
        for q in (yes, no):
            changed |= _changes(base_sig, signature(verdicts(q, vaccines, table, ipv)))
        if changed and (best is None or len(changed) > len(best[1])):
            best = (f"history[{i}].confirmed", changed, [True, False])
    if p.conditions is None:  # conditions: try each code alone against "none of them"
        changed, codes = set(), []
        base_none = signature(verdicts(p.with_(conditions=()), vaccines, table, ipv))
        none_diff = _changes(base_sig, base_none)
        for code in CONDITIONS:
            implied = CONDITIONS[code].get("immuno")
            if implied and p.immunodeficiency is not None and IMMUNO_RANK[implied] > IMMUNO_RANK[p.immunodeficiency]:
                continue  # contradicts the immune status already answered
            diff = _changes(base_none, signature(verdicts(p.with_(conditions=(code,)), vaccines, table, ipv)))
            if diff:
                changed |= diff | none_diff
                codes.append(code)
        if changed and (best is None or len(changed) > len(best[1])):
            best = ("conditions", changed, codes)
    if p.record() is True:
        # the record is there but shows no dose of a vaccine whose verdict waits for the last dose: ask for its date
        res = res or verdicts(p, vaccines, table, ipv)
        for v in vaccines:
            if res[v].recommended.rule_id in LAST_DOSE_RULES.get(v, ()) and not p.doses(v):
                changed = {k for k in base_sig if k.startswith(v + ".") and base_sig[k] == "needs_info"}
                if changed and (best is None or len(changed) >= len(best[1])):
                    best = (f"last_dose.{v}", changed, None)
    if "tbe" in vaccines and (field := p.tbe_series_open()):
        changed = {k for k in base_sig if k.startswith("tbe.") and base_sig[k] == "needs_info"}
        if changed:
            return field, changed, [1, 2, 3] if field == "tbe_dose_count" else None
    if best is None and p.pregnant and p.due_date is None:
        # the due date fixes the gestational day; try every day the reported week allows (or the RSV window)
        ga = p.ga_days(TODAY)
        days = range(ga[0], ga[1] + 1) if ga else (200, 224, 252, 253)
        changed = set()
        for g in days:
            dd = TODAY + timedelta(days=280 - g)
            changed |= _changes(base_sig, signature(verdicts(p.with_(due_date=dd), vaccines, table, ipv)))
        if changed:
            best = ("due_date", changed, None)
    if best is None and p.birth_date is None:
        changed = {k for k, v in base_sig.items() if v == "needs_info"}
        res = verdicts(p, vaccines, table, ipv)
        if any(getattr(r, a).key in ("need_birthdate", "okp_need_birthdate", "dtp_need_birthdate", "men_need_birthdate")
               for r in res.values() for a in ("recommended", "from_2027")):
            best = ("birth_date", changed, None)
    return best


# A dose that is due, which the canton lets the pharmacy give, but which OKP pays from 1 Jan 2027 only on a doctor's
# order (KLV Art. 4a para 1bis exceptions, D03 p3-4): the status line names the order and why, so a case the brief
# lists as a doctor case (pregnancy, unknown status) never reads as a plain "due" at first glance.
MEDICAL_ORDER_NOTES = {"okp.art4a_1bis.pregnancy": "order_pregnancy", "okp.art4a_1bis.unknown_status": "order_unknown_status",
                       "okp.art4a_1bis.catchup": "order_catchup", "okp.art4a_1bis.post_exposure": "order_post_exposure"}


def status_note(r: Result) -> str | None:
    """The clause the status line adds after the status: a contraindication, or the doctor's order OKP needs."""
    if r.pharmacy.rule_id == "contra.anaphylaxis" and r.status == "doctor_needed":
        return "contra_anaphylaxis"
    if "+contra_acute_today" in r.pharmacy.key:
        return "contra_acute"
    if r.status in DUE_STATUSES and r.from_2027.value == "covered_with_medical_order":
        return MEDICAL_ORDER_NOTES.get(r.from_2027.rule_id)
    return None


def status_line(r: Result, li: int, capital: bool) -> str:
    s = STATUS[r.status][li]
    if r.status in STATUS_SINCE and r.next_due and r.next_due < TODAY:  # a date today says nothing
        s = STATUS_SINCE[r.status][li].format(date=fmt_date(r.next_due, ("de", "fr", "en")[li]))
    note = status_note(r)
    if note:
        s += ", " + STATUS_NOTE[note][li]
    return s[:1].upper() + s[1:] if capital else s


def render_v(v: V, lang: str) -> dict:
    return {"value": v.value, "rule_id": v.rule_id, "reason": text(v.key, lang, v.params),
            "citations": [c.to_json() for c in dict.fromkeys(v.cites)]}


def _val(v, lang):
    """A yes/no or a coded value in words; a count as a number (1 is not "yes"); a date in the language's format."""
    li = LANG_IX.get(lang, 0)
    if type(v) is bool or (isinstance(v, str) and v in VALUE):
        return VALUE[v][li]
    if isinstance(v, int):
        return str(v)
    return str(fmt_date(v, lang))


def render_calc(steps, lang: str) -> list:
    """Each step: its label, the facts it used and the rule; a step that carries the passage it applies cites it.
    A step whose facts are all unknown says nothing and is left out; an open-fact step (no facts) is its label."""
    out = []
    li = LANG_IX.get(lang, 0)
    for key, params, rule_id, *rest in steps:
        if params and all(v is None for v in params.values()):
            continue
        label = CALC.get(key) or (CALC["unknown_fact"] if key.startswith("unknown_") else (key,) * 3)
        val = "; ".join(f"{PARAM.get(k, (k,) * 3)[li]}: {_val(v, lang)}" for k, v in params.items() if v is not None)
        step = {"step": label[li], "value": val, "rule_id": rule_id}
        if rest and rest[0]:
            step["citations"] = [c.to_json() for c in dict.fromkeys(rest[0])]
        out.append(step)
    return out


def decide(req: dict, table=None) -> dict:
    table = table or default_table()
    if not isinstance(req, dict):
        raise InputError("Send a JSON object with patient (and optionally vaccines, language).", None)
    _known_keys(req, REQUEST_FIELDS, "")
    lang = req.get("language") or "de"
    if not isinstance(lang, str) or lang not in LANG_IX:
        raise InputError("language must be de, fr or en.", "language")
    today = req.get("today") or TODAY.isoformat()
    if today != TODAY.isoformat():
        raise InputError("This prototype evaluates the case date 2026-12-05 only.", "today")
    vaccines = req.get("vaccines")
    if vaccines is not None and not isinstance(vaccines, list):
        raise InputError("vaccines must be a list of vaccine ids from /api/meta.", "vaccines")
    vaccines = vaccines or VACCINES  # null or [] asks about all eight
    bad = [v for v in vaccines if not isinstance(v, str) or v not in VACCINES]
    if bad:
        raise InputError(f"Unknown vaccines {bad}.", "vaccines")
    ipv = req.get("product_has_ipv")
    if ipv is not None and not isinstance(ipv, bool):
        raise InputError("product_has_ipv must be true, false or null.", "product_has_ipv")
    ipv = bool(ipv)
    p = parse_patient(req.get("patient") or {})
    res = verdicts(p, vaccines, table, ipv)
    sig = signature(res)
    q = best_question(p, vaccines, table, ipv, sig, res)
    li = LANG_IX[lang]
    question = None
    if q and q[0].startswith("last_dose."):
        field, changed, _ = q
        question = {"field": field, "text": LAST_DOSE_Q[field.split(".", 1)[1]][li], "input": "date",
                    "options": [{"value": "unknown", "label": LAST_DOSE_UNKNOWN[li]}], "changes": sorted(changed)}
    elif q:
        field, changed, values = q
        m = re.fullmatch(r"history\[(\d+)\]\.confirmed", field)
        if m:
            d = p.history[int(m.group(1))]
            # an entry sent as one of the eight ids reads as its label, not "herpes_zoster"
            qtext = tuple(text("confirm_dose_q", lg, {"name": (LABELS[d.vaccine][j] if d.vaccine in LABELS else d.vaccine)
                                                      + (f" ({d.product})" if d.product else ""), "date": d.date})
                          for j, lg in enumerate(("de", "fr", "en")))
            opts = CONFIRM_OPTIONS
        else:
            qtext, opts = QUESTIONS[field]
            if field == "immunodeficiency" and "none" not in values:
                qtext = tuple(text("ask_immuno_severity", lg) for lg in ("de", "fr", "en"))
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
        if_today, if_today_step = next_if_given_today(p, v, r)
        vacs.append({
            "vaccine": v, "label": LABELS[v][li], "status": r.status, "status_text": status_line(r, li, True),
            "status_note": status_note(r),
            "recommended": render_v(r.recommended, lang), "pharmacy": render_v(r.pharmacy, lang),
            "coverage": {"today": render_v(_today_version(r.today), lang), "from_2027_01_01": render_v(r.from_2027, lang)},
            "next_due": r.next_due.isoformat() if r.next_due else None,
            "next_if_given_today": if_today.isoformat() if if_today else None,
            "calculation": render_calc(r.calc + ([if_today_step] if if_today_step else []), lang),
            "conflicts": [{"winner": w.to_json(), "loser": l.to_json(), "precedence_rule": prec} for w, l, prec in r.conflicts],
        })
    co = None
    if len(vaccines) >= 2:
        co = {"value": "same_visit_ok", "rule_id": "coadmin.inactivated", "reason": text("coadmin_ok", lang),
              "citations": [S.D01_COADMIN.to_json()]}
    core = json.dumps({"p": repr(p), "v": vaccines, "sig": sig}, sort_keys=True, default=str)
    did = "d_" + hashlib.sha256(core.encode()).hexdigest()[:12]
    # Q.finish: verdicts resting on a passage the loaded pack no longer contains become needs_info, and a French
    # answer gets the French plan passage next to each plan citation
    return Q.finish({"decision_id": did, "today": today, "language": lang,
            "rules_version": Q.rules_version(), "dataset_date": Q.dataset_date(),
            "headline": " · ".join(f"{LABELS[v][li]}: {status_line(res[v], li, False)}" for v in vaccines),
            "question": question, "vaccines": vacs, "coadministration": co,
            "disclaimer": text("disclaimer", lang)}, lang)


def meta(table=None) -> dict:
    table = table or default_table()
    cantons = []
    for c in CANTONS:
        g = table.general.get(c) if table else None
        cantons.append({"code": c, "name": g.name if g else c})
    return {"today": TODAY.isoformat(),
            "rules_version": Q.rules_version(),  # pack freeze date + hash of its files, engine version
            "source_check": Q.source_check().to_json(),
            "dataset_date": Q.dataset_date(),  # the pack's freeze date on its own, as decide() sends it  # every cited passage checked against the loaded pack
            "cantons": cantons,
            "vaccines": [{"id": v, "label": {"de": LABELS[v][0], "fr": LABELS[v][1], "en": LABELS[v][2]}} for v in VACCINES],
            "conditions": [{"code": k, "label": {"de": d["de"], "fr": d["fr"], "en": d["en"]},
                            "affects": [f for f in ("flu", "covid", "pcv", "men", "rsv_high", "rsv_very_high") if d.get(f)]}
                           for k, d in CONDITIONS.items()],
            "languages": ["de", "fr", "en"],
            "sources": [{"doc_id": k, **{kk: vv for kk, vv in s.items() if kk != "file"}} for k, s in S.SOURCES.items()]}
