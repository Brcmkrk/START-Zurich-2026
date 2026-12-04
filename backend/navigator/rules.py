"""Coded rules for the 8 case vaccines. Three separate verdicts per vaccine, because they come from three legal layers:
  recommended  BAG/EKIF Swiss vaccination plan 2026 (D01) and the RSV bulletin 2026 (D05)
  pharmacy     the canton's authorisation (HMG Art. 24 para 3) from the cantonal table (T01)
  coverage     OKP: KLV Art. 12a reference document (D02) and, from 1 Jan 2027, Art. 4a para 1bis (D03)
Every verdict names its rule and cites the passage it rests on. A fact that is unknown yields needs_info, never a guess.
"""
from dataclasses import dataclass, field
from datetime import date

from . import sources as S
from .canton import CantonTable, CantonRule
from .conditions import has, immuno_level, IMMUNO_RANK
from .facts import Patient, TODAY, REFORM, add_years, add_months
from .sources import Cite


@dataclass
class V:
    value: str
    rule_id: str
    key: str  # i18n reason key
    params: dict = field(default_factory=dict)
    cites: list = field(default_factory=list)


@dataclass
class Result:
    vaccine: str
    recommended: V
    pharmacy: V
    today: V
    from_2027: V
    status: str
    next_due: date | None = None
    calc: list = field(default_factory=list)  # (step_key, params, rule_id)
    conflicts: list = field(default_factory=list)  # (winner Cite, loser Cite, precedence key)
    indication: bool | None = None


def cantonal_cite(rule: CantonRule | None, general=None) -> list[Cite]:
    out = []
    if rule:
        quote = f"{rule.canton}|{rule.vaccine}: {rule.permission}" + (f" (min. age {rule.min_age})" if rule.min_age else "")
        if rule.note:
            quote += f"; {rule.note}"
        out.append(Cite("T01", None, f"Rules {rule.canton} · {rule.source} ({rule.source_date})", quote, rule.url or None))
    if general:
        out.append(Cite("T01", None, f"Cantons {general.canton} · {general.source} ({general.source_date})",
                        general.conditions, general.url or None))
    return out


# ---------------------------------------------------------------- pharmacy (canton) ---------------------------------
def pharmacy(p: Patient, vaccine: str, table: CantonTable | None, first_dose: bool | None,
             product_has_ipv: bool = False) -> V:
    if table is None:
        return V("needs_info", "canton.table_missing", "table_missing")
    rule = table.rule(p.canton, vaccine)
    gen = table.general.get(p.canton)
    cites = cantonal_cite(rule, gen) + [S.D03_CANTON]
    age = p.age()
    if rule is None:
        return V("needs_info", "canton.unknown", "canton_unknown", {"canton": p.canton}, cites)
    if rule.permission == "doctor_needed":
        return V("doctor_needed", f"canton.{p.canton}.{vaccine}.not_listed", "canton_not_listed", {"canton": p.canton}, cites)
    if age is None:
        return V("needs_info", "canton.min_age", "need_age", {}, cites)
    min_age = rule.min_age or 16
    if age < min_age:
        return V("doctor_needed", f"canton.{p.canton}.{vaccine}.min_age", "canton_min_age",
                 {"canton": p.canton, "min_age": min_age, "note": rule.note}, cites)
    note = (rule.note or "").lower()
    if product_has_ipv and ("ipv) not allowed" in note or "no dtpa-ipv" in note):
        return V("doctor_needed", f"canton.{p.canton}.{vaccine}.no_ipv", "canton_no_ipv", {"canton": p.canton}, cites)
    imm = immuno_level(p)
    if gen:
        if gen.excludes_pregnancy or gen.healthy_only:
            if p.pregnant is None and (age is None or age < 50):
                return V("needs_info", f"canton.{p.canton}.pregnancy", "need_pregnancy_canton", {"canton": p.canton}, cites)
            if p.pregnant and gen.excludes_pregnancy:
                key = "canton_pregnancy_rx" if gen.pregnancy_with_prescription else "canton_pregnancy"
                return V("doctor_needed", f"canton.{p.canton}.pregnancy", key, {"canton": p.canton}, cites)
        immuno_excluded = gen.excludes_immunodeficiency or gen.healthy_only or "immunocompetent" in note
        if immuno_excluded:
            if imm is None:
                return V("needs_info", f"canton.{p.canton}.immunodeficiency", "need_immuno_canton", {"canton": p.canton}, cites)
            if IMMUNO_RANK[imm] >= 1:
                return V("doctor_needed", f"canton.{p.canton}.immunodeficiency", "canton_immuno", {"canton": p.canton}, cites)
        if gen.excludes_autoimmune and p.conditions and "autoimmune_immunosuppressed" in p.conditions:
            return V("doctor_needed", f"canton.{p.canton}.autoimmune", "canton_autoimmune", {"canton": p.canton}, cites)
        if gen.healthy_only:
            if p.conditions is None:
                return V("needs_info", f"canton.{p.canton}.healthy_only", "need_conditions_canton", {"canton": p.canton}, cites)
            if p.conditions:
                return V("doctor_needed", f"canton.{p.canton}.healthy_only", "canton_healthy_only", {"canton": p.canton}, cites)
        if p.pregnant and vaccine in ("rsv", "dtp_booster", "influenza", "covid19") and not gen.excludes_pregnancy:
            pass  # canton does not exclude pregnancy; OKP still needs a medical order from 2027 (handled in coverage)
    if rule.permission == "followup_doses_only":
        if first_dose is None:
            return V("needs_info", f"canton.{p.canton}.{vaccine}.followup", "need_history_followup", {"canton": p.canton}, cites)
        if first_dose:
            return V("followup_doses_only", f"canton.{p.canton}.{vaccine}.followup", "canton_followup_first",
                     {"canton": p.canton}, cites)
        return V("allowed", f"canton.{p.canton}.{vaccine}.followup", "canton_followup_ok", {"canton": p.canton}, cites)
    return V("allowed", f"canton.{p.canton}.{vaccine}", "canton_allowed", {"canton": p.canton, "min_age": min_age}, cites)


# ---------------------------------------------------------------- coverage (OKP) ------------------------------------
def coverage(p: Patient, indication: bool | None, ind_cites: list, pharm: V, catchup_basic: bool = False,
             not_covered_key: str = "okp_no_indication", extra_today: list | None = None) -> tuple[V, V]:
    """indication: does D02 list this person's indication? Then: today (before 1 Jan 2027) only via a doctor;
    from 1 Jan 2027 the pharmacist bills OKP unless an Art. 4a para 1bis exception or the canton stops it."""
    if indication is None:
        v = V("needs_info", "okp.indication", "okp_need_info", {}, ind_cites)
        return v, v
    if not indication:
        v = V("not_covered", "okp.no_indication", not_covered_key, {}, ind_cites + [S.D02_PRINCIPLE])
        return v, v
    today = V("covered_with_medical_order", "okp.before_reform", "okp_before_reform", {},
              ind_cites + [S.D03_IN_FORCE] + (extra_today or []))
    imm = immuno_level(p)
    exceptions = []
    if imm is None:
        pass
    elif IMMUNO_RANK[imm] >= 1:
        exceptions.append(("exc_immuno", S.D03_EX_IMMUNO))
    if p.pregnant:
        exceptions.append(("exc_pregnancy", S.D03_EX_PREG))
    if p.vaccination_record_available is False:
        exceptions.append(("exc_unknown_status", S.D03_EX_UNKNOWN))
    if catchup_basic:
        exceptions.append(("exc_catchup", S.D03_EX_CATCHUP))
    if exceptions:
        key, cite = exceptions[0]
        new = V("covered_with_medical_order", "okp.art4a_1bis." + key[4:], "okp_medical_order_" + key, {},
                ind_cites + [cite])
    elif imm is None:
        new = V("needs_info", "okp.art4a_1bis.immuno", "okp_need_immuno", {}, ind_cites + [S.D03_EX_IMMUNO])
    elif (p.age() or 0) < 16:
        new = V("covered_with_medical_order", "okp.pharmacy_min_age", "okp_under16", {}, ind_cites + [S.D03_PHARMACY])
    elif pharm.value == "allowed":
        new = V("covered_pharmacy", "okp.pharmacy_2027", "okp_pharmacy", {}, ind_cites + [S.D03_PHARMACY])
    elif pharm.value == "needs_info":
        new = V("needs_info", "okp.pharmacy_2027.canton", "okp_need_canton", {}, ind_cites + [S.D03_CANTON])
    else:
        new = V("covered_with_medical_order", "okp.canton_not_pharmacy", "okp_canton_doctor", {},
                ind_cites + [S.D03_CANTON])
    return today, new


def _status(rec: V, pharm: V, due: str | None) -> str:
    if rec.value == "not_recommended":
        return "not_recommended"
    if rec.value == "due_later":
        return "due_later"
    if due == "up_to_date":
        return "up_to_date"
    if due == "due_later":
        return "due_later"
    if rec.value == "needs_info" or due == "needs_info":
        return "info_missing"
    if pharm.value in ("doctor_needed", "followup_doses_only"):
        return "doctor_needed"
    if pharm.value == "needs_info":
        return "info_missing"
    if rec.value == "optional_on_request":
        return "on_request"
    return {"booster": "booster_due", "catch_up": "catch_up"}.get(due, "due_now")


def _young(p: Patient, vaccine: str, table) -> Result:
    v = V("needs_info", "scope.under16", "under16", {}, [S.D03_PHARMACY])
    ph = V("doctor_needed", "canton.min_age", "canton_min_age", {"canton": p.canton, "min_age": 16, "note": ""}, [S.D03_PHARMACY])
    return Result(vaccine, v, ph, v, v, "doctor_needed")


# ---------------------------------------------------------------- vaccines ------------------------------------------
def influenza(p: Patient, table) -> Result:
    age = p.age()
    calc = [("age", {"age": age, "birth": p.birth_date}, None)]
    flu_risk = has(p.conditions, "flu")
    imm = immuno_level(p)
    reasons = []
    if age is not None and age >= 65:
        reasons.append(("flu_age65", S.D01_FLU_65))
    if p.pregnant:
        reasons.append(("flu_pregnant", S.D01_FLU_PREG))
    if flu_risk or (imm is not None and IMMUNO_RANK[imm] >= 1):
        reasons.append(("flu_chronic", S.D01_FLU_CHRONIC))
    if p.nursing_home_resident:
        reasons.append(("flu_nursing", S.D01_FLU_NURSING))
    if reasons:
        rec = V("recommended", "flu.rec." + reasons[0][0][4:], reasons[0][0], {}, [c for _, c in reasons])
    elif p.contact_with_risk_persons:
        rec = V("recommended", "flu.rec.contact", "flu_contact", {}, [S.D01_FLU_CONTACT])
    else:
        rec = V("optional_on_request", "flu.rec.on_request", "flu_on_request", {}, [S.D01_FLU_WISH])
    calc.append(("flu_basis", {"basis": rec.key}, rec.rule_id))
    # OKP indication (D02 4.6): age 65+, pregnancy, risk list, nursing home. Contacts and wish are not covered.
    ind_parts = [age is not None and age >= 65, bool(p.pregnant), bool(flu_risk),
                 imm is not None and IMMUNO_RANK[imm] >= 1, bool(p.nursing_home_resident)]
    if any(ind_parts):
        ind = True
    elif age is None or p.conditions is None or imm is None or p.nursing_home_resident is None or (p.pregnant is None and age < 50):
        ind = None
    else:
        ind = False
    ind_cites = [S.D02_FLU_65, S.D02_FLU_RISK, S.D02_FLU_PREG, S.D02_FLU_NURSING]
    season_start = date(TODAY.year if TODAY.month >= 9 else TODAY.year - 1, 9, 1)
    this_season = [d for d in p.doses("influenza") if d.date >= season_start]
    due = "up_to_date" if this_season else "due"
    calc.append(("flu_season", {"season_start": season_start, "done": bool(this_season)}, "flu.season"))
    ph = pharmacy(p, "influenza", table, first_dose=None)
    today, new = coverage(p, ind, ind_cites, ph)
    return Result("influenza", rec, ph, today, new, _status(rec, ph, due), None, calc, indication=ind)


def covid19(p: Patient, table) -> Result:
    age = p.age()
    calc = [("age", {"age": age, "birth": p.birth_date}, None)]
    risk = has(p.conditions, "covid")
    imm = immuno_level(p)
    sev = imm is not None and IMMUNO_RANK[imm] >= 1
    preg_ok = None
    if p.pregnant:
        preg_ok = None if p.pregnancy_week is None else p.pregnancy_week >= 13
    if age is not None and age >= 65:
        rec = V("recommended", "covid.rec.age65", "covid_age65", {}, [S.D01_COVID_65])
    elif risk or sev:
        rec = V("recommended", "covid.rec.risk", "covid_risk", {}, [S.D01_COVID_RISK])
    elif p.pregnant and preg_ok:
        rec = V("recommended", "covid.rec.pregnant", "covid_pregnant", {}, [S.D01_COVID_PREG])
    elif p.pregnant and preg_ok is None:
        rec = V("needs_info", "covid.rec.pregnant", "need_pregnancy_week", {}, [S.D01_COVID_PREG])
    elif age is None or p.conditions is None or imm is None or (p.pregnant is None and age < 50):
        turns65 = p.birthday(65)
        rec = V("needs_info", "covid.rec.risk", "covid_need_risk", {}, [S.D01_COVID_65, S.D01_COVID_RISK])
    else:
        turns65 = p.birthday(65)
        if turns65 and turns65 > TODAY and (turns65 - TODAY).days <= 120:
            rec = V("due_later", "covid.rec.age65", "covid_due_65", {"date": turns65}, [S.D01_COVID_65, S.D02_AGE_DEF])
        else:
            rec = V("not_recommended", "covid.rec.none", "covid_not_rec", {}, [S.D01_COVID_65, S.D01_COVID_RISK])
    last = p.doses("covid19")
    due, nd = "due", None
    if last:
        nd = add_months(last[-1].date, 6)
        if nd > TODAY:
            due = "due_later"
        calc.append(("covid_6m", {"last": last[-1].date, "next": nd}, "covid.interval6m"))
    ind = rec.value == "recommended" if rec.value != "needs_info" else None
    if rec.value == "due_later":
        ind = False
    ph = pharmacy(p, "covid19", table, first_dose=None)
    today, new = coverage(p, ind, [S.D02_COVID_65, S.D02_COVID_RISK, S.D02_COVID_PREG], ph)
    if rec.value == "due_later":
        new = V("covered_pharmacy" if ph.value == "allowed" else "covered_with_medical_order", "okp.age65_on_birthday",
                "okp_from_birthday", {"date": rec.params["date"]}, [S.D02_COVID_65, S.D02_AGE_DEF, S.D03_PHARMACY])
    return Result("covid19", rec, ph, today, new, _status(rec, ph, due), nd if due == "due_later" else rec.params.get("date"),
                  calc, indication=ind)


def tbe(p: Patient, table) -> Result:
    age = p.age()
    calc = []
    if p.canton == "TI":
        if p.stays_in_tbe_area is None:
            rec = V("needs_info", "tbe.rec.ticino", "tbe_need_ticino", {}, [S.D01_TBE_AREA, S.D01_TBE_WHO])
        elif p.stays_in_tbe_area:
            rec = V("recommended", "tbe.rec.visits_area", "tbe_visits", {}, [S.D01_TBE_AREA, S.D01_TBE_WHO])
        else:
            rec = V("not_recommended", "tbe.rec.ticino_only", "tbe_ticino_only", {}, [S.D01_TBE_AREA, S.D01_TBE_NONE])
    else:
        rec = V("recommended", "tbe.rec.resident", "tbe_resident", {"canton": p.canton}, [S.D01_TBE_AREA, S.D01_TBE_WHO])
    doses = p.doses("tbe")
    n = len(doses)
    nd, due = None, None
    if n == 0:
        if p.vaccination_record_available is None and not p.history:
            due = "needs_info"
        else:
            due, nd = "catch_up", TODAY
    elif n == 1:
        due, nd = "catch_up", add_months(doses[0].date, 1)
    elif n == 2:
        due, nd = "catch_up", add_months(doses[0].date, 6)
    else:
        nd = add_years(doses[-1].date, 10)
        due = "booster" if nd <= TODAY else "up_to_date"
    calc.append(("tbe_doses", {"n": n, "last": doses[-1].date if doses else None, "next": nd}, "tbe.schedule"))
    if due in ("catch_up",) and nd and nd > TODAY:
        due = "due_later"
    ind = {"recommended": True, "not_recommended": False}.get(rec.value)
    ph = pharmacy(p, "tbe", table, first_dose=(n == 0) if due != "needs_info" else None)
    today, new = coverage(p, ind, [S.D02_TBE, S.D02_TBE_BOOST], ph)
    if due == "up_to_date":
        new_note = None
    return Result("tbe", rec, ph, today, new, _status(rec, ph, due), nd, calc, indication=ind)


def herpes_zoster(p: Patient, table) -> Result:
    age = p.age()
    imm = immuno_level(p)
    calc = [("age", {"age": age, "birth": p.birth_date}, None)]
    t65 = p.birthday(65)
    if age is None:
        rec = V("needs_info", "hz.rec.age", "need_age", {}, [S.D01_HZ_65])
    elif age >= 65:
        rec = V("recommended", "hz.rec.age65", "hz_age65", {}, [S.D01_HZ_65, S.D01_HZ_SCHEME])
    elif imm == "severe" and age >= 18:
        rec = V("recommended", "hz.rec.age18_severe", "hz_severe", {}, [S.D01_HZ_18])
    elif imm == "moderate" and age >= 50:
        rec = V("recommended", "hz.rec.age50_immunodeficiency", "hz_age50", {}, [S.D01_HZ_50])
    elif imm is None and age >= 18:
        rec = V("needs_info", "hz.rec.age50_immunodeficiency", "hz_need_immuno",
                {"t65": t65}, [S.D01_HZ_50, S.D01_HZ_18, S.D01_HZ_65])
    else:
        rec = V("due_later", "hz.rec.age65", "hz_due_65", {"date": t65}, [S.D01_HZ_65])
    calc.append(("hz_rule", {"t65": t65, "imm": imm}, rec.rule_id))
    doses = p.doses("herpes_zoster")
    live = [d for d in p.history if d.counts_for == "zoster_live"]
    nd, due = None, None
    if len(doses) >= 2:
        due = "up_to_date"
    elif len(doses) == 1:
        nd = add_months(doses[0].date, 2)
        due = "catch_up" if nd <= TODAY else "due_later"
    else:
        due = "due"
        if live:
            nd = add_months(live[-1].date, 2)
            if nd > TODAY:
                due = "due_later"
    calc.append(("hz_doses", {"n": len(doses), "next": nd}, "hz.schedule"))
    ind = {"recommended": True, "not_recommended": False, "due_later": False}.get(rec.value)
    ph = pharmacy(p, "herpes_zoster", table, first_dose=len(doses) == 0)
    today, new = coverage(p, ind, [S.D02_HZ_65, S.D02_HZ_50, S.D02_HZ_LIMIT], ph)
    if rec.value == "due_later" and t65 and (t65 - TODAY).days <= 31:
        new = V("covered_pharmacy" if ph.value == "allowed" else "covered_with_medical_order", "okp.age65_on_birthday",
                "okp_from_birthday", {"date": t65}, [S.D02_HZ_65, S.D02_AGE_DEF, S.D03_PHARMACY])
    return Result("herpes_zoster", rec, ph, today, new, _status(rec, ph, due),
                  nd or (rec.params.get("date") if rec.value == "due_later" else None), calc, indication=ind)


def dtp_booster(p: Patient, table, product_has_ipv: bool = False) -> Result:
    age = p.age()
    imm = immuno_level(p)
    calc = [("age", {"age": age, "birth": p.birth_date}, None)]
    doses = p.doses("dtp_booster")
    conflicts = []
    if p.injury == "other_wound":
        conflicts.append((S.D03_TETANUS_OK, S.D02_DT_INJURY, "lex_superior"))
    if p.pregnant:
        rec = V("recommended", "dtp.rec.pregnancy", "dtp_pregnancy", {}, [S.D02_PERT_PREG, S.D01_PERT_PREG])
        ph = pharmacy(p, "dtp_booster", table, first_dose=len(doses) == 0, product_has_ipv=product_has_ipv)
        today, new = coverage(p, True, [S.D02_PERT_PREG], ph)
        return Result("dtp_booster", rec, ph, today, new, _status(rec, ph, "booster"), None, calc, conflicts, True)
    if not doses:
        if p.vaccination_record_available is None:
            rec = V("needs_info", "dtp.rec.last_dose", "dtp_need_last", {}, [S.D01_DT_ADULT])
            ph = pharmacy(p, "dtp_booster", table, first_dose=None, product_has_ipv=product_has_ipv)
            v = V("needs_info", "okp.indication", "okp_need_info", {}, [S.D02_DT_25_64])
            return Result("dtp_booster", rec, ph, v, v, "info_missing", None, calc, conflicts, None)
        # no documented dose: unknown status, catch-up of basic immunisation needs a medical assessment
        rec = V("recommended", "dtp.rec.unknown_status", "dtp_unknown_status", {}, [S.D01_DT_ADULT, S.D03_EX_UNKNOWN])
        ph = pharmacy(p, "dtp_booster", table, first_dose=True, product_has_ipv=product_has_ipv)
        ph = V("doctor_needed", "dtp.catchup_doctor", "dtp_catchup_doctor", {}, ph.cites + [S.D03_EX_CATCHUP])
        today, new = coverage(p, True, [S.D02_DT_25_64], ph, catchup_basic=True)
        return Result("dtp_booster", rec, ph, today, new, "doctor_needed", None, calc, conflicts, True)
    last = doses[-1].date
    age_last = p.age_at(last)
    if age is None:
        interval, rule, cite = None, "dtp.rec.age", S.D01_DT_ADULT
    elif age < 25:
        interval, rule, cite = 10, "dtp.rec.16_24", S.D02_DT_16_24
    elif age < 65:
        if imm is not None and IMMUNO_RANK[imm] >= 1:
            interval, rule, cite = 10, "dtp.rec.immuno", S.D02_DT_IMMUNO
        else:
            interval, rule, cite = 20, "dtp.rec.25_64", S.D02_DT_25_64
    else:
        if age_last is not None and age_last >= 65:
            interval, rule, cite = 10, "dtp.rec.65plus", S.D02_DT_65
        else:
            interval, rule, cite = 20, "dtp.rec.65_after_pre65_dose", S.D01_DT_65
    nd = add_years(last, interval) if interval else None
    # the once-only dTpa at 25: due if no dose on or after the 25th birthday and the person is 25 or older
    t25 = p.birthday(25)
    if age is not None and age >= 25 and t25 and last < t25 and age < 65:
        nd = min(nd, t25) if nd else t25
        rule = "dtp.rec.age25_dtpa"
    calc.append(("dtp_interval", {"last": last, "age_last": age_last, "interval": interval, "next": nd}, rule))
    if nd is None:
        rec = V("needs_info", rule, "need_age", {}, [cite])
        due = "needs_info"
    elif nd <= TODAY:
        rec = V("recommended", rule, "dtp_due", {"last": last, "interval": interval, "next": nd}, [cite, S.D01_DT_ADULT])
        due = "booster"
    else:
        rec = V("due_later", rule, "dtp_due_later", {"last": last, "interval": interval, "next": nd}, [cite, S.D01_DT_ADULT])
        due = "up_to_date"
    ph = pharmacy(p, "dtp_booster", table, first_dose=False, product_has_ipv=product_has_ipv)
    ind = rec.value == "recommended" if rec.value != "needs_info" else None
    today, new = coverage(p, ind, [cite], ph)
    return Result("dtp_booster", rec, ph, today, new, _status(rec, ph, due), nd, calc, conflicts, ind)


def pneumococcal(p: Patient, table) -> Result:
    age = p.age()
    calc = [("age", {"age": age, "birth": p.birth_date}, None)]
    risk = has(p.conditions, "pcv")
    imm = immuno_level(p)
    risk = risk or (imm is not None and IMMUNO_RANK[imm] >= 1) if risk is not None else (True if imm and IMMUNO_RANK[imm] >= 1 else None)
    pcv = [d for d in p.history if d.counts_for == "pneumococcal" and d.confirmed]
    ppv = [d for d in p.history if d.counts_for == "ppv23" and d.confirmed]
    kinds = {d.kind for d in pcv}
    extra_ind = False
    if age is not None and age >= 65:
        if kinds & {"pcv20", "pcv21"}:
            rec = V("not_recommended", "pcv.rec.done", "pcv_done", {}, [S.D01_PCV_65])
        elif kinds & {"pcv13", "pcv15"}:
            last = max(d.date for d in pcv)
            ok = add_years(last, 1) <= TODAY
            rec = V("recommended" if ok else "due_later", "pcv.rec.supplement", "pcv_supplement",
                    {"date": add_years(last, 1)}, [S.D01_PCV_65])
            extra_ind = any(date(2023, 1, 1) <= d.date <= date(2025, 12, 31) for d in pcv)
        elif ppv and add_years(max(d.date for d in ppv), 1) > TODAY:
            rec = V("due_later", "pcv.rec.after_ppv23", "pcv_after_ppv23", {"date": add_years(max(d.date for d in ppv), 1)}, [S.D01_PCV_PPV23])
        elif not pcv and p.vaccination_record_available is None and not p.history:
            rec = V("recommended", "pcv.rec.age65", "pcv_age65", {}, [S.D01_PCV_65])
        else:
            rec = V("recommended", "pcv.rec.age65", "pcv_age65", {}, [S.D01_PCV_65])
    elif age is not None and age >= 18 and risk:
        rec = V("recommended", "pcv.rec.risk", "pcv_risk", {}, [S.D01_PCV_65, S.D02_PCV_RISK])
    elif age is None or risk is None:
        rec = V("needs_info", "pcv.rec.risk", "pcv_need_risk", {}, [S.D01_PCV_65, S.D02_PCV_RISK])
    else:
        rec = V("not_recommended", "pcv.rec.none", "pcv_not_rec", {"t65": p.birthday(65)}, [S.D01_PCV_65])
    ind = {"recommended": True, "not_recommended": False, "due_later": False}.get(rec.value)
    if rec.rule_id == "pcv.rec.supplement" and rec.value == "recommended":
        ind = extra_ind
    ph = pharmacy(p, "pneumococcal", table, first_dose=not pcv)
    today, new = coverage(p, ind, [S.D02_PCV_65, S.D02_PCV_RISK, S.D02_PCV_EXTRA], ph)
    return Result("pneumococcal", rec, ph, today, new, _status(rec, ph, "due"), rec.params.get("date"), calc, indication=ind)


def meningococcal_acwy(p: Patient, table) -> Result:
    age = p.age()
    risk = has(p.conditions, "men")
    acwy = p.doses("meningococcal_acwy")
    if age is not None and 11 <= age < 20 and not acwy:
        rec = V("recommended", "men.rec.teen", "men_teen", {}, [S.D01_MEN_TEEN, S.D02_MEN_TEEN])
    elif risk:
        rec = V("recommended", "men.rec.risk", "men_risk", {}, [S.D01_MEN_RISK, S.D02_MEN_RISK])
    elif age is None or risk is None:
        rec = V("needs_info", "men.rec.risk", "men_need_risk", {}, [S.D01_MEN_RISK])
    else:
        rec = V("not_recommended", "men.rec.none", "men_not_rec", {}, [S.D01_MEN_RISK])
    calc = [("men_doses", {"n": len(acwy), "menc": any(d.counts_for == "menc" for d in p.history)}, "men.menc_not_acwy")]
    ind = {"recommended": True, "not_recommended": False}.get(rec.value)
    ph = pharmacy(p, "meningococcal_acwy", table, first_dose=not acwy)
    today, new = coverage(p, ind, [S.D02_MEN_TEEN, S.D02_MEN_RISK], ph)
    return Result("meningococcal_acwy", rec, ph, today, new, _status(rec, ph, "due"), None, calc, indication=ind)


def rsv(p: Patient, table) -> Result:
    age = p.age()
    done = p.doses("rsv")
    high = has(p.conditions, "rsv_high")
    very_high = has(p.conditions, "rsv_very_high")
    if p.nursing_home_resident:
        high = True
    imm = immuno_level(p)
    if imm == "severe":
        very_high = True
    calc = [("age", {"age": age, "birth": p.birth_date}, None)]
    maternal = False
    if p.pregnant:
        wk = p.pregnancy_week
        dd = p.due_date
        if wk is None or dd is None:
            rec = V("needs_info", "rsv.rec.maternal", "rsv_need_maternal", {}, [S.D02_RSV_PREG])
        elif 32 <= wk <= 36 and dd.month in (10, 11, 12, 1, 2, 3):
            rec = V("recommended", "rsv.rec.maternal", "rsv_maternal", {"week": wk}, [S.D02_RSV_PREG])
            maternal = True
        elif wk < 32 and dd.month in (10, 11, 12, 1, 2, 3):
            rec = V("due_later", "rsv.rec.maternal", "rsv_maternal_later", {"week": wk}, [S.D02_RSV_PREG])
        else:
            rec = V("not_recommended", "rsv.rec.maternal_window", "rsv_maternal_window", {"week": wk}, [S.D02_RSV_PREG])
    elif done:
        rec = V("not_recommended", "rsv.rec.done", "rsv_done", {}, [S.D05_ONE])
    elif age is None:
        rec = V("needs_info", "rsv.rec.age", "need_age", {}, [S.D05_75])
    elif age >= 75:
        rec = V("recommended", "rsv.rec.age75", "rsv_age75", {}, [S.D05_75, S.D05_ONE])
    elif age >= 65 and high:
        rec = V("recommended", "rsv.rec.65_high", "rsv_65_high", {}, [S.D05_65, S.D01_RSV_FRAIL])
    elif age >= 18 and very_high:
        rec = V("recommended", "rsv.rec.18_very_high", "rsv_18_very_high", {}, [S.D05_18])
    elif (age >= 65 and high is None) or (age >= 18 and very_high is None):
        rec = V("needs_info", "rsv.rec.risk", "rsv_need_risk", {}, [S.D05_65, S.D05_18])
    else:
        rec = V("not_recommended", "rsv.rec.none", "rsv_not_rec", {"t75": p.birthday(75)}, [S.D05_75])
    ph = pharmacy(p, "rsv", table, first_dose=True)
    if maternal:
        today, new = coverage(p, True, [S.D02_RSV_PREG, S.D02_RSV_LIMIT], ph)
        # by 1 Jan 2027 this pregnancy is past week 36+0 if it is beyond week 32 today
        if p.pregnancy_week is not None and p.pregnancy_week + 4 > 36:
            new = V("not_covered", "okp.rsv.window_passed", "okp_rsv_window_passed", {}, [S.D02_RSV_PREG])
    elif p.pregnant:
        today, new = coverage(p, None if rec.value == "needs_info" else False, [S.D02_RSV_PREG, S.D02_RSV_LIMIT], ph)
    else:
        v = V("not_covered", "okp.rsv.adults", "okp_rsv_adults", {}, [S.D02_RSV_LIMIT, S.D05_NOT_PAID])
        today, new = v, v
    return Result("rsv", rec, ph, today, new, _status(rec, ph, "due"), None, calc, indication=maternal)


RULES = {"influenza": influenza, "covid19": covid19, "tbe": tbe, "herpes_zoster": herpes_zoster,
         "dtp_booster": dtp_booster, "pneumococcal": pneumococcal, "meningococcal_acwy": meningococcal_acwy, "rsv": rsv}
