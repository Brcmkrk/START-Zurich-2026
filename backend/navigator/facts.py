"""Patient facts. None always means unknown; the engine asks only for unknowns that change a verdict."""
from dataclasses import dataclass, field, replace
from datetime import date, timedelta

TODAY = date(2026, 12, 5)  # case rule: "Use 5 December 2026 as today"
REFORM = date(2027, 1, 1)  # KLV Art. 4a para 1bis in force (pharmacists bill OKP)

VACCINES = ["influenza", "covid19", "tbe", "herpes_zoster", "dtp_booster", "pneumococcal", "meningococcal_acwy", "rsv"]

# Dose names a booklet or a pharmacist may enter, mapped to the vaccine they count for.
DOSE_ALIASES = {
    "influenza": "influenza", "flu": "influenza", "grippe": "influenza",
    "covid19": "covid19", "covid": "covid19",
    "tbe": "tbe", "fsme": "tbe",
    "herpes_zoster": "herpes_zoster", "shingrix": "herpes_zoster", "zoster_subunit": "herpes_zoster",
    "zoster_live": "zoster_live", "zostavax": "zoster_live",
    "dtp_booster": "dtp_booster", "dt": "dtp_booster", "td": "dtp_booster", "dtpa": "dtp_booster",
    "dtpa-ipv": "dtp_booster", "dt-ipv": "dtp_booster", "t": "dtp_booster", "tetanus": "dtp_booster",
    "pcv": "pneumococcal", "pcv13": "pneumococcal", "pcv15": "pneumococcal", "pcv20": "pneumococcal",
    "pcv21": "pneumococcal", "ppv23": "ppv23", "pneumococcal": "pneumococcal",
    "meningococcal_acwy": "meningococcal_acwy", "menacwy": "meningococcal_acwy", "mcv-acwy": "meningococcal_acwy",
    "menc": "menc", "rsv": "rsv",
}


def add_years(d: date, n: int) -> date:
    try:
        return d.replace(year=d.year + n)
    except ValueError:  # 29 Feb
        return d.replace(year=d.year + n, day=28)


def add_months(d: date, n: int) -> date:
    y, m = divmod(d.month - 1 + n, 12)
    y, m = d.year + y, m + 1
    for day in (d.day, 30, 29, 28):
        try:
            return date(y, m, day)
        except ValueError:
            continue
    raise ValueError(d)


@dataclass(frozen=True)
class Dose:
    vaccine: str
    date: date
    product: str | None = None
    source: str = "booklet"
    confirmed: bool = True

    @property
    def counts_for(self) -> str:
        return DOSE_ALIASES.get(self.vaccine.lower(), self.vaccine.lower())

    @property
    def kind(self) -> str:
        return self.vaccine.lower()


def _age(b: date, on: date) -> int:
    return on.year - b.year - ((on.month, on.day) < (b.month, b.day))


def birth_window(age: int, on: date = TODAY) -> tuple[date, date]:
    """Every birth date at which a person is `age` on `on`: after the (age+1)-th birthday falls past `on`."""
    return add_years(on, -(age + 1)) + timedelta(days=1), add_years(on, -age)


@dataclass(frozen=True)
class Patient:
    canton: str
    birth_date: date | None = None
    age_years: int | None = None
    pregnant: bool | None = None
    pregnancy_week: int | None = None
    due_date: date | None = None
    immunodeficiency: str | None = None  # none | moderate | severe
    conditions: tuple[str, ...] | None = None
    nursing_home_resident: bool | None = None
    vaccination_record_available: bool | None = None
    contact_with_risk_persons: bool | None = None
    stays_in_tbe_area: bool | None = None
    injury: str | None = None  # none | clean_minor | other_wound (D01 Table 10)
    dt_basic_complete: bool | None = None  # tetanus basic series complete (D01 Table 4); history can establish it
    history: tuple[Dose, ...] = field(default_factory=tuple)
    heart_failure_covid_criterion: bool | None = None  # NT-proBNP > 125 pg/ml or cardiomyopathy (D01 p29, D02 4.16)
    birth_range: tuple[date, date] | None = None  # without a birth date: the dates the stated age allows (inclusive)

    def with_(self, **kw) -> "Patient":
        return replace(self, **kw)

    def age(self, on: date = TODAY) -> int | None:
        if self.birth_date:
            return _age(self.birth_date, on)
        if self.birth_range:
            young, old = _age(self.birth_range[1], on), _age(self.birth_range[0], on)
            if young == old:
                return young
        return self.age_years  # without a birth date the age is taken as constant; the engine asks for the date when a birthday decides

    def birthday(self, n: int) -> date | None:
        return add_years(self.birth_date, n) if self.birth_date else None

    def age_at(self, d: date) -> int | None:
        if self.birth_date:
            b = self.birth_date
            return d.year - b.year - ((d.month, d.day) < (b.month, b.day))
        if self.birth_range and len(self.ages_at(d)) == 1:
            return self.ages_at(d)[0]
        if self.age_years is not None:  # approximate when only the age is known
            return self.age_years - (TODAY.year - d.year)
        return None

    def record(self) -> bool | None:
        """Is there a vaccination record? The pharmacist's answer; unanswered, a documented dose (not one the patient
        only remembers) shows there is one."""
        if self.vaccination_record_available is not None:
            return self.vaccination_record_available
        return True if any(d.source != "patient" for d in self.history) else None

    def ages_at(self, d: date, on: date = TODAY) -> list[int]:
        """Every age the person can have had on date d. One value with a birth date; with only the age on `on`,
        the birthday can fall between d's and on's day of the year, so up to two values."""
        if self.birth_date:
            return [self.age_at(d)]
        if self.birth_range:  # the stated age holds on 5 Dec 2026, so the possible birth dates are fixed
            return list(range(_age(self.birth_range[1], d), _age(self.birth_range[0], d) + 1))
        a = self.age(on)
        if a is None:
            return []
        x = a - (on.year - d.year)
        md, mo = (d.month, d.day), (on.month, on.day)
        # age(d) = x + [on before birthday] - [d before birthday]: x-1 needs d earlier in the year than on, x+1 later
        return [x - 1, x] if md < mo else [x, x + 1] if md > mo else [x]

    def ga_days(self, on: date = TODAY) -> tuple[int, int] | None:
        """Gestational age on `on` in days, as (earliest, latest). The due date fixes it (term = 280 days);
        a completed week entered for the case date spans that week's seven days."""
        if not self.pregnant:
            return None
        if self.due_date:
            g = 280 - (self.due_date - on).days
            return g, g
        if self.pregnancy_week is not None:
            g = self.pregnancy_week * 7 + (on - TODAY).days
            return g, g + 6
        return None

    def doses(self, vaccine: str, confirmed_only: bool = True) -> list[Dose]:
        ds = [d for d in self.history if d.counts_for == vaccine and (d.confirmed or not confirmed_only)]
        return sorted(ds, key=lambda d: d.date)

    def unconfirmed(self) -> list[Dose]:
        return [d for d in self.history if not d.confirmed]
