import type { BookletCrop, BookletEntry, BookletPerson, Citation, Decision, Dose, Verdict, VaccineDecision, VaccineId } from '../../types/api';
import { isIsoDate } from '../../lib/date';

/** The words the engine read for each fact: one string ("a + b") or a list of strings. */
export type Evidence = Record<string, string | string[] | null | undefined>;

export function evidenceParts(ev: Evidence[string]): string[] {
  const list = Array.isArray(ev) ? ev : typeof ev === 'string' ? ev.split(' + ') : [];
  return list
    .filter((p): p is string => typeof p === 'string')
    .map((p) => p.trim())
    .filter(Boolean);
}

/** What the engine read from a typed counter question (POST /api/ask, contract on task/contract). */
/**
 * A vaccine the question names that this tool does not assess (I3): the words read, and where to check when the engine
 * knows: a sentence, or the source passages it points to (pointer {kind, citations}).
 */
export interface OutOfScope {
  vaccine: string;
  words: string;
  pointer?: string | null;
  citations?: Citation[];
}

/** Out-of-scope items as the engine sends them; an older engine sent plain strings. */
export function outOfScopeItems(raw: unknown): OutOfScope[] {
  if (!Array.isArray(raw)) return [];
  const out: OutOfScope[] = [];
  for (const x of raw) {
    if (typeof x === 'string' && x.trim()) out.push({ vaccine: x, words: x });
    else if (x && typeof x === 'object') {
      const o = x as Record<string, unknown>;
      const words = typeof o.words === 'string' && o.words.trim() ? o.words : typeof o.vaccine === 'string' ? o.vaccine : '';
      if (!words) continue;
      const p = o.pointer as unknown;
      const cites =
        p && typeof p === 'object' && Array.isArray((p as { citations?: unknown }).citations)
          ? ((p as { citations: unknown[] }).citations.filter(
              (c) => !!c && typeof c === 'object' && typeof (c as Citation).doc_id === 'string',
            ) as Citation[])
          : [];
      out.push({
        vaccine: typeof o.vaccine === 'string' ? o.vaccine : words,
        words,
        pointer: typeof p === 'string' && p.trim() ? p : null,
        citations: uniqueCites(cites),
      });
    }
  }
  return out;
}

export interface AskRead {
  language: 'de' | 'fr' | 'en';
  vaccines: VaccineId[];
  out_of_scope: (OutOfScope | string)[];
  patient: Partial<Facts>;
  evidence: Evidence;
  open: string[];
  year_only?: [number, number][];
  recognised: boolean;
  /** A place outside Switzerland (Liechtenstein) the question names, in its words; the table covers the 26 cantons. */
  outside_switzerland?: string | null;
}

export interface AskResponse {
  language: 'de' | 'fr' | 'en';
  read: AskRead;
  recognised: boolean;
  missing: ('canton' | 'age')[];
  decision: Decision | null;
  answer?: string;
  /** With a decision: the answer's lines that are not the verdicts (after-care, travel, out of scope, a conflict). */
  notes?: string[];
}

/** Every patient fact the screen can hold. null = unknown: the engine asks only for unknowns that change a verdict. */
export interface Facts {
  canton: string | null;
  age_years: number | null;
  birth_date: string | null;
  pregnant: boolean | null;
  pregnancy_week: number | null;
  due_date: string | null;
  immunodeficiency: 'none' | 'moderate' | 'severe' | null;
  /** "Weakened immune system: yes" without a severity (a phone call, a typed question); the engine refers it. */
  immunodeficiency_present: boolean | null;
  conditions: string[] | null;
  nursing_home_resident: boolean | null;
  vaccination_record_available: boolean | null;
  contact_with_risk_persons: boolean | null;
  stays_in_tbe_area: boolean | null;
  injury: 'none' | 'clean_minor' | 'other_wound' | null;
  dt_basic_complete: boolean | null;
  heart_failure_covid_criterion: boolean | null;
  history: Dose[];
}

export type FactKey = keyof Facts;

export const blankFacts = (): Facts => ({
  canton: null,
  age_years: null,
  birth_date: null,
  pregnant: null,
  pregnancy_week: null,
  due_date: null,
  immunodeficiency: null,
  immunodeficiency_present: null,
  conditions: null,
  nursing_home_resident: null,
  vaccination_record_available: null,
  contact_with_risk_persons: null,
  stays_in_tbe_area: null,
  injury: null,
  dt_basic_complete: null,
  heart_failure_covid_criterion: null,
  history: [],
});

/** Facts that are yes / no / unknown. */
export const BOOL_FACTS: FactKey[] = [
  'pregnant',
  'nursing_home_resident',
  'vaccination_record_available',
  'contact_with_risk_persons',
  'stays_in_tbe_area',
  'dt_basic_complete',
  'heart_failure_covid_criterion',
];

/** The contract's patient object: known facts only (an unknown is left out, never guessed). */
export function patientBody(f: Facts): Record<string, unknown> {
  const p: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(f)) {
    if (v == null || v === '') continue;
    if (k === 'history' && Array.isArray(v) && v.length === 0) continue;
    p[k] = v;
  }
  return p;
}

export const ready = (f: Facts) => !!f.canton && (f.age_years != null || !!f.birth_date);

/* ---------- the four answers per vaccine ---------- */

export type RowKey = 'recommended' | 'pharmacy' | 'coverage.today' | 'coverage.from_2027_01_01';
export const ROWS: RowKey[] = ['recommended', 'pharmacy', 'coverage.today', 'coverage.from_2027_01_01'];

export function verdictOf(v: VaccineDecision, row: RowKey): Verdict | undefined {
  if (row === 'recommended') return v.recommended;
  if (row === 'pharmacy') return v.pharmacy;
  if (row === 'coverage.today') return v.coverage.today;
  return v.coverage.from_2027_01_01;
}

export const cellKey = (vaccine: string, row: RowKey) => `${vaccine}.${row}`;

/** Every verdict cell of a decision, as key -> value. */
export function signature(d: Decision | null): Map<string, string> {
  const m = new Map<string, string>();
  if (!d) return m;
  for (const v of d.vaccines)
    for (const r of ROWS) {
      const verdict = verdictOf(v, r);
      if (verdict) m.set(cellKey(v.vaccine, r), verdict.value);
    }
  return m;
}

/** Cells whose value differs between two decisions (cells present in both). */
export function diffCells(a: Decision | null, b: Decision | null): Set<string> {
  const sb = signature(b);
  const out = new Set<string>();
  for (const [k, v] of signature(a)) {
    const w = sb.get(k);
    if (w !== undefined && w !== v) out.add(k);
  }
  return out;
}

/** Tone of a verdict value: yes, a condition, open, later, a doctor, or no. */
export type Tone = 'yes' | 'cond' | 'open' | 'later' | 'stop' | 'no';
const TONE: Record<string, Tone> = {
  recommended: 'yes',
  allowed: 'yes',
  covered_pharmacy: 'yes',
  same_visit_ok: 'yes',
  covered_with_medical_order: 'cond',
  followup_doses_only: 'cond',
  optional_on_request: 'later',
  due_later: 'later',
  needs_info: 'open',
  doctor_needed: 'stop',
  not_recommended: 'no',
  not_covered: 'no',
};
export const toneOf = (value: string): Tone => TONE[value] ?? 'no';

const STATUS_TONE: Record<string, Tone> = {
  due_now: 'yes',
  booster_due: 'yes',
  catch_up: 'yes',
  up_to_date: 'yes',
  due_later: 'later',
  on_request: 'later',
  info_missing: 'open',
  doctor_needed: 'stop',
  not_recommended: 'no',
};
export const statusTone = (s: string): Tone => STATUS_TONE[s] ?? 'no';

/* ---------- answers that map onto the history list ---------- */

const DOSE_Q = /^history\[(\d+)\]\.(confirmed|date)$/;
/** I1: the date of the last dose of one vaccine (last_dose.dtp_booster), or "unknown". */
const LAST_DOSE_Q = /^last_dose\.([a-z0-9_]+)$/;

/**
 * Applies an answer to a question field. history[i].confirmed: yes confirms entry i, no removes it.
 * last_dose.<vaccine>: a date adds that dose as the person states it (source patient); "unknown" means there is no
 * record to look the date up in (vaccination_record_available = false), so the engine answers without it.
 */
export function applyAnswer(facts: Facts, field: string, value: unknown): Facts {
  const last = LAST_DOSE_Q.exec(field);
  if (last) {
    // the person's answer replaces what the person said before about the same vaccine: a date the engine refused
    // (dated before birth) is corrected by answering again, never kept beside the new one. Booklet doses stay.
    const vaccine = last[1]!;
    const kept = facts.history.filter((h) => !(h.source === 'patient' && h.vaccine === vaccine));
    if (typeof value === 'string' && isIsoDate(value)) {
      const dose: Dose = { vaccine, date: value, source: 'patient', confirmed: true };
      return { ...facts, history: mergeDoses(kept, [dose]) };
    }
    return { ...facts, history: kept, vaccination_record_available: false };
  }
  if (field === 'conditions' && !Array.isArray(value)) {
    const known = facts.conditions ?? [];
    const next = value === 'none' || value == null ? known : [...new Set([...known, String(value)])];
    return { ...facts, conditions: next };
  }
  // a severity replaces a bare "yes" / "no" to "weakened immune system"
  if (field === 'immunodeficiency')
    return { ...facts, immunodeficiency: value as Facts['immunodeficiency'], immunodeficiency_present: value == null ? null : value !== 'none' };
  const m = DOSE_Q.exec(field);
  if (!m) return { ...facts, [field]: value } as Facts;
  const i = Number(m[1]);
  const prop = m[2] as 'confirmed' | 'date';
  if (prop === 'confirmed' && value === false) return { ...facts, history: facts.history.filter((_, j) => j !== i) };
  return {
    ...facts,
    history: facts.history.map((h, j) => (j === i ? { ...h, [prop]: value, confirmed: true } : h)),
  };
}

/**
 * The conditions question offers one code per option (contracts/openapi.yaml, Question.field): an option adds its code
 * to the conditions already known, and "none" keeps them as they are (an empty list when none were known). A "none"
 * option is added first when the engine sent none, so the question can always be answered no.
 */
export function normalizeQuestion(d: Decision, noneLabel: string): Decision {
  const q = d.question;
  if (!q || q.field !== 'conditions' || !q.options?.length || q.options.some((o) => o.value === 'none')) return d;
  return { ...d, question: { ...q, options: [{ value: 'none', label: noneLabel }, ...q.options] } };
}

/** The fact a question field belongs to (history[i].x belongs to history). */
export const factOfField = (field: string): string => (DOSE_Q.test(field) || LAST_DOSE_Q.test(field) ? 'history' : field);

/** The vaccine a last_dose.<vaccine> question asks about, or null for any other field. */
export const lastDoseVaccine = (field: string): string | null => LAST_DOSE_Q.exec(field)?.[1] ?? null;

/** n years after an ISO day; 29 February becomes 28 February, as the engine's add_years does. */
function addYearsIso(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const day = m === 2 && d === 29 && !(new Date(Date.UTC(y + n, 1, 29)).getUTCMonth() === 1) ? 28 : d;
  return `${String(y + n).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * The earliest day a dose can have been given: the birth date, or without one the earliest birth date the stated age
 * allows on the reference date (the engine's birth_window: age 40 on 2026-12-05 allows 1985-12-06). The engine refuses
 * a dose dated before it, so the date field does not offer one. Null when neither is known.
 */
export function earliestDose(facts: Pick<Facts, 'birth_date' | 'age_years'>, today: string): string | null {
  if (facts.birth_date && isIsoDate(facts.birth_date)) return facts.birth_date;
  const age = facts.age_years;
  if (age == null || !Number.isInteger(age) || age < 0) return null;
  const before = addYearsIso(today, -(age + 1));
  const next = new Date(`${before}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10);
}

/**
 * The earliest date the person can state for a dose: 1 January of the earliest birth year. The engine stores a dose
 * the person remembers only by year as its first day, and refuses a stated dose only when its year is earlier
 * (engine.py, the dose-before-birth check), so the question's date field allows the same.
 */
export function earliestStatedDose(facts: Pick<Facts, 'birth_date' | 'age_years'>, today: string): string | null {
  const first = earliestDose(facts, today);
  return first ? `${first.slice(0, 4)}-01-01` : null;
}

/* ---------- citations ---------- */

export interface CiteGroup {
  key: string;
  doc: string;
  pages: string;
  cites: Citation[];
}

/** Groups citations by document, with their pages as one short label (Impfplan · S. 15–16). */
export function groupCitations(cites: Citation[] | undefined): CiteGroup[] {
  const groups = new Map<string, { doc: string; pages: Set<number>; cites: Citation[] }>();
  for (const c of cites ?? []) {
    const key = c.doc_id;
    const g = groups.get(key) ?? {
      doc: c.doc_id,
      pages: new Set<number>(),
      cites: [],
    };
    if (c.page != null) g.pages.add(c.page);
    g.cites.push(c);
    groups.set(key, g);
  }
  return [...groups.entries()].map(([key, g]) => {
    const p = [...g.pages].sort((a, b) => a - b);
    const contiguous = p.length > 1 && p[p.length - 1]! - p[0]! === p.length - 1;
    const pages = !p.length ? '' : contiguous ? `${p[0]}–${p[p.length - 1]}` : p.join(', ');
    return { key, doc: g.doc, pages, cites: g.cites };
  });
}

/* ---------- booklet scans ---------- */

/** A booklet entry that did not become a dose: what the reader saw, for a look at the booklet. */
/**
 * An entry for a vaccine the engine does not assess (`counts_for: "other"`): listed as read, not assessed, so the
 * pharmacist sees the reader worked. Never a dose: it never goes into `patient.history` and never changes a verdict.
 */
export interface OtherEntry {
  page: number;
  product: string | null;
  heading: string | null;
  /** The calendar date when the reader is sure of it; otherwise null, and the date is shown as written. */
  date: string | null;
  dateRaw: string;
  /** The reader's row box, as sent (zeros or absent: no box). Only the evidence lens reads it. */
  crop?: BookletCrop | null;
  /** The half of the photo the reader cut and read this entry from (contract photo_half); absent when unknown. */
  half?: BookletCrop | null;
  /** The table row that holds the entry (contract row_outline): four corners as fractions of the photo. */
  outline?: [number, number][];
}

export interface UnreadEntry {
  id: string;
  page: number;
  text: string;
  /** The vaccine the reader saw, when it saw one (the date is what is missing then). */
  vaccine: string | null;
  product: string | null;
  /**
   * The product a second read of the same line gives ("a second read gives the vaccine as Prevenar 20"), when the
   * reader says so: shown beside the first reading, and offered as the product when the first named no known vaccine.
   */
  secondRead: string | null;
  /** An exact day the reader read, if any, to start the pharmacist's answer from. */
  date: string | null;
  crop: BookletCrop | null;
  /** The half of the photo the reader cut and read this entry from (contract photo_half); absent when unknown. */
  half?: BookletCrop | null;
  /** The table row that holds the entry (contract row_outline): four corners as fractions of the photo. */
  outline?: [number, number][];
}

/**
 * Where a booklet entry stands: the page it was read from, the reader's row box as sent and what it read. Kept per
 * dose (BookletState.sources) so the evidence lens can open the page an entry came from; never sent to the engine.
 */
export interface EntrySource {
  page: number;
  crop: BookletCrop | null;
  /** The half of the photo the reader cut and read this entry from (contract photo_half); absent when unknown. */
  half?: BookletCrop | null;
  /** The table row that holds the entry (contract row_outline): four corners as fractions of the photo. */
  outline?: [number, number][];
  dateRaw: string;
  product: string | null;
}

/** A scan of this case as it was sent to the reader (upright), for the evidence lens. Memory only. */
export interface BookletImage {
  page: number;
  name: string;
  file: File;
}

/** Why the reader is not sure of an entry, as kinds the screen names in the pharmacist's language. */
export type DoubtKind = 'date' | 'order' | 'crossed' | 'reads' | 'vaccine' | 'handwriting' | 'implausible' | 'photo';

/**
 * A booklet entry the reader is not sure of. It is not sent to the engine until the pharmacist keeps one of its
 * dates (or types the one in the booklet) or strikes it.
 */
export interface CheckEntry {
  id: string;
  page: number;
  vaccine: string;
  product: string | null;
  /** The readings of the date, first the reader's own (ISO, at least one). */
  dates: string[];
  dateRaw: string;
  doubts: DoubtKind[];
  /** The reader's reason as written, for anything the kinds do not cover. */
  reason: string | null;
  note: string | null;
  /** Where on the page photo the entry stands (fractions of the image), when the reader drew a box. */
  crop: BookletCrop | null;
  /** The half of the photo the reader cut and read this entry from (contract photo_half); absent when unknown. */
  half?: BookletCrop | null;
  /** The table row that holds the entry (contract row_outline): four corners as fractions of the photo. */
  outline?: [number, number][];
  /** Only this year is written: no day is offered as a reading, the pharmacist types the date or strikes the entry. */
  year?: number;
  /** For a year-only entry: the answers (cell keys) that differ between the first and the last possible day. */
  depends?: string[];
  /** A year-only entry like another one on the same page (two doses written "1981"): it needs its own date. */
  sameYear?: boolean;
}

/**
 * A row the reader found struck out or entered by mistake ("falsche Person"): never asked, never sent. The panel lists
 * it apart, and the pharmacist can still count it.
 */
export interface CrossedEntry {
  id: string;
  page: number;
  /** The vaccine it would count for, or null when the reader did not recognise one. */
  vaccine: string | null;
  product: string | null;
  /** The readings of its date (ISO); empty when the date could not be read. */
  dates: string[];
  dateRaw: string;
  /** The remark next to the row ("falsche Person"), or the word the reader saw. */
  remark: string | null;
  note: string | null;
  /** The reader's reason without the crossed-out clause: what is still unsure once the pharmacist counts it. */
  rest: string | null;
  crop?: BookletCrop | null;
  /** The half of the photo the reader cut and read this entry from (contract photo_half); absent when unknown. */
  half?: BookletCrop | null;
  /** The table row that holds the entry (contract row_outline): four corners as fractions of the photo. */
  outline?: [number, number][];
}

/**
 * An entry with only a year written and no other doubt. It waits until the case can be assessed; then the engine is
 * asked with the dose on the first and on the last possible day of that year. Where no answer differs it counts (sent
 * with the first day, shown as the year); where one does, the pharmacist is asked for the date.
 */
export interface YearEntry {
  id: string;
  page: number;
  vaccine: string;
  product: string | null;
  year: number;
  dateRaw: string;
  note: string | null;
  crop?: BookletCrop | null;
  /** wait: not checked yet; counted: in the history at `date`; asked: on the check list. */
  state: 'wait' | 'counted' | 'asked';
  /** The date sent while it counts (the first possible day of the year). */
  date: string | null;
  /** While asked: the answers that differ between the first and the last possible day. */
  depends: string[];
  /** The half of the photo the reader cut and read this entry from (contract photo_half); absent when unknown. */
  half?: BookletCrop | null;
  /** The table row that holds the entry (contract row_outline): four corners as fractions of the photo. */
  outline?: [number, number][];
}

export interface BookletState {
  pages: number;
  failed: number;
  unread: UnreadEntry[];
  /** Entries for vaccines the engine does not assess: listed as read, not assessed; never doses. */
  other: OtherEntry[];
  /** Entries the reader is not sure of, in reading order: the pharmacist answers these before they count. */
  toCheck: CheckEntry[];
  /** Rows struck out in the booklet: listed apart, never asked and never sent unless the pharmacist counts one. */
  crossed: CrossedEntry[];
  /** Entries with only a year written, checked against the engine once the case can be assessed. */
  years: YearEntry[];
  /** The facts (without the year-only doses) the year-only entries were last checked with. */
  yearsFor: string | null;
  /** The reader's note per dose (`doseKey`), shown under the dose: crossed out, copied entry, a remark. */
  notes: Record<string, string>;
  /** Doses the pharmacist kept from the check list (`doseKey`). */
  checked: string[];
  reading: boolean;
  /**
   * While reading: pages done and pages chosen, for the progress line, and the chosen photos themselves (in memory, for
   * the reading card's picture only; never sent anywhere but the local reader).
   */
  progress: { done: number; total: number; files?: readonly File[] } | null;
  /** The owner as printed on each page read: fills only what the question left open (see withBooklet). */
  persons: BookletPerson[];
  /** The scans of this case, upright as sent to the reader, by page: the evidence lens shows them. Memory only. */
  images: BookletImage[];
  /** Where each dose read from the booklet stands (`doseKey`): page and the reader's row box. */
  sources: Record<string, EntrySource>;
  /** The photo of each page as sent to the reader (object URL, this device only), for the crop of an entry. */
  pageUrls: Record<number, string>;
}

export const noBooklet = (): BookletState => ({
  pages: 0,
  failed: 0,
  unread: [],
  other: [],
  toCheck: [],
  crossed: [],
  years: [],
  yearsFor: null,
  notes: {},
  checked: [],
  reading: false,
  progress: null,
  persons: [],
  images: [],
  sources: {},
  pageUrls: {},
});

/** One value every page agrees on, or null (pages that disagree give no prefill, as in the form's reader). */
function agreed(values: (string | null | undefined)[]): string | null {
  const found = new Set(values.filter((v): v is string => !!v));
  return found.size === 1 ? [...found][0]! : null;
}

/**
 * The booklet's exact birth date fills the age when the question left it open; the typed facts win. The booklet's
 * canton is the patient's home address, not the canton where the vaccination is given, so it never fills the canton.
 */
export function withBooklet(facts: Facts, booklet: BookletState): Facts {
  const birth = agreed(booklet.persons.map((p) => (p.birth_date && isIsoDate(p.birth_date) ? p.birth_date : null)));
  if (birth && facts.age_years == null && !facts.birth_date) return { ...facts, birth_date: birth };
  return facts;
}

/** The facts still to ask for before the engine can answer: the canton, and the age (or a birth date). */
export const stillMissing = (missing: ('canton' | 'age')[], f: Facts): ('canton' | 'age')[] =>
  missing.filter((m) => (m === 'canton' ? !f.canton : f.age_years == null && !f.birth_date));

/** The key a dose is known by across reads and edits: vaccine and day (the history index shifts on a strike). */
export const doseKey = (d: { vaccine: string; date: string }) => `${d.vaccine.toLowerCase()}|${d.date}`;

const DOUBTS: [DoubtKind, RegExp][] = [
  ['crossed', /crossed out|entered by mistake/],
  ['reads', /second read/],
  ['order', /month first|slashes|US order|another country/],
  ['vaccine', /vaccine is not recognised|names more than one vaccine|names nothing|product/],
  ['handwriting', /handwriting/],
  ['implausible', /after today|before the birth date|is the birth date|expiry/],
  ['photo', /without splitting|photo failed/],
  ['date', /date/],
];

/** The kinds of doubt in the reader's reason (the engine writes it in English, one clause per doubt). */
export function doubtsOf(reason: string | null | undefined): DoubtKind[] {
  const out: DoubtKind[] = [];
  for (const clause of (reason ?? '').split(';')) {
    const hit = DOUBTS.find(([, re]) => re.test(clause));
    if (hit && !out.includes(hit[0])) out.push(hit[0]);
  }
  return out;
}

/** The reader's reasons the counter routes on, word for word (backend/navigator/booklet.py, YEAR_ONLY and CROSSED). */
export const YEAR_ONLY = 'only the year is written';
export const CROSSED = 'the row may be crossed out or entered by mistake';

/** The reader's reason, one clause per doubt. */
const clauses = (reason: string | null | undefined): string[] =>
  (reason ?? '')
    .split(';')
    .map((c) => c.trim())
    .filter(Boolean);

/** The year of an entry whose only doubt is that only the year is written, or null. */
export function onlyYear(e: Pick<BookletEntry, 'unclear_reason' | 'date' | 'alternatives'>): number | null {
  const c = clauses(e.unclear_reason);
  if (c.length !== 1 || c[0] !== YEAR_ONLY || (e.alternatives ?? []).length) return null;
  const m = /^(\d{4})-01-01$/.exec(e.date ?? '');
  return m ? Number(m[1]) : null;
}

/** The remark that makes a row crossed out: the reader's note, else the word it quoted ("'falsch' is written"). */
function remarkOf(reason: string | null, note: string | null): string | null {
  if (note) return note;
  const c = clauses(reason).find((x) => x.startsWith(CROSSED));
  return c ? (/'([^']+)'/.exec(c)?.[1] ?? null) : null;
}

/**
 * Booklet entries for the case. An entry the reader is sure of (not unclear, a vaccine, an exact day) counts at once
 * as a documented dose. A row struck out in the booklet is listed apart and never sent. An entry with only a year
 * written (and no other doubt) waits to be checked against the engine. Another unclear one with a vaccine and at least
 * one exact reading of its date waits on the check list and is not sent. Anything else is listed for a look at the
 * booklet, never guessed. The reader's counts_for decides the vaccine over the table heading; a vaccine the engine
 * does not assess ("other") is not sent.
 */
export function bookletDoses(
  entries: BookletEntry[],
  page: number,
): {
  doses: Dose[];
  toCheck: CheckEntry[];
  unread: UnreadEntry[];
  other: OtherEntry[];
  crossed: CrossedEntry[];
  years: YearEntry[];
  notes: Record<string, string>;
} {
  const doses: Dose[] = [];
  const toCheck: CheckEntry[] = [];
  const unread: UnreadEntry[] = [];
  const other: OtherEntry[] = [];
  const crossed: CrossedEntry[] = [];
  const years: YearEntry[] = [];
  const notes: Record<string, string> = {};
  for (const e of entries) {
    // v0.5 readers say what the entry counts for (null: nothing the engine assesses); older ones give the heading only
    const vaccine = e.counts_for !== undefined ? e.counts_for : e.vaccine;
    if (vaccine === 'other') {
      // read, not assessed: shown to the pharmacist, never a dose
      other.push({
        page,
        product: e.product ?? null,
        heading: e.section_heading ?? null,
        date: !e.unclear && e.date && isIsoDate(e.date) ? e.date : null,
        dateRaw: e.date_raw,
        ...(e.crop ? { crop: e.crop } : {}),
        ...(e.photo_half ? { half: e.photo_half } : {}),
        ...(e.row_outline ? { outline: e.row_outline } : {}),
      });
      continue;
    }
    const note = e.note?.trim() || null;
    const dates = [...new Set([e.date, ...(e.alternatives ?? [])].filter((d): d is string => !!d && isIsoDate(d)))];
    const id = `p${page}-${e.id}`;
    // a box the reader drew (zeros: none); the crossed and year-only lists carry it only when there is one
    const box = cropOf(e.crop);
    const crop = box ? { crop: box } : {};
    // the half of the photo the reader cut and read the entry from, when it made the cut
    const half = { ...(e.photo_half ? { half: e.photo_half } : {}), ...(e.row_outline ? { outline: e.row_outline } : {}) };
    if (e.unclear && doubtsOf(e.unclear_reason).includes('crossed')) {
      // struck out in the booklet: listed apart, never a dose and never a question
      const rest = clauses(e.unclear_reason).filter((c) => !c.startsWith(CROSSED));
      crossed.push({
        id,
        page,
        vaccine: vaccine ?? null,
        product: e.product ?? null,
        dates,
        dateRaw: e.date_raw,
        remark: remarkOf(e.unclear_reason, note),
        note,
        rest: rest.length ? rest.join('; ') : null,
        ...crop,
        ...half,
      });
      continue;
    }
    const year = vaccine && e.unclear ? onlyYear(e) : null;
    if (vaccine && year != null) {
      years.push({
        id,
        page,
        vaccine,
        product: e.product ?? null,
        year,
        dateRaw: e.date_raw,
        note,
        ...crop,
        ...half,
        state: 'wait',
        date: null,
        depends: [],
      });
      continue;
    }
    if (vaccine && !e.unclear && e.date && isIsoDate(e.date)) {
      const dose: Dose = { vaccine, date: e.date, product: e.product ?? null, source: 'booklet', confirmed: true };
      doses.push(dose);
      if (note) notes[doseKey(dose)] = note;
    } else if (vaccine && dates.length) {
      toCheck.push({
        id,
        page,
        vaccine,
        product: e.product ?? null,
        dates,
        dateRaw: e.date_raw,
        doubts: doubtsOf(e.unclear_reason),
        reason: e.unclear_reason,
        note,
        crop: box,
        ...half,
      });
    } else {
      const text = [e.product, e.date_raw, note].filter((x) => x && x.trim()).join(' · ');
      if (text)
        unread.push({
          id,
          page,
          text,
          vaccine: vaccine ?? null,
          product: e.product ?? null,
          secondRead: secondReadOf(e.unclear_reason, e.product),
          date: dates[0] ?? null,
          crop: box,
          ...half,
        });
    }
  }
  return { doses, toCheck, unread, other, crossed, years, notes };
}

/**
 * Where each dose bookletDoses counts stands in the booklet (`doseKey`): the page and the reader's row box as sent,
 * so the evidence lens can open it. Never sent to the engine.
 */
export function bookletSources(entries: BookletEntry[], page: number): Record<string, EntrySource> {
  const out: Record<string, EntrySource> = {};
  for (const d of bookletDoses(entries, page).doses) {
    const e = entries.find((x) => x.date === d.date && (x.counts_for !== undefined ? x.counts_for : x.vaccine) === d.vaccine);
    if (e) {
      out[doseKey(d)] = {
        page,
        crop: e.crop ?? null,
        ...(e.photo_half ? { half: e.photo_half } : {}),
        ...(e.row_outline ? { outline: e.row_outline } : {}),
        dateRaw: e.date_raw,
        product: e.product ?? null,
      };
    }
  }
  return out;
}

/** A usable box (inside the image, not empty), or null: the reader sends {0,0,0,0} when it drew none. */
export function cropOf(c: BookletCrop | null | undefined): BookletCrop | null {
  if (!c) return null;
  const ok = [c.x, c.y, c.w, c.h].every((n) => Number.isFinite(n) && n >= 0 && n <= 1);
  return ok && c.w > 0 && c.h > 0 ? c : null;
}

/**
 * The product a second read of the line gives, from the reader's reason ("a second read gives the vaccine as
 * Prevenar 20"; the reader writes it in English, one clause per doubt). Null when it gives none, gives '?', or gives
 * what the first read already says.
 */
export function secondReadOf(reason: string | null | undefined, product: string | null | undefined): string | null {
  for (const clause of (reason ?? '').split(';')) {
    const m = /a second read gives the vaccine as (.+)$/.exec(clause.trim());
    const name = m?.[1]?.trim();
    if (name && name !== '?' && name.toLowerCase() !== (product ?? '').trim().toLowerCase()) return name;
  }
  return null;
}

/** Characters two strings share in order: difflib's recursive longest common block (SequenceMatcher). */
function sharedChars(a: string, b: string): number {
  let best = 0;
  let bi = 0;
  let bj = 0;
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++) {
      let k = 0;
      while (i + k < a.length && j + k < b.length && a[i + k] === b[j + k]) k++;
      if (k > best) [best, bi, bj] = [k, i, j];
    }
  if (!best) return 0;
  return best + sharedChars(a.slice(0, bi), b.slice(0, bj)) + sharedChars(a.slice(bi + best), b.slice(bj + best));
}

/**
 * How alike two spellings are, as the reader measures a near spelling: difflib's ratio after lowercasing and undoing
 * the handwriting confusion 'rn' read as 'm' (booklet.py _fold). 1 is the same text.
 */
export function spellingRatio(a: string, b: string): number {
  const fold = (s: string) => s.trim().toLowerCase().replace(/rn/g, 'm');
  const x = fold(a);
  const y = fold(b);
  return x.length + y.length ? (2 * sharedChars(x, y)) / (x.length + y.length) : 0;
}

/**
 * A second read is the same handwritten word read again, not a neighbouring line, when the two spellings share at least
 * half their letters. Measured on the stored reads of the organisers' booklets B8 and B10 (4 distinct pairs): the
 * same word read twice gives 0.76 to 0.90 ('Pevamar 20' and 'Prevenar 20' 0.76, 'RSME-Immun' and 'FSME-Immun' 0.90),
 * a second read that slipped to another line 0.12 ('Shingix*' and 'Encepur N').
 */
const SAME_WORD = 0.5;

/**
 * The product the assign form starts from: the second read when the first named no known vaccine and the second read
 * is the same word read again (then it names the product the photo shows), else the first read as written.
 */
export function startProduct(u: Pick<UnreadEntry, 'vaccine' | 'product' | 'secondRead'>): {
  product: string | null;
  fromSecondRead: boolean;
} {
  const same = !!u.secondRead && !!u.product && spellingRatio(u.product, u.secondRead) >= SAME_WORD;
  return !u.vaccine && same ? { product: u.secondRead, fromSecondRead: true } : { product: u.product, fromSecondRead: false };
}

/**
 * Citations listed once per place to look up (document, section, page): the engine may back one pointer with two
 * quotes from the same page, and the pharmacist would read the same link twice.
 */
export function uniqueCites<C extends { doc_id: string; section?: string | null; page?: number | null }>(cites: C[]): C[] {
  const seen = new Set<string>();
  return cites.filter((c) => {
    const k = `${c.doc_id}|${c.section ?? ''}|${c.page ?? ''}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** The key an unread entry is known by across reads of the same page: what the reader saw, not where. */
export const unreadKey = (u: UnreadEntry) => `${u.vaccine ?? ''}|${u.text.toLowerCase()}`;

/**
 * The reader's note in the pharmacist's language. The reader writes one note itself ("written in the tbe table");
 * any other note is the booklet's own text and is shown as written.
 */
export function noteParts(note: string): { table: string } | null {
  const m = /^written in the ([a-z0-9_]+) table$/.exec(note.trim());
  return m ? { table: m[1]! } : null;
}

/** Adds doses the list does not hold yet (same vaccine and day); a dose already confirmed stays confirmed. */
export function mergeDoses(have: Dose[], add: Dose[]): Dose[] {
  const key = doseKey;
  const seen = new Set(have.map(key));
  const out = [...have];
  for (const d of add) {
    if (seen.has(key(d))) continue;
    seen.add(key(d));
    out.push(d);
  }
  return out;
}

/* ---------- entries with only a year written ---------- */

/** The earliest birth date an age in whole years allows on the reference date (born the day after, A + 1 years ago). */
function earliestBirth(age: number, refDate: string): string {
  const [y, m, d] = refDate.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y - age - 1, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * The first and the last day a dose written with only its year can have been given: inside that year, not before the
 * birth date (with only an age, the earliest birth date that age allows) and not after the reference date. Null when
 * no day is left.
 */
export function yearSpan(
  year: number,
  facts: Pick<Facts, 'birth_date' | 'age_years'>,
  refDate: string,
): { early: string; late: string } | null {
  const born =
    facts.birth_date && isIsoDate(facts.birth_date)
      ? facts.birth_date
      : facts.age_years != null
        ? earliestBirth(facts.age_years, refDate)
        : null;
  const y = String(year).padStart(4, '0');
  const early = born && born > `${y}-01-01` ? born : `${y}-01-01`;
  const late = `${y}-12-31` < refDate ? `${y}-12-31` : refDate;
  return early <= late ? { early, late } : null;
}

/** What the pharmacist reads per vaccine: the verdict cells, and the status and due date beside them. */
function answersOf(d: Decision): Map<string, string> {
  const m = signature(d);
  for (const v of d.vaccines) {
    m.set(`${v.vaccine}.status`, v.status);
    m.set(`${v.vaccine}.next_due`, v.next_due ?? '');
  }
  return m;
}

/**
 * The answers (verdict cell keys, as the option previews count them) that differ between two decisions. A cell in only
 * one of them differs too, and a status or due date that differs counts as the vaccine's "recommended" answer.
 */
export function dayDepends(a: Decision, b: Decision): string[] {
  const sa = answersOf(a);
  const sb = answersOf(b);
  const out = new Set<string>();
  for (const k of new Set([...sa.keys(), ...sb.keys()])) {
    if (sa.get(k) === sb.get(k)) continue;
    const m = /^(.*)\.(status|next_due)$/.exec(k);
    out.add(m ? cellKey(m[1]!, 'recommended') : k);
  }
  const order = [...signature(a).keys(), ...signature(b).keys()];
  return [...out].sort((x, y) => order.indexOf(x) - order.indexOf(y));
}

/** The keys (`doseKey`) of the year-only doses the case counts now. */
export function yearDoseKeys(years: YearEntry[]): Set<string> {
  return new Set(
    years.filter((y) => y.state === 'counted' && y.date).map((y) => doseKey({ vaccine: y.vaccine, date: y.date! })),
  );
}

/** The facts the year-only entries are checked against: everything but the year-only doses themselves. */
export function yearsFingerprint(facts: Facts, vaccines: readonly string[], years: YearEntry[]): string {
  const held = yearDoseKeys(years);
  const body = patientBody({ ...facts, history: facts.history.filter((h) => !held.has(doseKey(h))) });
  return JSON.stringify([Object.entries(body).sort(([a], [b]) => (a < b ? -1 : 1)), [...vaccines]]);
}

/** True when a decision should check the year-only entries: one was never checked, or the other facts changed. */
export const yearsDue = (b: Pick<BookletState, 'years' | 'yearsFor'>, fingerprint: string): boolean =>
  b.years.length > 0 && (b.years.some((y) => y.state === 'wait') || b.yearsFor !== fingerprint);

/**
 * Checks the year-only entries one by one: the engine decides with the dose on the first and on the last possible day
 * of its year, with the entries checked before it that count (at their first day) and without the ones still to check.
 * No answer differs: the entry counts, sent with the first day. One differs: it is asked, naming those answers. Returns
 * the history (a counted dose keeps its place; new ones go last) and the entries. A failed call rejects: nothing counts
 * on an error.
 */
export async function checkYears(
  facts: Facts,
  years: YearEntry[],
  refDate: string,
  decide: (f: Facts) => Promise<Decision>,
): Promise<{ history: Dose[]; years: YearEntry[] }> {
  const before = new Map(
    years
      .filter((y) => y.state === 'counted' && y.date)
      .map((y) => [doseKey({ vaccine: y.vaccine, date: y.date! }), y.id]),
  );
  const base = facts.history.filter((h) => !before.has(doseKey(h)));
  const dose = (y: YearEntry, date: string): Dose => ({
    vaccine: y.vaccine,
    date,
    product: y.product,
    source: 'booklet',
    confirmed: true,
  });
  const counted = new Map<string, Dose>();
  const out: YearEntry[] = [];
  for (const y of years) {
    const span = yearSpan(y.year, facts, refDate);
    if (!span) {
      out.push({ ...y, state: 'asked', date: null, depends: [] });
      continue;
    }
    const at = (date: string) => decide({ ...facts, history: [...base, ...counted.values(), dose(y, date)] });
    const [a, b] = await Promise.all([at(span.early), at(span.late)]);
    const depends = dayDepends(a, b);
    if (depends.length) {
      out.push({ ...y, state: 'asked', date: null, depends });
    } else {
      counted.set(y.id, dose(y, span.early));
      out.push({ ...y, state: 'counted', date: span.early, depends: [] });
    }
  }
  const history: Dose[] = [];
  for (const h of facts.history) {
    const id = before.get(doseKey(h));
    if (id === undefined) history.push(h);
    else if (counted.has(id) && !history.includes(counted.get(id)!)) history.push(counted.get(id)!);
  }
  for (const d of counted.values()) if (!history.includes(d)) history.push(d);
  return { history, years: out };
}

/** A year-only entry as a question on the check list. */
export const yearCheck = (y: YearEntry): CheckEntry => ({
  id: y.id,
  page: y.page,
  vaccine: y.vaccine,
  product: y.product,
  dates: [`${String(y.year).padStart(4, '0')}-01-01`],
  dateRaw: y.dateRaw,
  doubts: [],
  reason: YEAR_ONLY,
  note: y.note,
  crop: y.crop ?? null,
  ...(y.half ? { half: y.half } : {}),
  ...(y.outline ? { outline: y.outline } : {}),
  year: y.year,
  depends: y.depends,
});

/**
 * The check list after a year-only check: an asked entry is added (last) or keeps its place with its new answers, one
 * that now counts leaves. Every other entry stays as it was.
 */
export function withYearChecks(toCheck: CheckEntry[], years: YearEntry[]): CheckEntry[] {
  const byId = new Map(years.map((y) => [y.id, y]));
  const out = toCheck.flatMap((c) => {
    const y = byId.get(c.id);
    if (!y || c.year == null) return [c];
    return y.state === 'asked' ? [{ ...c, depends: y.depends }] : [];
  });
  for (const y of years) if (y.state === 'asked' && !out.some((c) => c.id === y.id)) out.push(yearCheck(y));
  return out;
}

/**
 * Crossed-out rows and year-only entries of newly read pages, added to the case's own. A page read again (a row like
 * one from another page) adds nothing. A second year-only entry like one on the same page (two doses written "1981")
 * is not counted from the year alone: it goes to the check list, where the pharmacist types its date or strikes it.
 */
export function addBookletRows(
  have: Pick<BookletState, 'crossed' | 'years'>,
  crossed: CrossedEntry[],
  years: YearEntry[],
): { crossed: CrossedEntry[]; years: YearEntry[]; toCheck: CheckEntry[] } {
  const outC = [...have.crossed];
  for (const c of crossed)
    if (
      !outC.some(
        (o) => o.page !== c.page && o.vaccine === c.vaccine && o.dateRaw === c.dateRaw && o.product === c.product,
      )
    )
      outC.push(c);
  const outY = [...have.years];
  const toCheck: CheckEntry[] = [];
  for (const y of years) {
    const like = (o: YearEntry) => o.vaccine === y.vaccine && o.year === y.year && o.product === y.product;
    if (outY.some((o) => o.page !== y.page && like(o))) continue;
    if (outY.some((o) => o.page === y.page && like(o))) toCheck.push({ ...yearCheck(y), sameYear: true });
    else outY.push(y);
  }
  return { crossed: outC, years: outY, toCheck };
}

/** Fields of a decision that are codes or machine dates, never text for a person: left exactly as sent. */
const CODE_FIELDS = new Set([
  'value',
  'rule_id',
  'next_due',
  'today',
  'decision_id',
  'field',
  'vaccine',
  'doc_id',
  'url',
]);

/**
 * The decision as shown: where the engine's texts quote the day a year-only dose is sent with ("Letzte Dosis
 * 01.01.1981", "Last dose 1981-01-01"), they name the year instead ("1981 (nur Jahr)"), so no screen and no patient
 * sheet gives that day as the date of the dose. A date the engine computes from it ("fällig seit 01.01.2001") is left
 * as it is: no answer depends on the day, and it starts from the first one. Values, codes, due dates and the quoted
 * sources are left as they are.
 */
export function showYearOnly(d: Decision, years: YearEntry[], label: (year: number) => string): Decision {
  const swap = new Map<string, string>();
  for (const y of years) {
    if (y.state !== 'counted' || !y.date) continue;
    const [yy, mm, dd] = y.date.split('-');
    swap.set(y.date, label(y.year));
    swap.set(`${dd}.${mm}.${yy}`, label(y.year));
  }
  if (!swap.size) return d;
  const rx = new RegExp(
    `(?<![\\d.-])(?:${[...swap.keys()].map((k) => k.replace(/[.-]/g, '\\$&')).join('|')})(?![\\d-])`,
    'g',
  );
  const walk = (x: unknown, key?: string): unknown => {
    if (key === 'citations') return x; // the sources, quoted word for word
    if (typeof x === 'string') return key && CODE_FIELDS.has(key) ? x : x.replace(rx, (m) => swap.get(m) ?? m);
    if (Array.isArray(x)) return x.map((v) => walk(v));
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, walk(v, k)]));
    return x;
  };
  return walk(d) as Decision;
}
