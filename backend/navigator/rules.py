"""Coded rules for the 8 case vaccines. Three separate verdicts per vaccine, because they come from three legal layers:
  recommended  BAG/EKIF Swiss vaccination plan 2026 (D01) and the RSV bulletin 2026 (D05)
  pharmacy     the canton's authorisation (HMG Art. 24 para 3) from the cantonal table (T01)
  coverage     OKP: KLV Art. 12a reference document (D02) and, from 1 Jan 2027, Art. 4a para 1bis (D03)
Every verdict names its rule and cites the passage it rests on. A fact that is unknown yields needs_info, never a guess.
"""
from dataclasses import dataclass, field
from datetime import date, timedelta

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
        # the row's own cells under the sheet's own column names, as the table writes them
        quote = "; ".join(f"{h}: {c}" for h, c in (("Pharmacist may vaccinate", rule.permission_raw), ("Min. age", rule.min_age_raw),
                                                    ("Prescription needed", rule.prescription),
                                                    ("Vaccine-specific note", rule.note)) if c)
        out.append(Cite("T01", None, f"Rules {rule.canton} · {rule.source} ({rule.source_date})", quote, rule.url or None))
    if general:
        out.append(Cite("T01", None, f"Cantons {general.canton} · {general.source} ({general.source_date})",
                        general.conditions, general.url or None))
    return out


# ---------------------------------------------------------------- pharmacy (canton) ---------------------------------
DUE_STATUSES = ("due_now", "booster_due", "catch_up", "on_request")


def _contra_anaphylaxis() -> V:
    return V("doctor_needed", "contra.anaphylaxis", "contra_anaphylaxis", {}, [S.D01_CONTRA])


def pharmacy(p: Patient, vaccine: str, table: CantonTable | None, first_dose: bool | None,
             product_has_ipv: bool = False, on: date = TODAY) -> V:
    """The canton's verdict, after the contraindication for all vaccines (D01 p43, 5 c): anaphylaxis after an earlier
    vaccination or to a vaccine component sends every vaccine to the doctor. A named egg allergy only adds the plan's
    sentence, because egg protein counts only when the reaction to it was anaphylactic."""
    if p.severe_vaccine_reaction:
        return _contra_anaphylaxis()
    v = _pharmacy_canton(p, vaccine, table, first_dose, product_has_ipv, on)
    if p.egg_allergy:
        v = V(v.value, v.rule_id, v.key + "+contra_egg_note", v.params, v.cites + [S.D01_CONTRA])
    return v


def _pharmacy_canton(p: Patient, vaccine: str, table: CantonTable | None, first_dose: bool | None,
                     product_has_ipv: bool = False, on: date = TODAY) -> V:
    if table is None:
        return V("needs_info", "canton.table_missing", "table_missing")
    rule = table.rule(p.canton, vaccine)
    gen = table.general.get(p.canton)
    cites = cantonal_cite(rule, gen) + [S.D03_CANTON]
    immune_cites = cites + [S.T01_DOCTOR_CASES, S.D03_EX_IMMUNO]
    age = p.age(on)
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
    if _imm_any(imm):
        return V("doctor_needed", f"canton.{p.canton}.immunodeficiency", "doctor_immuno", {}, immune_cites)
    if rule.permission == "followup_doses_only" and first_dose:
        return V("followup_doses_only", f"canton.{p.canton}.{vaccine}.followup", "canton_followup_first",
                 {"canton": p.canton}, cites)
    if gen:
        # cantons whose general conditions the table did not verify (it assumes healthy, non-pregnant persons):
        # the same safe reading, but the reason says it is an assumption
        sfx = "_assumed" if gen.assumed else ""
        if gen.excludes_pregnancy or gen.healthy_only:
            if p.pregnant is None and (age is None or age < 50):
                return V("needs_info", f"canton.{p.canton}.pregnancy", "need_pregnancy_canton" + sfx, {"canton": p.canton}, cites)
            if p.pregnant and gen.assumed:
                return V("doctor_needed", f"canton.{p.canton}.assumed", "canton_assumed", {"canton": p.canton}, cites)
            if p.pregnant and gen.excludes_pregnancy:
                key = "canton_pregnancy_rx" if gen.pregnancy_with_prescription else "canton_pregnancy"
                return V("doctor_needed", f"canton.{p.canton}.pregnancy", key, {"canton": p.canton}, cites)
            if p.pregnant and gen.healthy_only:
                # "healthy / without particular risk" does not say whether pregnancy is included: the safe reading
                # is a doctor's order, which OKP also requires in pregnancy from 2027 (D03).
                return V("doctor_needed", f"canton.{p.canton}.pregnancy_unclear", "canton_pregnancy_unclear",
                         {"canton": p.canton}, cites + [S.D03_EX_PREG])
        if gen.excludes_autoimmune and p.conditions and "autoimmune_immunosuppressed" in p.conditions:
            return V("doctor_needed", f"canton.{p.canton}.autoimmune", "canton_autoimmune", {"canton": p.canton}, cites)
        if gen.healthy_only:
            if p.conditions is None:
                return V("needs_info", f"canton.{p.canton}.healthy_only", "need_conditions_canton" + sfx, {"canton": p.canton}, cites)
            if p.conditions:
                if gen.assumed:
                    return V("doctor_needed", f"canton.{p.canton}.assumed", "canton_assumed", {"canton": p.canton}, cites)
                return V("doctor_needed", f"canton.{p.canton}.healthy_only", "canton_healthy_only", {"canton": p.canton}, cites)
    if rule.permission == "followup_doses_only" and first_dose is None:
        return V("needs_info", f"canton.{p.canton}.{vaccine}.followup", "need_history_followup", {"canton": p.canton}, cites)
    if imm is None:
        return V("needs_info", f"canton.{p.canton}.immunodeficiency", "doctor_need_immuno", {}, immune_cites)
    if rule.permission == "followup_doses_only":
        return V("allowed", f"canton.{p.canton}.{vaccine}.followup", "canton_followup_ok", {"canton": p.canton}, cites)
    if gen and gen.side_effect_risk_only:
        return V("allowed", f"canton.{p.canton}.{vaccine}", "canton_allowed_side_effects",
                 {"canton": p.canton, "min_age": min_age}, cites)
    return V("allowed", f"canton.{p.canton}.{vaccine}", "canton_allowed", {"canton": p.canton, "min_age": min_age}, cites)


# ---------------------------------------------------------------- coverage (OKP) ------------------------------------
def coverage(p: Patient, indication: bool | None, ind_cites: list, pharm: V, catchup_basic: bool = False,
             not_covered_key: str = "okp_no_indication", extra_today: list | None = None,
             on: date = TODAY, post_exposure: bool = False) -> tuple[V, V]:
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
    age = p.age(on)
    record = p.record()
    exceptions = []
    if imm is not None and IMMUNO_RANK[imm] >= 1:
        exceptions.append(("exc_immuno", S.D03_EX_IMMUNO))
    if p.pregnant:
        exceptions.append(("exc_pregnancy", S.D03_EX_PREG))
    if record is False:
        exceptions.append(("exc_unknown_status", S.D03_EX_UNKNOWN))
    if catchup_basic:
        exceptions.append(("exc_catchup", S.D03_EX_CATCHUP))
    if post_exposure:
        exceptions.append(("exc_post_exposure", S.D03_EX_POSTEXP))
    if exceptions:
        key, cite = exceptions[0]
        new = V("covered_with_medical_order", "okp.art4a_1bis." + key[4:], "okp_medical_order_" + key, {},
                ind_cites + [cite])
    elif pharm.rule_id == "contra.anaphylaxis":
        new = V("covered_with_medical_order", "okp.contraindication", "okp_contra_doctor", {},
                ind_cites + [S.D01_CONTRA, S.D03_PHARMACY])
    elif age is not None and age < 16:
        new = V("covered_with_medical_order", "okp.pharmacy_min_age", "okp_under16", {},
                ind_cites + [S.D03_UNDER16, S.D03_UNDER16_DOCTOR])
    elif pharm.value in ("doctor_needed", "followup_doses_only"):
        new = V("covered_with_medical_order", "okp.canton_not_pharmacy", "okp_canton_doctor", {},
                ind_cites + [S.D03_CANTON])
    elif imm is None:
        new = V("needs_info", "okp.art4a_1bis.immuno", "okp_need_immuno", {}, ind_cites + [S.D03_EX_IMMUNO])
    elif record is None:
        new = V("needs_info", "okp.art4a_1bis.unknown_status", "okp_need_record", {}, ind_cites + [S.D03_EX_UNKNOWN])
    elif p.pregnant is None and (age is None or age < 50):
        new = V("needs_info", "okp.art4a_1bis.pregnancy", "okp_need_pregnancy", {}, ind_cites + [S.D03_EX_PREG])
    elif pharm.value == "needs_info":
        new = V("needs_info", "okp.pharmacy_2027.canton", "okp_need_canton", {}, ind_cites + [S.D03_CANTON])
    else:
        new = V("covered_pharmacy", "okp.pharmacy_2027", "okp_pharmacy", {},
                ind_cites + [S.D03_PHARMACY, S.D02_FRANCHISE, S.D02_COPAY])
    return today, new


def _not_due(today: V, new: V, due: str | None, nd: date | None, cites: list, key: str | None = None) -> tuple[V, V]:
    """OKP pays the doses of the schedule (D02, Impfschemata). When the history shows no dose due on this date,
    another dose now is not a covered dose; the next scheduled one is."""
    if due not in ("up_to_date", "due_later"):
        return today, new
    v = V("not_covered", "okp.not_due", key or ("okp_not_due" if nd else "okp_series_done"), {"next": nd}, cites)
    return v, v


def _status(rec: V, pharm: V, due: str | None) -> str:
    """The one line the pharmacist reads first: is a dose due, and does the doctor give it. A dose the canton leaves
    to the doctor is a doctor case even while the dose itself still waits for a fact; a dose the history already
    shows as due is shown as due while the pharmacy cell waits for its fact ('Hier in der Apotheke: offen')."""
    if rec.value == "not_recommended":
        return "not_recommended"
    if rec.value == "due_later":
        return "due_later"
    if due == "up_to_date":
        return "up_to_date"
    if due == "due_later":
        return "due_later"
    doctor = pharm.value in ("doctor_needed", "followup_doses_only")
    if rec.value == "needs_info":
        return "info_missing"
    if doctor:
        return "doctor_needed"
    if due == "needs_info":
        return "info_missing"
    if rec.value == "optional_on_request":
        return "on_request"
    return {"booster": "booster_due", "catch_up": "catch_up"}.get(due, "due_now")


def contraindications(p: Patient, r: Result) -> Result:
    """D01 p43, 5 c, applied after the vaccine's own rule. Anaphylaxis: the pharmacy verdict is the contraindication
    (a rule that set its own doctor verdict keeps doctor_needed) and every open or due dose goes to the doctor.
    A severe acute illness: a dose due today is postponed; the recommendation stays, its timing moves to later, and
    the pharmacy reason says not today (the canton's permission itself is unchanged)."""
    if p.severe_vaccine_reaction:
        if r.pharmacy.rule_id != "contra.anaphylaxis":
            c = _contra_anaphylaxis()
            r.pharmacy = V(c.value, c.rule_id, c.key, {}, list(dict.fromkeys(c.cites + r.pharmacy.cites)))
        r.calc = r.calc + [("contra_anaphylaxis", {}, "contra.anaphylaxis", [S.D01_CONTRA])]
        if r.status not in ("not_recommended", "up_to_date", "due_later"):
            r.status = "doctor_needed"
        return r
    if p.acute_illness and r.status not in ("not_recommended", "up_to_date", "due_later"):
        # whatever is still open, no dose today. A pharmacy the canton allows answers 'later' (the reason keeps the
        # canton's rule and adds why not today); a doctor or an open pharmacy verdict stays as it is. A dose that is
        # recommended moves to later even while whether it is due still waits for a fact (the plan postpones any
        # vaccination); a recommendation that is itself open stays open.
        cites = list(dict.fromkeys(r.pharmacy.cites + [S.D01_ACUTE]))
        key = r.pharmacy.key + "+contra_acute_today"
        if r.pharmacy.value == "allowed":
            r.pharmacy = V("due_later", "contra.acute_illness", key, r.pharmacy.params, cites)
        else:
            r.pharmacy = V(r.pharmacy.value, r.pharmacy.rule_id, key, r.pharmacy.params, cites)
        r.calc = r.calc + [("contra_acute", {}, "contra.acute_illness", [S.D01_ACUTE])]
        if r.status in DUE_STATUSES or (r.status == "info_missing"
                                        and r.recommended.value in ("recommended", "optional_on_request")):
            r.recommended = V("due_later", "contra.acute_illness", "contra_acute_illness", {},
                              list(dict.fromkeys(r.recommended.cites + [S.D01_ACUTE])))
            r.status, r.next_due = "due_later", None
    return r


def next_if_given_today(p: Patient, vaccine: str, r: Result, on: date = TODAY) -> tuple[date | None, tuple | None]:
    """Contract I2: the next dose date if the dose that is due is given today, and the calculation step behind it.
    None where today's dose ends the series (shingles dose 2, pneumococcal, RSV, MenACWY), where the date depends on
    the product (TBE dose 3 after a dose 2 today) or on a fact that is still open (two possible intervals)."""
    if r.status not in DUE_STATUSES or r.recommended.value not in ("recommended", "optional_on_request"):
        return None, None
    age = p.age(on)

    def step(nd, params, rule, cites):
        return nd, ("if_today", {**params, "next": nd}, rule, cites)

    if vaccine == "herpes_zoster":
        if max(len(p.doses("herpes_zoster")), p.zoster_dose_count or 0) == 0:
            return step(add_months(on, 2), {"first": on, "interval_months": 2}, "hz.schedule", [S.D01_HZ_SCHEME])
    elif vaccine == "tbe":
        doses = p.doses("tbe")
        n = max(len(doses), p.tbe_dose_count or 0) if doses else 0
        if n == 0:
            return step(add_months(on, 1), {"first": on, "interval_months": 1}, "tbe.schedule", [S.D01_TBE_SCHEME])
        if n >= 2:  # today's dose completes the series or is the booster: the next one 10 years later
            return step(add_years(on, 10), {"last": on, "interval": 10}, "tbe.booster", [S.D01_TBE_BOOST])
    elif vaccine == "dtp_booster":
        if (r.status == "catch_up" or r.recommended.rule_id in ("dtp.rec.catchup", "dtp.rec.unknown_status")
                or age is None or _dt_series(p)[0] is not True):
            return None, None  # a catch-up series (Table 4) or a series that may be one: no single next date
        if age < 25:
            # 10 years after a dose at 16-24, but the dTpa dose at 25 comes first when it is earlier (D01 p14, p19)
            if p.birth_date is None:
                return None, None
            nd, t25 = add_years(on, 10), p.birthday(25)
            if t25 < nd:
                return step(t25, {"last": on, "age_last": age}, "dtp.rec.age25_dtpa", [S.D01_DT_ADULT, S.D01_DT_T4_25])
            return step(nd, {"last": on, "age_last": age, "interval": 10}, "dtp.rec.16_24",
                        [S.D01_DT_AGE_AT_DOSE, S.D02_DT_16_24])
        imm = immuno_level(p)
        if age < 65 and imm is None:  # 10 years with immunodeficiency, else 20: the fact is open
            return None, None
        interval, rule, cite = _dt_interval(age, age, imm)
        extra = [S.D01_DT_65] if age < 65 and interval == 20 else []
        return step(add_years(on, interval), {"last": on, "age_last": age, "interval": interval}, rule, [cite] + extra)
    elif vaccine == "influenza":
        if r.recommended.rule_id in ("flu.rec.age65", "flu.rec.chronic", "flu.rec.nursing", "flu.rec.contact"):
            season = on.year if on.month >= 9 else on.year - 1
            return step(date(season + 1, 10, 15), {}, "flu.season", [S.D01_FLU_SEASON])
    elif vaccine == "covid19":
        if r.recommended.rule_id in ("covid.rec.age65", "covid.rec.risk"):
            six = S.D01_COVID_RISK_6M if r.recommended.rule_id == "covid.rec.risk" else S.D01_COVID_6M
            return step(_covid_next(on, None)[1], {"last": on}, "covid.interval6m", [six, S.D01_COVID_65])
    return None, None


def _young(p: Patient, vaccine: str, table, on: date = TODAY) -> Result:
    v = V("needs_info", "scope.under16", "under16", {}, [S.D03_UNDER16, S.D03_UNDER16_DOCTOR])
    ph = V("doctor_needed", "canton.min_age", "canton_min_age", {"canton": p.canton, "min_age": 16, "note": ""}, [S.D03_PHARMACY])
    return Result(vaccine, v, ph, v, v, "doctor_needed")


def child_rule_applies(vaccine: str, age: int) -> bool:
    """Under 16 only TBE (from age 3, D01 p22) and the adolescent MenACWY dose (11 to 15, D01 p14) are coded."""
    return (vaccine == "tbe" and age >= 3) or (vaccine == "meningococcal_acwy" and age >= 11)


def reaches(p: Patient, n: int, on: date) -> tuple[str, date | None]:
    """Is the person at least n years old on `on`? Returns (state, n-th birthday): yes; soon = the birthday falls
    after `on` and no later than 1 Jan 2027 (the end of the case's decision horizon); no. Ages count from the
    birthday (D02 3). Without a birth date the stated age is the age on `on`: today's verdicts follow it, and
    verdicts() runs 1 Jan 2027 at both possible ages and asks for the birth date where they differ."""
    a = p.age(on)
    if a is not None and a >= n:
        return "yes", None
    b = p.birthday(n)
    if b is not None:
        return ("soon" if b <= REFORM else "no"), b
    return "no", None


def _imm_any(imm) -> bool:
    return imm is not None and IMMUNO_RANK[imm] >= 1


# ---------------------------------------------------------------- vaccines ------------------------------------------
def influenza(p: Patient, table, on: date = TODAY) -> Result:
    age = p.age(on)
    calc = [("age", {"age": age, "birth": p.birth_date}, None)]
    flu_risk = has(p.conditions, "flu")
    imm = immuno_level(p)
    r65, b65 = reaches(p, 65, on)
    reasons = []
    if r65 == "yes":
        reasons.append(("flu_age65", S.D01_FLU_65))
    if p.pregnant:
        reasons.append(("flu_pregnant", S.D01_FLU_PREG))
    elif p.delivery_date and 0 <= (on - p.delivery_date).days <= 28:
        reasons.append(("flu_postpartum", S.D01_FLU_PREG))
    if flu_risk or _imm_any(imm):
        reasons.append(("flu_chronic", S.D01_FLU_CHRONIC))
    if p.nursing_home_resident:
        reasons.append(("flu_nursing", S.D01_FLU_NURSING))
    if reasons:
        rec = V("recommended", "flu.rec." + reasons[0][0][4:], reasons[0][0], {}, [c for _, c in reasons])
    elif p.contact_with_risk_persons:
        rec = V("recommended", "flu.rec.contact", "flu_contact", {}, [S.D01_FLU_CONTACT])
    elif r65 == "soon":
        rec = V("due_later", "flu.rec.age65", "flu_due_65", {"date": b65}, [S.D01_FLU_65, S.D02_AGE_DEF])
    else:
        rec = V("optional_on_request", "flu.rec.on_request", "flu_on_request", {}, [S.D01_FLU_WISH])
    # OKP indication (D02 4.6): age 65+, pregnancy, risk list, nursing home. Contacts and wish are not covered.
    if reasons:
        ind = True
    elif (age is None or p.conditions is None or imm is None or p.nursing_home_resident is None
          or (p.pregnant is None and age < 50)):
        ind = None
    else:
        ind = False
    ind_cites = [S.D02_FLU_65, S.D02_FLU_RISK, S.D02_FLU_PREG, S.D02_FLU_NURSING]
    season_start = date(TODAY.year if TODAY.month >= 9 else TODAY.year - 1, 9, 1)
    this_season = [d for d in p.doses("influenza") if d.date >= season_start]
    due = "up_to_date" if this_season else "due"
    calc.append(("flu_season", {"season_start": season_start, "done": bool(this_season)}, "flu.season"))
    ph = pharmacy(p, "influenza", table, first_dose=None, on=on)
    today, new = coverage(p, ind, ind_cites, ph, on=on)
    if ind:  # D02 4.6: one dose per season; a second dose this season is not a covered dose
        today, new = _not_due(today, new, due, None, [S.D02_FLU_65], "okp_flu_season_done")
    return Result("influenza", rec, ph, today, new, _status(rec, ph, due), b65 if rec.value == "due_later" else None,
                  calc, indication=ind)


def covid19(p: Patient, table, on: date = TODAY) -> Result:
    age = p.age(on)
    calc = [("age", {"age": age, "birth": p.birth_date}, None)]
    hf = bool(p.conditions) and any(c in p.conditions for c in ("heart_failure", "heart_failure_severe"))
    risk = has(p.conditions, "covid") or (hf and p.heart_failure_covid_criterion is True)
    imm = immuno_level(p)
    r65, b65 = reaches(p, 65, on)
    preg_ok = None
    ga = p.ga_days(on)
    if p.pregnant and ga is not None:
        preg_ok = True if ga[0] >= 91 else False if ga[1] < 91 else None  # 2nd trimester from week 13+0
    if r65 == "yes":
        rec = V("recommended", "covid.rec.age65", "covid_age65", {}, [S.D01_COVID_65])
    elif risk or _imm_any(imm):
        rec = V("recommended", "covid.rec.risk", "covid_risk", {}, [S.D01_COVID_RISK])
    elif p.pregnant and preg_ok:
        rec = V("recommended", "covid.rec.pregnant", "covid_pregnant", {}, [S.D01_COVID_PREG])
    elif p.pregnant and preg_ok is None:
        rec = V("needs_info", "covid.rec.pregnant", "need_pregnancy_week", {}, [S.D01_COVID_PREG])
    elif age is None or p.conditions is None or imm is None or (p.pregnant is None and age < 50):
        rec = V("needs_info", "covid.rec.risk", "covid_need_risk", {}, [S.D01_COVID_65, S.D01_COVID_RISK])
    elif hf and p.heart_failure_covid_criterion is None:
        rec = V("needs_info", "covid.rec.heart_failure_criterion", "covid_need_hf_criterion", {},
                [S.D01_COVID_HF, S.D02_COVID_HF])
    elif p.pregnant and preg_ok is False:
        rec = V("due_later", "covid.rec.pregnant", "covid_pregnant_later", {}, [S.D01_COVID_PREG])
    elif r65 == "soon":
        rec = V("due_later", "covid.rec.age65", "covid_due_65", {"date": b65}, [S.D01_COVID_65, S.D02_AGE_DEF])
    elif hf:
        rec = V("not_recommended", "covid.rec.heart_failure", "covid_not_rec_hf", {},
                [S.D01_COVID_HF, S.D02_COVID_HF])
    else:
        rec = V("not_recommended", "covid.rec.none", "covid_not_rec", {}, [S.D01_COVID_65, S.D01_COVID_RISK])
    # D01 p16 and p30: at least six months after the last COVID-19 dose or confirmed infection, whichever is later,
    # then annually in autumn/winter. A month-only infection is read at its first and last day; the last day is used
    # (never call a dose due that might be early), and the reason says the day was unknown when the two differ.
    six = S.D01_COVID_RISK_6M if rec.rule_id == "covid.rec.risk" else S.D01_COVID_6M
    last = p.doses("covid19")
    dose = last[-1].date if last else None
    inf = p.infection_days()
    month_only = inf is not None and len(p.covid19_infection) == 7
    shown = p.covid19_infection if month_only else (inf[0] if inf else None)  # "2026-10" renders as 10.2026
    due, nd, by_inf, day_unknown = "due", None, False, False
    if dose or inf:
        readings = [_covid_next(dose, i) for i in (inf or (None,))]
        ev, nd = readings[-1]
        by_inf = inf is not None and (dose is None or ev > dose)  # on equal dates the dose sets it, as before
        day_unknown = len({(n <= TODAY, n <= REFORM) for _, n in readings}) > 1
        if nd > on:
            due = "due_later"
        if inf:
            calc.append(("covid_6m_inf", {"last": dose, "infection": shown, "min6": add_months(ev, 6), "next": nd},
                         "covid.interval6m"))
        else:
            calc.append(("covid_6m", {"last": dose, "next": nd}, "covid.interval6m"))
    if rec.value == "recommended" and by_inf:
        key = rec.key + "+covid_inf_sets" + ("+covid_inf_day_unknown" if day_unknown else "")
        rec = V(rec.value, rec.rule_id, key, {**rec.params, "infection": shown, "next": nd},
                list(dict.fromkeys(rec.cites + [six])))
    elif rec.value == "recommended" and due == "due" and p.covid19_infection is None:
        # the pharmacist may still hear of a recent infection: the reason names the rule so it is caught at the counter
        rec = V(rec.value, rec.rule_id, rec.key + "+covid_inf_unknown", rec.params, list(dict.fromkeys(rec.cites + [six])))
    ind = {"recommended": True, "needs_info": None}.get(rec.value, False)
    ph = pharmacy(p, "covid19", table, first_dose=None, on=on)
    rows = {"covid.rec.age65": [S.D02_COVID_65], "covid.rec.risk": [S.D02_COVID_RISK],
            "covid.rec.pregnant": [S.D02_COVID_PREG]}.get(rec.rule_id) if ind else None
    today, new = coverage(p, ind, rows or [S.D02_COVID_65, S.D02_COVID_RISK, S.D02_COVID_PREG], ph, on=on)
    if ind:
        today, new = _not_due(today, new, due, nd, [six, S.D02_COVID_SEASON], "okp_not_due_infection" if by_inf else None)
    return Result("covid19", rec, ph, today, new, _status(rec, ph, due),
                  nd if due == "due_later" else (b65 if rec.value == "due_later" else None), calc, indication=ind)


def _covid_next(dose: date | None, infection: date | None) -> tuple[date, date]:
    """(the later of the last dose and the infection, the next dose date): six months later, and a date from 1 March to
    14 October moves to 15 October (annual dose in autumn/winter, ideally from mid-October, D01 p16)."""
    ev = max(d for d in (dose, infection) if d)
    nd = add_months(ev, 6)
    if (3, 1) <= (nd.month, nd.day) < (10, 15):
        nd = date(nd.year, 10, 15)
    return ev, nd


def tbe(p: Patient, table, on: date = TODAY) -> Result:
    calc = []
    # D01 p22: the risk area is where the person lives (a stated home canton), else the pharmacy canton
    area = p.home_canton or p.canton
    if area == "TI":
        if p.stays_in_tbe_area is None:
            rec = V("needs_info", "tbe.rec.ticino", "tbe_need_ticino", {}, [S.D01_TBE_AREA, S.D01_TBE_WHO])
        elif p.stays_in_tbe_area:
            rec = V("recommended", "tbe.rec.visits_area", "tbe_visits", {}, [S.D01_TBE_AREA, S.D01_TBE_WHO])
        else:
            rec = V("not_recommended", "tbe.rec.ticino_only", "tbe_ticino_only", {}, [S.D01_TBE_AREA, S.D01_TBE_NONE])
    else:
        rec = V("recommended", "tbe.rec.resident", "tbe_resident", {"canton": area},
                [S.D01_TBE_AREA, S.D01_TBE_WHO] + ([S.D01_TBE_AGE] if (p.age(on) or 99) < 16 else []))
    doses = p.doses("tbe")
    n = max(len(doses), p.tbe_dose_count or 0) if doses else 0
    nd, due = None, None
    if p.tbe_series_open():
        due = "needs_info"
        if rec.value == "recommended":
            rec = V("needs_info", "tbe.schedule", "tbe_need_series", {}, rec.cites)
    elif n == 0:
        if p.record() is None:
            due = "needs_info"
        else:
            due, nd = "catch_up", on
    elif n == 1:
        due, nd = "catch_up", add_months(doses[0].date, 1)
    elif n == 2:
        due, nd = "catch_up", add_months(doses[0].date, 6)
    else:
        nd = add_years(doses[-1].date, 10)
        due = "booster" if nd <= on else "up_to_date"
    if n in (1, 2):  # schedule 0, 1 and 6-12 months, counted from the first dose (D01 p22)
        calc.append(("tbe_doses", {"n": n, "first": doses[0].date, "interval_months": 1 if n == 1 else 6, "next": nd},
                     "tbe.schedule", [S.D01_TBE_SCHEME]))
    elif n >= 3:
        calc.append(("tbe_doses", {"n": n, "last": doses[-1].date, "interval": 10, "next": nd}, "tbe.schedule",
                     [S.D01_TBE_BOOST]))
    else:
        calc.append(("tbe_doses", {"n": n, "next": nd}, "tbe.schedule", [S.D01_TBE_SCHEME]))
    if due == "catch_up" and nd and nd > on:
        due = "due_later"
    ind = {"recommended": True, "not_recommended": False}.get(rec.value)
    ph = pharmacy(p, "tbe", table, first_dose=(n == 0) if due != "needs_info" else None, on=on)
    today, new = coverage(p, ind, [S.D02_TBE, S.D02_TBE_BOOST], ph, on=on)
    if ind:
        today, new = _not_due(today, new, due, nd, [S.D02_TBE, S.D02_TBE_BOOST])
    return Result("tbe", rec, ph, today, new, _status(rec, ph, due), nd, calc, indication=ind)


def herpes_zoster(p: Patient, table, on: date = TODAY) -> Result:
    age = p.age(on)
    imm = immuno_level(p)
    hz_risk = has(p.conditions, "hz")
    moderate_or_risk = imm == "moderate" or hz_risk
    calc = [("age", {"age": age, "birth": p.birth_date}, None)]
    r65, b65 = reaches(p, 65, on)
    r50, b50 = reaches(p, 50, on)
    if age is None:
        rec = V("needs_info", "hz.rec.age", "need_age", {}, [S.D01_HZ_65])
    elif r65 == "yes":
        rec = V("recommended", "hz.rec.age65", "hz_age65", {}, [S.D01_HZ_65, S.D01_HZ_SCHEME])
    elif imm == "severe" and age >= 18:
        rec = V("recommended", "hz.rec.age18_severe", "hz_severe", {}, [S.D01_HZ_18])
    elif moderate_or_risk and r50 == "yes":
        rec = V("recommended", "hz.rec.age50_immunodeficiency", "hz_age50_risk" if hz_risk else "hz_age50", {}, [S.D01_HZ_50])
    elif r50 in ("yes", "soon") and hz_risk is None:
        rec = V("needs_info", "hz.rec.age50_immunodeficiency", "hz_need_risk", {}, [S.D01_HZ_50])
    elif imm is None and age >= 18:
        rec = V("needs_info", "hz.rec.age50_immunodeficiency", "hz_need_immuno", {}, [S.D01_HZ_50, S.D01_HZ_18, S.D01_HZ_65])
    elif moderate_or_risk and r50 == "soon":
        rec = V("due_later", "hz.rec.age50_immunodeficiency", "hz_due_50", {"date": b50}, [S.D01_HZ_50, S.D02_AGE_DEF])
    elif moderate_or_risk:
        rec = V("not_recommended", "hz.rec.age50_immunodeficiency", "hz_from_50", {"date": b50}, [S.D01_HZ_50])
    elif r65 == "soon":
        rec = V("due_later", "hz.rec.age65", "hz_due_65", {"date": b65}, [S.D01_HZ_65, S.D02_AGE_DEF])
    else:
        rec = V("not_recommended", "hz.rec.age65", "hz_from_65", {"date": b65}, [S.D01_HZ_65, S.D01_HZ_50])
    calc.append(("hz_rule", {"t65": b65 or p.birthday(65), "imm": imm}, rec.rule_id))
    doses = p.doses("herpes_zoster")
    live = [d for d in p.history if d.counts_for == "zoster_live"]
    nd, due = None, None
    if max(len(doses), p.zoster_dose_count or 0) >= 2:
        due = "up_to_date"
    elif len(doses) == 1:
        nd = add_months(doses[0].date, 2)
        due = "catch_up" if nd <= on else "due_later"
    else:
        due = "due"
        if live:
            nd = add_months(live[-1].date, 2)
            if nd > on:
                due = "due_later"
    calc.append(("hz_doses", {"n": len(doses), "first": doses[0].date if len(doses) == 1 else None,
                              "interval_months": 2 if len(doses) == 1 or nd else None, "next": nd},
                 "hz.schedule", [S.D01_HZ_SCHEME]))
    ind = {"recommended": True, "needs_info": None}.get(rec.value, False)
    ph = pharmacy(p, "herpes_zoster", table, first_dose=len(doses) == 0, on=on)
    rows = {"hz.rec.age65": [S.D02_HZ_65], "hz.rec.age18_severe": [S.D02_HZ_18],
            "hz.rec.age50_immunodeficiency": [S.D02_HZ_50]}.get(rec.rule_id) if ind else None
    today, new = coverage(p, ind, (rows or [S.D02_HZ_65, S.D02_HZ_50, S.D02_HZ_18]) + [S.D02_HZ_LIMIT], ph, on=on)
    if ind:
        today, new = _not_due(today, new, due, nd, (rows or [S.D02_HZ_65]) + [S.D01_HZ_SCHEME])
    return Result("herpes_zoster", rec, ph, today, new, _status(rec, ph, due),
                  nd or (rec.params.get("date") if rec.value == "due_later" else None), calc, indication=ind)


def _dt_series(p: Patient) -> tuple[bool | None, int, int | None]:
    """Is the tetanus basic series complete (D01 Table 4 rows that lead to boosters only)?
    Complete: at least 5 doses if the first was before age 1, 4 if at 1 to 6, 3 if after 6. The documented history
    can show completeness; it cannot show incompleteness, because a pharmacist may type only the last dose, so
    otherwise the dt_basic_complete fact decides (None = unknown)."""
    docs = p.doses("dtp_booster")
    n = len(docs)
    first_age = None
    if docs and (p.birth_date or p.birth_range):
        ages = p.ages_at(docs[0].date)
        if len({(x < 1, x <= 6) for x in ages}) == 1:  # every possible age falls in the same Table 4 row
            first_age = min(ages)
    need = 3 if first_age is None else (5 if first_age < 1 else 4 if first_age <= 6 else 3)
    if (first_age is not None and n >= need) or n >= 5:
        return True, n, first_age
    # completeness rests on the stated fact, so the entered doses need not include the first one: its age is unknown
    return p.dt_basic_complete, n, None


DUE_NOW = ("due_now", "booster_due", "catch_up")


def _merge_status(a: str, b: str) -> str:
    """Two readings that both give a dose today (a booster in one, a catch-up dose in the other) agree that a dose is
    due now; which kind waits for the open fact. Any other difference stays open."""
    if a == b:
        return a
    return "due_now" if a in DUE_NOW and b in DUE_NOW else "info_missing"


def _merge(a: Result, b: Result, key: str, cites: list, field: str) -> Result:
    """Keep what two readings of an unknown fact agree on; the rest becomes needs_info naming that fact."""
    def m(x: V, y: V) -> V:
        return x if x.value == y.value else V("needs_info", f"unknown.{field}", key, {}, list(dict.fromkeys(cites + y.cites)))
    same = all(getattr(a, k).value == getattr(b, k).value for k in ("recommended", "pharmacy", "today", "from_2027"))
    calc = []
    for c in ([c for c in a.calc if c in b.calc or str(c[2]).startswith("unknown.")] +
              [c for c in b.calc if str(c[2]).startswith("unknown.")] + [(f"unknown_{field}", {}, f"unknown.{field}")]):
        if c not in calc:  # only steps both readings share (a step from one reading would read as a fact), each once
            calc.append(c)
    return Result(a.vaccine, m(a.recommended, b.recommended), m(a.pharmacy, b.pharmacy), m(a.today, b.today),
                  m(a.from_2027, b.from_2027), _merge_status(a.status, b.status),
                  a.next_due if a.next_due == b.next_due else None,
                  calc,
                  a.conflicts, a.indication if same else None)


def dtp_booster(p: Patient, table, product_has_ipv: bool = False, on: date = TODAY) -> Result:
    age = p.age(on)
    imm = immuno_level(p)
    calc = [("age", {"age": age, "birth": p.birth_date}, None)]
    docs = p.doses("dtp_booster")
    conflicts = []
    wound = p.injury in ("clean_minor", "other_wound")
    if p.pregnant:
        cites = [S.D01_PERT_PREG, S.D02_PERT_PREG]
        ga = p.ga_days(on)
        next_due, due = None, "booster"
        # A week without its day gives a range. Count dated doses known to fall within the pregnancy.
        has_pertussis = p.pertussis_this_pregnancy or (ga and any(
            dose.has_pertussis and on - timedelta(days=ga[0]) <= dose.date <= min(on, TODAY) for dose in docs))
        if has_pertussis:
            rec = V("recommended", "dtp.rec.pregnancy.done", "dtp_pregnancy_done", {}, cites)
            due = "up_to_date"
        elif ga and ga[1] < 13 * 7:
            next_due = on + timedelta(days=13 * 7 - ga[0])
            rec = V("due_later", "dtp.rec.pregnancy.early", "dtp_pregnancy_early", {"next": next_due}, cites)
            due = "due_later"
        else:
            rec = V("recommended", "dtp.rec.pregnancy", "dtp_pregnancy", {}, cites)
        ph = pharmacy(p, "dtp_booster", table, first_dose=not (docs or has_pertussis),
                      product_has_ipv=product_has_ipv, on=on)
        complete = _dt_series(p)[0] if docs or p.record() is not False else False
        if wound and complete is False:
            ph = V("doctor_needed", "dtp.wound.incomplete", "dtp_wound_incomplete", {}, ph.cites + [S.D01_TET_INCOMPLETE])
        elif wound and complete is None and ph.value == "allowed":
            ph = V("needs_info", "dtp.wound.basic_series", "dtp_need_basic", {}, ph.cites + [S.D01_TET_INCOMPLETE])
        today, new = coverage(p, True, [S.D02_PERT_PREG], ph, on=on)
        today, new = _not_due(today, new, due, next_due, cites)
        return Result("dtp_booster", rec, ph, today, new, _status(rec, ph, due), next_due, calc, conflicts, True)
    if not docs and (p.record() is None or (p.record() is True and p.dt_basic_complete is True)):
        rec = V("needs_info", "dtp.rec.last_dose", "dtp_need_last", {}, [S.D01_DT_ADULT])
        ph = pharmacy(p, "dtp_booster", table, first_dose=None, product_has_ipv=product_has_ipv, on=on)
        if ph.value == "allowed":
            ph = V("needs_info", "dtp.rec.last_dose", "dtp_need_last", {}, ph.cites + [S.D01_DT_ADULT])
        v = V("needs_info", "okp.indication", "okp_need_info", {}, [S.D02_DT_25_64])
        return Result("dtp_booster", rec, ph, v, v, "info_missing", None, calc, conflicts, None)
    if not docs and p.record() is False:
        # unknown status (Table 4, note 3): one dT(pa)-IPV dose, then a tetanus antibody test to plan further doses
        rec = V("recommended", "dtp.rec.unknown_status", "dtp_unknown_status", {}, [S.D01_DT_T4, S.D01_DT_T4_SERO])
        ph = pharmacy(p, "dtp_booster", table, first_dose=True, product_has_ipv=True, on=on)
        ph = V("doctor_needed", "dtp.unknown_status.serology", "dtp_serology_doctor", {}, ph.cites + [S.D01_DT_T4_SERO])
        today, new = coverage(p, True, [S.D02_DT_25_64], ph, catchup_basic=True, on=on)
        return Result("dtp_booster", rec, ph, today, new, "doctor_needed", None, calc, conflicts, True)
    complete, n, first_age = _dt_series(p)
    if complete is None:
        r1 = dtp_booster(p.with_(dt_basic_complete=True), table, product_has_ipv, on)
        r0 = dtp_booster(p.with_(dt_basic_complete=False), table, product_has_ipv, on)
        return _merge(r1, r0, "dtp_need_basic", [S.D01_DT_T4, S.D03_EX_CATCHUP], "dt_basic_complete")
    calc.append(("dtp_series", {"n": n, "first_age": first_age, "complete": complete}, "dtp.table4"))
    if not complete:
        # Table 4: catch-up of the basic series with dT-IPV; with a wound, also a medical tetanus assessment
        rec = V("recommended", "dtp.rec.catchup", "dtp_catchup", {"n": n}, [S.D01_DT_T4, S.D01_DT_NO_CATCHUP])
        ph = pharmacy(p, "dtp_booster", table, first_dose=(n == 0), product_has_ipv=True, on=on)
        if wound:
            ph = V("doctor_needed", "dtp.wound.incomplete", "dtp_wound_incomplete", {}, ph.cites + [S.D01_TET_INCOMPLETE])
        today, new = coverage(p, True, [S.D02_DT_25_64, S.D01_DT_T4], ph, catchup_basic=True, on=on)
        return Result("dtp_booster", rec, ph, today, new, _status(rec, ph, "catch_up"), None, calc, conflicts, True)
    last = docs[-1].date
    age_last = p.age_at(last)
    if wound and age is not None:
        # Table 10: thresholds by wound and age band; the short intervals apply below 26, from 65 and with immunodeficiency
        dirty = p.injury == "other_wound"
        short = age < 26 or age >= 65 or _imm_any(imm)
        yrs = (5 if dirty else 10) if short else (10 if dirty else 20)
        wd = add_years(last, yrs)
        if imm is None and not short and (add_years(last, 5 if dirty else 10) <= on) != (wd <= on):
            rec = V("needs_info", "dtp.wound.immuno", "dtp_need_immuno", {"last": last},
                    [S.D01_TET_T10, S.D01_TET_SHORT, S.D02_DT_IMMUNO])
            ph = pharmacy(p, "dtp_booster", table, first_dose=False, product_has_ipv=product_has_ipv, on=on)
            v = V("needs_info", "okp.indication", "okp_need_info", {}, [S.D02_DT_INJURY, S.D02_DT_IMMUNO])
            return Result("dtp_booster", rec, ph, v, v, "info_missing", None, calc, conflicts, None)
        calc.append(("dtp_wound", {"last": last, "years": yrs, "due": wd}, "dtp.wound"))
        if wd <= on:
            rec = V("recommended", "dtp.wound." + ("high_risk" if dirty else "low_risk"), "dtp_wound_due",
                    {"last": last, "years": yrs}, [S.D01_TET_T10, S.D01_TET_SHORT if short else S.D01_TET_DOUBLE])
            ph = pharmacy(p, "dtp_booster", table, first_dose=False, product_has_ipv=product_has_ipv, on=on)
            conflicts.append((S.D03_TETANUS_OK, S.D02_DT_INJURY, "lex_superior"))
            today, new = coverage(p, True, [S.D02_DT_INJURY], ph, extra_today=[S.D01_TET_SUVA], on=on)
            return Result("dtp_booster", rec, ph, today, new, _status(rec, ph, "booster"), wd, calc, conflicts, True)
    t25 = p.birthday(25) or (add_years(p.birth_range[0], 25) if p.birth_range else None)  # earliest possible
    cites_extra = []
    if age is None:
        nd, rule, cite, interval = None, "dtp.rec.age", S.D01_DT_ADULT, None
    elif age < 25:
        rule, cite, interval = "dtp.rec.16_24", S.D02_DT_16_24, 10
        nd = add_years(last, 10)
        if first_age is not None and first_age < 1 and n >= 6 and t25:
            # Table 4, first dose before age 1, 6 or more doses: no dose at 16-24 whatever the interval; next dTpa at 25
            nd, rule, cites_extra = t25, "dtp.table4.16_24_six_doses", [S.D01_DT_T4, S.D01_DT_T4_25]
        elif nd <= on:
            if first_age is None:
                rec = V("needs_info", "dtp.table4.16_24", "dtp_need_count", {}, [S.D01_DT_T4, S.D01_DT_T4_25])
                ph = pharmacy(p, "dtp_booster", table, first_dose=False, product_has_ipv=product_has_ipv, on=on)
                v = V("needs_info", "okp.indication", "okp_need_info", {}, [S.D02_DT_16_24, S.D01_DT_T4])
                return Result("dtp_booster", rec, ph, v, v, "info_missing", None, calc, conflicts, None)
        elif t25 and t25 < nd:
            nd = t25
    elif age == 25:
        rule, cite, interval = "dtp.rec.age25_dtpa", S.D02_PERT_25, 2
        nd = add_years(last, 2)
        if nd > on:
            interval = 10 if (age_last or 0) < 25 else 20
            nd = add_years(last, interval)
        cites_extra = [S.D01_DT_T4_25]
    else:
        # From 26: the age at the last dose sets the interval (D01 p14, p15; Table 4): a dose at 16-24 is followed
        # 10 years later, at 25-64 20 years later, from 65 10 years later; immunodeficiency 10 years (D02 4.1).
        # Without a birth date the age at that dose can be one of two values: decide only if both agree.
        ages, imms = p.ages_at(last, on) or [None], [imm] if imm is not None else ["none", "moderate"]
        grid = {(al, im): _dt_interval(age, al, im) for al in ages for im in imms}
        state = {k: add_years(last, iv[0]) <= on for k, iv in grid.items()}
        if len(set(state.values())) > 1:
            by_imm = any(len({state[(al, im)] for im in imms}) > 1 for al in ages)
            if by_imm:
                rec = V("needs_info", "dtp.rec.immuno_unknown", "dtp_need_immuno", {"last": last},
                        [S.D02_DT_IMMUNO, S.D02_DT_25_64])
            else:
                rec = V("needs_info", "dtp.rec.age_at_dose", "dtp_need_birthdate", {"last": last},
                        [S.D01_DT_AGE_AT_DOSE, S.D01_DT_65])
            ph = pharmacy(p, "dtp_booster", table, first_dose=False, product_has_ipv=product_has_ipv, on=on)
            v = V("needs_info", "okp.indication", "okp_need_info", {}, [S.D02_DT_25_64, S.D01_DT_AGE_AT_DOSE])
            calc.append(("dtp_interval", {"last": last, "age_last": None, "interval": None, "next": None}, "dtp.rec.age_at_dose"))
            return Result("dtp_booster", rec, ph, v, v, "info_missing", None, calc, conflicts, None)
        (age_last, _), (interval, rule, cite) = next(iter(grid.items()))
        nd = add_years(last, interval)
        if rule == "dtp.rec.dose_before_25" and age < 65:
            # D02 4.1 bands 25-64 at 20 years; the person missed the dTpa at 25 and is late on the D01 schedule,
            # which D02 4.1 covers as catch-up for late-vaccinated persons
            cites_extra = [S.D02_DT_CATCHUP, S.D01_DT_NO_CATCHUP]
            conflicts.append((S.D01_DT_AGE_AT_DOSE, S.D02_DT_25_64, "lex_specialis"))
        elif age < 65:
            cites_extra = [S.D01_DT_AGE_AT_DOSE, S.D01_DT_NO_CATCHUP]
    calc.append(("dtp_interval", {"last": last, "age_last": age_last, "interval": interval, "next": nd}, rule))
    if nd is None:
        rec = V("needs_info", rule, "need_age", {}, [cite])
        due = "needs_info"
    elif nd <= on:
        key = "dtp_due_young_dose" if rule == "dtp.rec.dose_before_25" else "dtp_due"
        rec = V("recommended", rule, key, {"last": last, "interval": interval, "next": nd},
                [cite, S.D01_DT_ADULT] + cites_extra)
        due = "booster"
    else:
        rec = V("due_later", rule, "dtp_due_later", {"last": last, "next": nd}, [cite, S.D01_DT_ADULT] + cites_extra)
        due = "up_to_date"
    ph = pharmacy(p, "dtp_booster", table, first_dose=False, product_has_ipv=product_has_ipv, on=on)
    ind = {"recommended": True, "needs_info": None}.get(rec.value, False)
    today, new = coverage(p, ind, [cite] + cites_extra[:1], ph, on=on)
    today, new = _not_due(today, new, due, nd, [cite, S.D01_DT_ADULT])
    return Result("dtp_booster", rec, ph, today, new, _status(rec, ph, due), nd, calc, conflicts, ind)


def _dt_interval(age: int, age_last: int | None, imm) -> tuple[int, str, object]:
    """Routine dT interval from 26 on, by the age at the last dose (D01 p14, p15, Table 4) and D02 4.1."""
    if age >= 65:
        if age_last is not None and age_last >= 65:
            return 10, "dtp.rec.65plus", S.D02_DT_65
        return 20, "dtp.rec.65_after_pre65_dose", S.D01_DT_65
    if _imm_any(imm):
        return 10, "dtp.rec.immuno", S.D02_DT_IMMUNO
    if age_last is not None and age_last < 25:
        return 10, "dtp.rec.dose_before_25", S.D01_DT_AGE_AT_DOSE
    return 20, "dtp.rec.25_64", S.D02_DT_25_64


def pneumococcal(p: Patient, table, on: date = TODAY) -> Result:
    age = p.age(on)
    calc = [("age", {"age": age, "birth": p.birth_date}, None)]
    imm = immuno_level(p)
    risk = has(p.conditions, "pcv")
    if _imm_any(imm):
        risk = True
    r65, b65 = reaches(p, 65, on)
    pcv = [d for d in p.history if d.counts_for == "pneumococcal" and d.confirmed]
    ppv = [d for d in p.history if d.counts_for == "ppv23" and d.confirmed]
    kinds = {d.kind for d in pcv}
    extra_ind = False
    if r65 == "yes" or (age is not None and age >= 18 and risk):
        base = ("pcv.rec.age65", "pcv_age65", [S.D01_PCV_65]) if r65 == "yes" else \
               ("pcv.rec.risk", "pcv_risk", [S.D01_PCV_65, S.D02_PCV_RISK])
        if kinds & {"pcv20", "pcv21"}:
            rec = V("not_recommended", "pcv.rec.done", "pcv_done", {}, [S.D01_PCV_65])
        elif kinds & {"pcv13", "pcv15"}:
            last = max(d.date for d in pcv)
            ok = add_years(last, 1) <= on
            rec = V("recommended" if ok else "due_later", "pcv.rec.supplement", "pcv_supplement",
                    {"date": add_years(last, 1)}, [S.D01_PCV_65])
            extra_ind = any(date(2023, 1, 1) <= d.date <= date(2025, 12, 31) for d in pcv)
        elif ppv and add_years(max(d.date for d in ppv), 1) > on:
            rec = V("due_later", "pcv.rec.after_ppv23", "pcv_after_ppv23", {"date": add_years(max(d.date for d in ppv), 1)},
                    [S.D01_PCV_PPV23])
        else:
            rec = V("recommended", base[0], base[1], {}, base[2])
    elif age is None or risk is None or (imm is None and age >= 18):
        rec = V("needs_info", "pcv.rec.risk", "pcv_need_risk", {}, [S.D01_PCV_65, S.D02_PCV_RISK])
    elif r65 == "soon":
        rec = V("due_later", "pcv.rec.age65", "pcv_due_65", {"date": b65}, [S.D01_PCV_65, S.D02_AGE_DEF])
    else:
        rec = V("not_recommended", "pcv.rec.none", "pcv_not_rec", {"date": b65}, [S.D01_PCV_65])
    ind = {"recommended": True, "needs_info": None}.get(rec.value, False)
    if rec.rule_id == "pcv.rec.supplement" and rec.value == "recommended":
        ind = extra_ind
    ph = pharmacy(p, "pneumococcal", table, first_dose=not pcv, on=on)
    rows = None
    if ind and rec.rule_id == "pcv.rec.supplement":
        rows = [S.D02_PCV_EXTRA]
    elif ind:
        rows = [S.D02_PCV_65] if r65 == "yes" else [S.D02_PCV_RISK]
    today, new = coverage(p, ind, rows or [S.D02_PCV_65, S.D02_PCV_RISK, S.D02_PCV_EXTRA], ph, on=on)
    return Result("pneumococcal", rec, ph, today, new, _status(rec, ph, "due"), rec.params.get("date") if rec.value == "due_later" else None,
                  calc, indication=ind)


def meningococcal_acwy(p: Patient, table, on: date = TODAY) -> Result:
    age = p.age(on)
    risk = has(p.conditions, "men")
    acwy = p.doses("meningococcal_acwy")
    ages = [p.ages_at(d.date, on) or [11] for d in acwy]
    teen_known = any(min(a) >= 11 for a in ages)
    teen_maybe = any(min(a) < 11 <= max(a) for a in ages)

    def decide(teen: bool) -> tuple[V, str]:
        if age is not None and 11 <= age < 20 and not teen:
            if age < 16:
                return V("recommended", "men.rec.teen", "men_teen", {}, [S.D01_MEN_1115, S.D01_MEN_TEEN, S.D02_MEN_TEEN]), "due"
            return V("recommended", "men.rec.teen_catchup", "men_teen_catchup", {},
                     [S.D01_MEN_CATCHUP, S.D01_MEN_TEEN, S.D02_MEN_TEEN]), "catch_up"
        if risk:
            return V("recommended", "men.rec.risk", "men_risk", {}, [S.D01_MEN_RISK, S.D02_MEN_RISK]), "due"
        if teen and risk is False and age is not None and 11 <= age < 20:
            # the one teen dose (D01 p14 schedule: 1 Impfdosis) is given; like PCV and RSV, done means no further dose
            return V("not_recommended", "men.rec.teen_done", "men_teen_done", {}, [S.D01_MEN_1115, S.D01_MEN_TEEN]), "up_to_date"
        if age is None or risk is None:
            return V("needs_info", "men.rec.risk", "men_need_risk", {}, [S.D01_MEN_RISK]), "due"
        return V("not_recommended", "men.rec.none", "men_not_rec", {}, [S.D01_MEN_RISK]), "due"

    rec, due = decide(teen_known)
    if not teen_known and teen_maybe:
        # without a birth date a prior dose may fall on either side of the 11th birthday (D01 p6, p14)
        other, _ = decide(True)
        if other.value != rec.value:
            rec = V("needs_info", "men.rec.age_at_dose", "men_need_birthdate", {},
                    [S.D01_MEN_1115, S.D01_MEN_TEEN, S.D02_MEN_TEEN])
    calc = [("men_doses", {"n": len(acwy), "menc": any(d.counts_for == "menc" for d in p.history)}, "men.menc_not_acwy")]
    ind = {"recommended": True, "not_recommended": False}.get(rec.value)
    ph = pharmacy(p, "meningococcal_acwy", table, first_dose=not acwy, on=on)
    rows = {"men.rec.teen": [S.D02_MEN_TEEN], "men.rec.teen_catchup": [S.D02_MEN_TEEN],
            "men.rec.risk": [S.D02_MEN_RISK]}.get(rec.rule_id) if ind else None
    today, new = coverage(p, ind, rows or [S.D02_MEN_TEEN, S.D02_MEN_RISK], ph, on=on)
    return Result("meningococcal_acwy", rec, ph, today, new, _status(rec, ph, due), None, calc, indication=ind)


def rsv(p: Patient, table, on: date = TODAY) -> Result:
    age = p.age(on)
    done = p.doses("rsv")
    very_high = has(p.conditions, "rsv_very_high")
    high = has(p.conditions, "rsv_high")
    if very_high:
        high = True  # D05 Table 3: every very-high-risk entry is also in the high-risk column
    if p.nursing_home_resident:
        high = True
    elif high is False and p.nursing_home_resident is None:
        high = None
    lvl = immuno_level(p)
    if lvl is None or lvl == "severe":
        very_high = very_high or None  # only some severe forms are in Table 3: ask which condition
    if lvl is None or IMMUNO_RANK[lvl] >= 1:
        high = high or None
    calc = [("age", {"age": age, "birth": p.birth_date}, None)]
    t3 = [S.D05_TABLE3]
    maternal = False
    if p.pregnant:
        dd, ga = p.due_date, p.ga_days(on)
        win = [S.D05_MAT_WINDOW, S.D02_RSV_PREG]
        # completed weeks plus days (29+3); with only the week known the day is open: 29+x, i.e. the 30th week
        wk = None if ga is None else f"{ga[0] // 7}+{ga[0] % 7}" if ga[0] == ga[1] else f"{ga[0] // 7}+x"
        calc.append(("rsv_ga", {"term": dd, "ga": wk}, "rsv.maternal.window"))
        if done or p.rsv_previous_dose:
            rec = V("not_recommended", "rsv.rec.maternal_once", "rsv_maternal_prior", {}, [S.D05_MAT_ONCE])
        elif p.infant_rsv_antibody:
            rec = V("not_recommended", "rsv.rec.infant_antibody", "rsv_infant_antibody", {}, [S.D05_MAT_MAB])
        elif age is not None and age < 18:
            rec = V("not_recommended", "rsv.rec.maternal_age", "rsv_maternal_under18", {}, [S.D05_MAT_18])
        elif ga is None:
            rec = V("needs_info", "rsv.rec.maternal", "rsv_need_maternal", {}, win)
        elif ga[0] > 252:  # past 36+0 on every possible day of the reported week
            rec = V("not_recommended", "rsv.rec.maternal_window", "rsv_maternal_past", {"week": wk}, win)
        elif dd is None:
            rec = V("needs_info", "rsv.rec.maternal", "rsv_need_due_date", {"week": wk}, win)
        elif dd.month not in (10, 11, 12, 1, 2, 3):
            rec = V("not_recommended", "rsv.rec.maternal_season", "rsv_maternal_season", {"due": dd}, win)
        elif ga[0] < 224:
            rec = V("due_later", "rsv.rec.maternal", "rsv_maternal_later", {"week": wk, "date": dd - timedelta(days=56)}, win)
        else:
            rec = V("recommended", "rsv.rec.maternal", "rsv_maternal", {"week": wk}, win + [S.D05_MAT_MAB, S.D05_MAT_14D])
            maternal = True
    elif done or p.rsv_previous_dose:
        rec = V("not_recommended", "rsv.rec.done", "rsv_done", {}, [S.D05_ONE])
    elif p.pregnant is None and age is not None and 18 <= age < 50:
        # maternal RSV (D05 p4) depends on pregnancy, and is the only RSV dose OKP pays for adults (D02 p21)
        rec = V("needs_info", "rsv.rec.pregnancy", "rsv_need_pregnancy", {}, [S.D05_MAT_WINDOW, S.D05_18] + t3)
    elif age is None:
        rec = V("needs_info", "rsv.rec.age", "need_age", {}, [S.D05_75])
    else:
        r75, b75 = reaches(p, 75, on)
        r65, b65 = reaches(p, 65, on)
        if r75 == "yes":
            rec = V("recommended", "rsv.rec.age75", "rsv_age75", {}, [S.D05_75, S.D05_ONE])
        elif age >= 65 and high:
            rec = V("recommended", "rsv.rec.65_high", "rsv_65_high", {}, [S.D05_65] + t3 + [S.D01_RSV_FRAIL])
        elif age >= 18 and very_high:
            rec = V("recommended", "rsv.rec.18_very_high", "rsv_18_very_high", {}, [S.D05_18] + t3)
        elif (age >= 65 and high is None) or (18 <= age < 65 and very_high is None):
            rec = V("needs_info", "rsv.rec.risk", "rsv_need_risk", {}, [S.D05_65, S.D05_18] + t3 + [S.D01_RSV_FRAIL])
        elif r65 == "soon" and high:
            rec = V("due_later", "rsv.rec.65_high", "rsv_due_65_high", {"date": b65}, [S.D05_65] + t3 + [S.D02_AGE_DEF])
        elif r65 == "soon" and high is None:
            rec = V("needs_info", "rsv.rec.risk", "rsv_need_risk", {}, [S.D05_65] + t3 + [S.D01_RSV_FRAIL])
        elif r75 == "soon":
            rec = V("due_later", "rsv.rec.age75", "rsv_due_75", {"date": b75}, [S.D05_75, S.D02_AGE_DEF])
        else:
            rec = V("not_recommended", "rsv.rec.none", "rsv_not_rec", {"date": b75}, [S.D05_75] + t3)
    ph = pharmacy(p, "rsv", table, first_dose=True, on=on)
    if maternal:
        today, new = coverage(p, True, [S.D02_RSV_PREG, S.D02_RSV_LIMIT], ph, on=on)
    elif p.pregnant or rec.rule_id == "rsv.rec.pregnancy":
        today, new = coverage(p, None if rec.value == "needs_info" else False, [S.D02_RSV_PREG, S.D02_RSV_LIMIT], ph,
                              not_covered_key="okp_rsv_window", on=on)
    else:
        v = V("not_covered", "okp.rsv.adults", "okp_rsv_adults", {}, [S.D02_RSV_LIMIT, S.D05_NOT_PAID])
        today, new = v, v
    return Result("rsv", rec, ph, today, new, _status(rec, ph, "due"), rec.params.get("date") if rec.value == "due_later" else None,
                  calc, indication=maternal)


RULES = {"influenza": influenza, "covid19": covid19, "tbe": tbe, "herpes_zoster": herpes_zoster,
         "dtp_booster": dtp_booster, "pneumococcal": pneumococcal, "meningococcal_acwy": meningococcal_acwy, "rsv": rsv}
