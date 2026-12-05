import type { BookletEntry, BookletPerson, Citation, Decision, Dose, Verdict, VaccineDecision, VaccineId } from '../../types/api';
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
export interface AskRead {
  language: 'de' | 'fr' | 'en';
  vaccines: VaccineId[];
  out_of_scope: string[];
  patient: Partial<Facts>;
  evidence: Evidence;
  open: string[];
  year_only?: [number, number][];
  recognised: boolean;
}

export interface AskResponse {
  language: 'de' | 'fr' | 'en';
  read: AskRead;
  recognised: boolean;
  missing: ('canton' | 'age')[];
  decision: Decision | null;
  answer?: string;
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

/** Applies an answer to a question field. history[i].confirmed: yes confirms entry i, no removes it. */
export function applyAnswer(facts: Facts, field: string, value: unknown): Facts {
  if (field === 'conditions' && !Array.isArray(value)) {
    const known = facts.conditions ?? [];
    const next = value === 'none' || value == null ? known : [...new Set([...known, String(value)])];
    return { ...facts, conditions: next };
  }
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
export const factOfField = (field: string): string => (DOSE_Q.test(field) ? 'history' : field);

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
export interface UnreadEntry {
  page: number;
  text: string;
}

export interface BookletState {
  pages: number;
  failed: number;
  unread: UnreadEntry[];
  reading: boolean;
  /** The owner as printed on each page read: fills only what the question left open (see withBooklet). */
  persons: BookletPerson[];
}

export const noBooklet = (): BookletState => ({ pages: 0, failed: 0, unread: [], reading: false, persons: [] });

/** One value every page agrees on, or null (pages that disagree give no prefill, as in the form's reader). */
function agreed(values: (string | null | undefined)[]): string | null {
  const found = new Set(values.filter((v): v is string => !!v));
  return found.size === 1 ? [...found][0]! : null;
}

/** The booklet's exact birth date and canton fill the facts the question left open; the typed facts win. */
export function withBooklet(facts: Facts, booklet: BookletState): Facts {
  const birth = agreed(booklet.persons.map((p) => (p.birth_date && isIsoDate(p.birth_date) ? p.birth_date : null)));
  const canton = agreed(booklet.persons.map((p) => p.canton));
  let out = facts;
  if (birth && out.age_years == null && !out.birth_date) out = { ...out, birth_date: birth };
  if (canton && !out.canton) out = { ...out, canton };
  return out;
}

/** The facts still to ask for before the engine can answer: the canton, and the age (or a birth date). */
export const stillMissing = (missing: ('canton' | 'age')[], f: Facts): ('canton' | 'age')[] =>
  missing.filter((m) => (m === 'canton' ? !f.canton : f.age_years == null && !f.birth_date));

/**
 * Booklet entries as doses for the engine. Every dose starts unconfirmed: the engine evaluates with and without it
 * and asks the pharmacist about the one that changes an answer. An entry needs a vaccine (the reader's counts_for
 * decides over the table heading) and an exact day; anything else is listed, never guessed. A dose with a vaccine the
 * engine does not assess ("other") is not sent.
 */
export function bookletDoses(entries: BookletEntry[], page: number): { doses: Dose[]; unread: UnreadEntry[] } {
  const doses: Dose[] = [];
  const unread: UnreadEntry[] = [];
  for (const e of entries) {
    // v0.5 readers say what the entry counts for (null: nothing the engine assesses); older ones give the heading only
    const vaccine = e.counts_for !== undefined ? e.counts_for : e.vaccine;
    if (vaccine === 'other') continue;
    // an unclear date with other readings is listed with them, never sent as one of the guesses
    const sure = !(e.unclear && e.alternatives?.length);
    if (vaccine && sure && e.date && isIsoDate(e.date)) {
      doses.push({ vaccine, date: e.date, product: e.product ?? null, source: 'booklet', confirmed: false });
    } else {
      const text = [e.product, e.date_raw, sure ? '' : `(${[e.date, ...e.alternatives].filter(Boolean).join(' / ')})`]
        .filter((x) => x && x.trim())
        .join(' · ');
      if (text) unread.push({ page, text });
    }
  }
  return { doses, unread };
}

/** Adds doses the list does not hold yet (same vaccine and day); a dose already confirmed stays confirmed. */
export function mergeDoses(have: Dose[], add: Dose[]): Dose[] {
  const key = (d: Dose) => `${d.vaccine.toLowerCase()}|${d.date}`;
  const seen = new Set(have.map(key));
  const out = [...have];
  for (const d of add) {
    if (seen.has(key(d))) continue;
    seen.add(key(d));
    out.push(d);
  }
  return out;
}
