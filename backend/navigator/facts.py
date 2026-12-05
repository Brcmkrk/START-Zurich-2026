"""Patient facts. None always means unknown; the engine asks only for unknowns that change a verdict."""
import re
from dataclasses import dataclass, field, replace
from datetime import date, timedelta

TODAY = date(2026, 12, 5)  # case rule: "Use 5 December 2026 as today"
REFORM = date(2027, 1, 1)  # KLV Art. 4a para 1bis in force (pharmacists bill OKP)

VACCINES = ["influenza", "covid19", "tbe", "herpes_zoster", "dtp_booster", "pneumococcal", "meningococcal_acwy", "rsv"]

# Dose names a booklet or a pharmacist may enter, mapped to the vaccine they count for. Keys are components;
# PRODUCTS below maps product names and booklet spellings to these components.
DOSE_ALIASES = {
    "influenza": "influenza", "flu": "influenza", "grippe": "influenza",
    "covid19": "covid19", "covid": "covid19",
    "tbe": "tbe", "fsme": "tbe",
    "herpes_zoster": "herpes_zoster", "shingrix": "herpes_zoster", "zoster_subunit": "herpes_zoster",
    "zoster_live": "zoster_live", "zostavax": "zoster_live",
    "dtp_booster": "dtp_booster", "dt": "dtp_booster", "td": "dtp_booster", "dtpa": "dtp_booster",
    "dtpa-ipv": "dtp_booster", "dt-ipv": "dtp_booster", "t": "dtp_booster", "tetanus": "dtp_booster",
    "dtp_child": "dtp_booster",
    "pcv": "pneumococcal", "pcv13": "pneumococcal", "pcv15": "pneumococcal", "pcv20": "pneumococcal",
    "pcv21": "pneumococcal", "ppv23": "ppv23", "pneumococcal": "pneumococcal",
    "meningococcal_acwy": "meningococcal_acwy", "menacwy": "meningococcal_acwy", "mcv-acwy": "meningococcal_acwy",
    "menacwy_ps": "menacwy_ps",  # polysaccharide ACWY (Mencevax): not the conjugate vaccine D01 recommends
    "menc": "menc", "rsv": "rsv",
    "other": "other",  # a vaccine outside the eight (MMR, hepatitis, HPV, MenB, travel vaccines)
}

# Product names and booklet spellings (the five pack booklets and the Swiss market), lowercased, mapped to a component.
_P = {
    "dtp_child": "diteper diteper-polio dite dite-polio ditepol dtp dtpa dtap dtp-polio dtpa-polio dtpa-ipv-hib "
                 "dtpa-ipv-hib-hbv dtpa-hbv-ipv-hib dtap-ipv-hib infanrix infanrix-hexa infanrix-ipv infanrix-penta "
                 "infanrix-dtpa-ipv hexyon vaxelis pentavac tetravac",
    "dtpa": "tdap boostrix adacel covaxis",
    "dtpa-ipv": "dtap-ipv tdap-ipv boostrix-polio boostrixpolio repevax adacel-polio",
    "dt": "dt-polio ditanrix dt-reduct",
    "td": "td-pur tdpur td-rix td-virelon",
    "dt-ipv": "td-ipv revaxis",
    "t": "tt tetanol tétanos tetano starrkrampf",
    "tbe": "fsme-immun fsme-immune encepur encepur-n ticovac",
    "influenza": "vaxigrip vaxigrip-tetra efluelda fluarix fluarix-tetra influvac influvac-tetra flucelvax fluad "
                 "fluad-tetra fluenz supemtek agrippal inflexal mutagrip fluzone",
    "covid19": "covid-19 sars-cov-2 comirnaty spikevax nuvaxovid jcovden vaxzevria bimervax",
    "herpes_zoster": "rzv",
    "zoster_live": "zvl",
    "pcv13": "prevenar-13 prevenar13",
    "pcv15": "vaxneuvance",
    "pcv20": "prevenar-20 prevenar20 apexxnar",
    "pcv21": "capvaxive",
    "pcv": "prevenar",
    "ppv23": "pneumovax pneumovax-23 ppsv23",
    "menacwy": "menveo nimenrix menquadfi mcv4 menacwy-crm menacwy-tt",
    "menacwy_ps": "mencevax mencevax-acwy",
    "menc": "menjugate neisvac-c neisvac meningitec",
    "rsv": "arexvy abrysvo mresvia",
    "other": "mmr ror mpr priorix priorix-tetra m-m-rvaxpro mmrvaxpro proquad varilrix varivax engerix engerix-b "
             "hbvaxpro heprecomb twinrix havrix epaxal vaqta hepatitis hépatite gardasil gardasil-9 cervarix hpv "
             "bexsero trumenba menb dukoral vivotif typhim stamaril ixiaro rabipur verorab act-hib hib polio ipv "
             "poliorix bcg qdenga dengvaxia vaxchora imvanex jynneos",
}
PRODUCTS = {name: comp for comp, names in _P.items() for name in names.split()}
PRODUCTS.update({k: k for k in DOSE_ALIASES})


def _norm(name: str) -> list[str]:
    """Lowercased words of a booklet entry; "Boostrix® Polio" -> boostrix-polio and its parts."""
    s = re.sub(r"[®™*]|\(.*?\)", " ", name.lower()).replace("+", " ").replace(",", " ")
    words = [w for w in re.split(r"[\s/]+", s) if w]
    out = []
    for i in range(len(words)):  # word pairs first ("boostrix polio", "prevenar 13"), then single words
        if i + 1 < len(words):
            out.append(words[i] + "-" + words[i + 1])
        out.append(words[i])
    return out + [part for w in words for part in w.split("-") if part and part != w]


def resolve_dose_name(name: str | None) -> str | None:
    """The component a dose name stands for, or None when no known name matches or the names disagree."""
    if not name:
        return None
    whole = name.strip().lower()
    if whole in PRODUCTS:
        return PRODUCTS[whole]
    hits = []
    for w in _norm(name):
        if w in PRODUCTS and PRODUCTS[w] not in hits:
            hits.append(PRODUCTS[w])
    if not hits:
        return None
    first = hits[0]
    rest = [h for h in hits if DOSE_ALIASES[h] != DOSE_ALIASES[first] and DOSE_ALIASES[h] != "other"]
    if DOSE_ALIASES[first] == "other":  # "DiTe Polio": polio is part of the combination, tetanus decides
        real = [h for h in hits if DOSE_ALIASES[h] != "other"]
        if real:
            first, rest = real[0], [h for h in real if DOSE_ALIASES[h] != DOSE_ALIASES[real[0]]]
    return None if rest else first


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
    def kind(self) -> str:
        """The component: from the vaccine name, else from the product name. A product that names a more specific
        component of the same vaccine decides ('pneumococcal' with product 'Prevenar 13' is PCV13): a booklet scan
        sends the vaccine it counts for beside the printed product."""
        named, product = resolve_dose_name(self.vaccine), resolve_dose_name(self.product)
        same = DOSE_ALIASES.get(product, product) == DOSE_ALIASES.get(named, named) or (named, product) == ("pneumococcal", "ppv23")
        if named and product and product != named and same:
            return product
        return named or product or self.vaccine.lower()

    @property
    def counts_for(self) -> str:
        return DOSE_ALIASES.get(self.kind, self.kind)

    @property
    def has_pertussis(self) -> bool:
        components = ("dtpa", "dtpa-ipv", "dtp_child")
        return self.kind in components or resolve_dose_name(self.product) in components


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
    # where the person lives when the text names a home canton other than the pharmacy's: it decides the TBE
    # risk area (D01 p22, 'in einem Risikogebiet wohnen'); everything else follows the pharmacy canton
    home_canton: str | None = None
    injury: str | None = None  # none | clean_minor | other_wound (D01 Table 10)
    dt_basic_complete: bool | None = None  # tetanus basic series complete (D01 Table 4); history can establish it
    history: tuple[Dose, ...] = field(default_factory=tuple)
    heart_failure_covid_criterion: bool | None = None  # NT-proBNP > 125 pg/ml or cardiomyopathy (D01 p29, D02 4.16)
    birth_range: tuple[date, date] | None = None  # without a birth date: the dates the stated age allows (inclusive)
    # latest confirmed SARS-CoV-2 infection (D01 p16 and p30): None unknown, "none_recent" none in the six months
    # before the case date, "YYYY-MM" (day unknown) or "YYYY-MM-DD". Never a dose: it only moves the next COVID dose.
    covid19_infection: str | None = None
    immunodeficiency_present: bool | None = None  # presence stated without a severity
    pertussis_this_pregnancy: bool | None = None  # a dose reported in this pregnancy without a date
    delivery_date: date | None = None
    rsv_previous_dose: bool | None = None
    infant_rsv_antibody: bool | None = None
    tbe_last_only: bool | None = None
    tbe_dose_count: int | None = None
    zoster_dose_count: int | None = None
    pregnancy_day: int | None = None  # day within the completed week, when given
    # contraindications (D01 p43, 5 c): anaphylaxis after an earlier vaccination or to a vaccine component; a severe
    # acute illness today (the vaccination is postponed); an egg allergy (only anaphylaxis to a component counts)
    severe_vaccine_reaction: bool | None = None
    acute_illness: bool | None = None
    egg_allergy: bool | None = None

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
            if self.pregnancy_day is not None:
                g += self.pregnancy_day
                return g, g
            return g, g + 6
        return None

    def doses(self, vaccine: str, confirmed_only: bool = True) -> list[Dose]:
        ds = [d for d in self.history if d.counts_for == vaccine and (d.confirmed or not confirmed_only)]
        return sorted(ds, key=lambda d: d.date)

    def tbe_series_open(self) -> str | None:
        """The fact the TBE schedule still needs when exactly one dose is dated: the number of doses when only the
        last one is dated ('tbe_dose_count'), or another dose's date ('history') when two doses were stated, or more
        than one when the dated dose is not known to be the last (a booster counts from the last dose). None when the
        schedule can be read."""
        if len(self.doses("tbe")) != 1:
            return None
        if self.tbe_dose_count is None:
            return "tbe_dose_count" if self.tbe_last_only else None
        if self.tbe_dose_count == 2 or (self.tbe_dose_count > 2 and not self.tbe_last_only):
            return "history"
        return None

    def infection_days(self) -> tuple[date, date] | None:
        """The first and last day the confirmed infection can fall on; None when unknown or none in the last six
        months. A month that contains the case date ends on the case date."""
        v = self.covid19_infection
        if not v or v == "none_recent":
            return None
        if len(v) == 7:
            y, m = int(v[:4]), int(v[5:])
            end = date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)
            return date(y, m, 1), min(end, TODAY)
        d = date.fromisoformat(v)
        return d, d

    def unconfirmed(self) -> list[Dose]:
        return [d for d in self.history if not d.confirmed]
