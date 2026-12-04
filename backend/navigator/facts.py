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

    def with_(self, **kw) -> "Patient":
        return replace(self, **kw)

    def age(self, on: date = TODAY) -> int | None:
        if self.birth_date:
            b = self.birth_date
            return on.year - b.year - ((on.month, on.day) < (b.month, b.day))
        return self.age_years  # without a birth date the age is taken as constant; the engine asks for the date when a birthday decides

    def birthday(self, n: int) -> date | None:
        return add_years(self.birth_date, n) if self.birth_date else None

    def age_at(self, d: date) -> int | None:
        if self.birth_date:
            b = self.birth_date
            return d.year - b.year - ((d.month, d.day) < (b.month, b.day))
        if self.age_years is not None:  # approximate when only the age is known
            return self.age_years - (TODAY.year - d.year)
        return None

    def doses(self, vaccine: str, confirmed_only: bool = True) -> list[Dose]:
        ds = [d for d in self.history if d.counts_for == vaccine and (d.confirmed or not confirmed_only)]
        return sorted(ds, key=lambda d: d.date)

    def unconfirmed(self) -> list[Dose]:
        return [d for d in self.history if not d.confirmed]
