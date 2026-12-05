import type { Lang } from './format';
import i18n from '../../i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient, ApiError, ServiceUnavailableError } from '../../lib/api/client';
import { readBooklet } from '../../lib/api/booklet';
import { uprightScan } from './scan';
import { REFERENCE_DATE } from '../../lib/config';
import type { Decision, Dose, VaccineId } from '../../types/api';
import {
  applyAnswer,
  blankFacts,
  diffCells,
  factOfField,
  normalizeQuestion,
  patientBody,
  ready,
  signature,
  type AskResponse,
  type Facts,
  type Evidence,
  bookletDoses,
  bookletSources,
  mergeDoses,
  type BookletState,
  doseKey,
  noBooklet,
  outOfScopeItems,
  stillMissing,
  unreadKey,
  withBooklet,
  type OutOfScope,
  checkYears,
  withYearChecks,
  yearsDue,
  yearsFingerprint,
  doubtsOf,
  onlyYear,
  showYearOnly,
  addBookletRows,
} from './model';
import { COUNTER_NS } from './strings';

/** What the last change did: the fact, its raw value before and after, and how many answers moved. */
export interface Receipt {
  field: string;
  from: unknown;
  to: unknown;
  changed: number;
  added: number;
}

export interface Preview {
  /** Answers this option would change, and their value after it. */
  keys: Set<string>;
  next: Map<string, string>;
}

export interface CounterError {
  kind: 'down' | 'input';
  message: string;
  field: string | null;
}

export interface CounterState {
  askText: string;
  evidence: Evidence;
  /** Vaccines the question names that this tool does not assess, with where to check (I3). */
  outOfScope: OutOfScope[];
  /** The engine's own answer to the question (/api/ask "answer"): shown when it gives no decision. */
  answer: string | null;
  /** The engine's lines beside its verdicts (/api/ask "notes"): after-care, travel, a vaccine out of scope. */
  notes: string[];
  /** The question names a place outside Switzerland and no canton: the answer stays while the canton is asked. */
  outside: boolean;
  recognised: boolean;
  facts: Facts;
  vaccines: VaccineId[];
  missing: ('canton' | 'age')[];
  decision: Decision | null;
  changed: Set<string>;
  receipt: Receipt | null;
  /** One entry per option of the open question, in option order; null while loading. */
  previews: (Preview | null)[] | null;
  busy: boolean;
  error: CounterError | null;
  /** The language the question was asked in: the patient's language for the sheet to hand over. */
  patientLang: Lang | null;
  /** Booklet scans read for this case: pages, entries that could not become a dose, reading state. */
  booklet: BookletState;
  /** The phone call this case was opened from (the voice agent's callback queue), or null for a typed case. */
  call: CallOrigin | null;
}

/** Where a case opened from the callback queue came from: shown on the counter, never sent to the engine. */
export interface CallOrigin {
  id: string;
  receivedAt: string;
  language: Lang;
  complete: boolean;
  /** The question the call ended on, in the caller's words, when it ended before every answer. */
  openQuestion: string | null;
}

const initial = (): CounterState => ({
  askText: '',
  evidence: {},
  outOfScope: [],
  answer: null,
  notes: [],
  outside: false,
  recognised: true,
  facts: blankFacts(),
  vaccines: [],
  missing: [],
  decision: null,
  changed: new Set(),
  receipt: null,
  previews: null,
  patientLang: null,
  busy: false,
  error: null,
  booklet: noBooklet(),
  call: null,
});

function toError(e: unknown): CounterError {
  if (e instanceof ApiError) return { kind: 'input', message: e.message, field: e.field };
  if (e instanceof ServiceUnavailableError) return { kind: 'down', message: e.message, field: null };
  return { kind: 'down', message: String(e), field: null };
}

/** The engine's note lines, without empty ones (an older engine sends none). */
const noteLines = (n: unknown): string[] =>
  Array.isArray(n) ? n.filter((l): l is string => typeof l === 'string' && l.trim() !== '').map((l) => l.trim()) : [];

/**
 * The counter screen's state. Every verdict, question and citation comes from the engine; this hook only keeps the
 * facts, asks again when one changes and works out which answers moved.
 */
export function useCounter(lang: Lang) {
  const [s, setS] = useState<CounterState>(initial);
  const ref = useRef(s);
  ref.current = s;
  const seq = useRef(0);
  /** A change whose refresh has not landed yet: a newer refresh carries it instead of dropping it. */
  const pending = useRef<Omit<Receipt, 'changed' | 'added'> | null>(null);
  const langRef = useRef(lang);
  langRef.current = lang;
  /** Aborted by a new case: a booklet read still running for the old case stops and drops its result. */
  const reads = useRef(new AbortController());
  /** The question being read (its seq), or 0: a booklet read that ends meanwhile hands its doses to that question. */
  const asking = useRef(0);
  /** The question named only vaccines out of scope: no decision for "all eight" is asked until a vaccine is chosen. */
  const onlyOutOfScope = useRef(false);

  const decide = useCallback(async (facts: Facts, vaccines: VaccineId[], language: Lang): Promise<Decision> => {
    const d = await apiClient.post<Decision>('/decide', {
      language,
      ...(vaccines.length ? { vaccines } : {}),
      patient: patientBody(facts),
    });
    return normalizeQuestion(d, i18n.t('noneOfThese', { ns: COUNTER_NS }));
  }, []);

  /** For each answer of the open question: which answers it would change. Runs after the table is shown. */
  const loadPreviews = useCallback(
    async (my: number, d: Decision, facts: Facts, vaccines: VaccineId[]) => {
      const q = d.question;
      if (!q?.options?.length) return;
      setS((x) => ({ ...x, previews: q.options!.map(() => null) }));
      const results = await Promise.all(
        q.options.map(async (o) => {
          try {
            const next = await decide(applyAnswer(facts, q.field, o.value), vaccines, langRef.current);
            return { keys: diffCells(d, next), next: signature(next) };
          } catch {
            return null;
          }
        }),
      );
      if (my !== seq.current) return;
      setS((x) => ({ ...x, previews: results }));
    },
    [decide],
  );

  /** Asks the engine again with the current facts. `change` names the fact that moved, for the receipt. */
  const refresh = useCallback(
    async (
      facts: Facts,
      vaccines: VaccineId[],
      change: Omit<Receipt, 'changed' | 'added'> | null,
      langOnly = false,
    ) => {
      const my = ++seq.current;
      if (!change && pending.current) {
        change = pending.current;
        langOnly = false; // a language switch during an answer still reports that answer's changes
      }
      pending.current = change;
      if (!ready(facts) || (onlyOutOfScope.current && !vaccines.length)) {
        pending.current = null;
        setS((x) => ({
          ...x,
          facts,
          vaccines,
          decision: null,
          previews: null,
          error: null,
        }));
        return;
      }
      setS((x) => ({ ...x, facts, vaccines, busy: true, error: null }));
      try {
        const prev = ref.current.decision;
        // entries with only a year written: checked now that the case can be assessed, and again whenever the other
        // facts change (never on a language switch). The decision shown is the one with the doses that count.
        const years = ref.current.booklet.years;
        const fingerprint = yearsFingerprint(facts, vaccines, years);
        let checked: Awaited<ReturnType<typeof checkYears>> | null = null;
        if (yearsDue(ref.current.booklet, fingerprint)) {
          checked = await checkYears(facts, years, REFERENCE_DATE, (f) => decide(f, vaccines, langRef.current));
          if (my !== seq.current) return;
          facts = { ...facts, history: checked.history };
          // a page just read: its receipt counts the year-only doses that count now with the sure ones
          const counted = (ys: typeof years) => new Set(ys.filter((y) => y.state === 'counted').map((y) => y.id));
          const before = counted(years);
          const added = [...counted(checked.years)].filter((id) => !before.has(id)).length;
          if (change?.field === '_booklet' && added) change = { ...change, to: Number(change.to) + added };
        }
        // a year-only dose is named by its year in the engine's texts, never by the day it is sent with
        const d = showYearOnly(await decide(facts, vaccines, langRef.current), checked?.years ?? years, (year) =>
          i18n.t('yearOnlyDate', { ns: COUNTER_NS, year }),
        );
        if (my !== seq.current) return;
        pending.current = null;
        setS((x) => {
          const booklet =
            checked && x.booklet.years === years
              ? {
                  ...x.booklet,
                  years: checked.years,
                  yearsFor: fingerprint,
                  toCheck: withYearChecks(x.booklet.toCheck, checked.years),
                }
              : x.booklet;
          let changed = x.changed;
          let receipt = x.receipt;
          if (change && !langOnly) {
            changed = prev ? diffCells(prev, d) : new Set();
            const before = signature(prev);
            const added = [...signature(d).keys()].filter((k) => !before.has(k)).length;
            receipt = { ...change, changed: changed.size, added };
          } else if (!langOnly) {
            changed = new Set();
          }
          return {
            ...x,
            facts,
            booklet,
            decision: d,
            changed,
            receipt,
            previews: null,
            busy: false,
          };
        });
        void loadPreviews(my, d, facts, vaccines);
      } catch (e) {
        if (my !== seq.current) return;
        pending.current = null;
        setS((x) => ({ ...x, busy: false, error: toError(e) }));
      }
    },
    [decide, loadPreviews],
  );

  /** Reads a typed counter question and starts a new case from it. */
  const ask = useCallback(
    async (text: string) => {
      const question = text.trim();
      if (!question) return;
      const my = ++seq.current;
      asking.current = my;
      pending.current = null;
      setS((x) => ({ ...x, busy: true, error: null }));
      try {
        const o = await apiClient.post<AskResponse>('/ask', {
          question,
          language: langRef.current,
        });
        if (my !== seq.current) return;
        const typed: Facts = {
          ...blankFacts(),
          ...(o.read.patient as Partial<Facts>),
          history: (o.read.patient?.history ?? []).map((h) => ({ ...h })),
        };
        // doses and the owner read from booklet scans stay with the case when the question is typed or edited
        const booklet = ref.current.booklet;
        const scanned = ref.current.facts.history.filter((h) => h.source === 'booklet');
        const filled = withBooklet(typed, booklet);
        const facts: Facts = { ...filled, history: mergeDoses(typed.history, scanned) };
        const vaccines = o.read.vaccines?.length ? [...o.read.vaccines] : [];
        const outOfScope = outOfScopeItems(o.read.out_of_scope);
        onlyOutOfScope.current = !vaccines.length && outOfScope.length > 0;
        // Liechtenstein without a Swiss canton: the engine answers in words; the canton is still asked beside it
        const outside = !o.decision && !!o.read.outside_switzerland && !facts.canton;
        const missing = stillMissing(outside ? ['canton'] : (o.missing ?? []), facts);
        // the engine read the question without the scans: its decision is replaced by one with them
        const fromScans = filled !== typed || facts.history.length > typed.history.length || booklet.years.length > 0;
        const d = fromScans
          ? null
          : o.decision && normalizeQuestion(o.decision, i18n.t('noneOfThese', { ns: COUNTER_NS }));
        setS({
          ...initial(),
          booklet,
          askText: question,
          patientLang: o.read.language ?? o.language,
          evidence: o.read.evidence ?? {},
          outOfScope,
          answer: typeof o.answer === 'string' && o.answer.trim() ? o.answer.trim() : null,
          notes: noteLines(o.notes),
          outside,
          recognised: o.recognised,
          facts,
          vaccines,
          missing,
          decision: d,
          receipt: d
            ? {
                field: '_ask',
                from: null,
                to: null,
                changed: 0,
                added: signature(d).size,
              }
            : null,
        });
        if (d) void loadPreviews(my, d, facts, vaccines);
        else if (fromScans) void refresh(facts, vaccines, null);
        // `language` echoes the request; `read.language` is the language the question was written in
        return o.read.language ?? o.language;
      } catch (e) {
        if (my !== seq.current) return;
        setS((x) => ({ ...x, busy: false, error: toError(e) }));
      } finally {
        if (asking.current === my) asking.current = 0;
      }
      return undefined;
    },
    [loadPreviews, refresh],
  );

  /** Sets one fact (or the vaccine list) and asks again. Returns false when nothing changed. */
  const setFact = useCallback(
    (field: string, value: unknown) => {
      const x = ref.current;
      const before = field === 'vaccines' ? x.vaccines : (x.facts as unknown as Record<string, unknown>)[field];
      const bare = field === 'immunodeficiency' && x.facts.immunodeficiency_present != null && value == null;
      if (!bare && JSON.stringify(before ?? null) === JSON.stringify(value ?? null)) return false;
      let facts = x.facts;
      let vaccines = x.vaccines;
      if (field === 'vaccines') vaccines = value as VaccineId[];
      else facts = { ...facts, [field]: value } as Facts;
      if (field === 'age_years' && value != null) facts = { ...facts, birth_date: null };
      // a severity chosen at the bar replaces a bare "yes" / "no"; "unknown" clears both
      if (field === 'immunodeficiency') facts = { ...facts, immunodeficiency_present: value == null ? null : value !== 'none' };
      const evidence = { ...x.evidence };
      delete evidence[field];
      if (field === 'age_years' || field === 'birth_date') delete evidence.age_years;
      const missing = x.missing.filter(
        (m) => !(m === field || (m === 'age' && (field === 'age_years' || field === 'birth_date'))),
      );
      setS((y) => ({ ...y, evidence, missing }));
      void refresh(facts, vaccines, {
        field,
        from: before ?? null,
        to: value ?? null,
      });
      return true;
    },
    [refresh],
  );

  /** Answers the engine's open question (history[i].x answers map onto the history list). */
  const answer = useCallback(
    (field: string, value: unknown) => {
      const x = ref.current;
      const fact = factOfField(field);
      const facts = applyAnswer(x.facts, field, value);
      if (fact === 'history') {
        void refresh(facts, x.vaccines, { field, from: null, to: value });
        return;
      }
      const value2 = (facts as unknown as Record<string, unknown>)[field];
      if (setFact(field, value2)) return;
      // the answer is the value already held (a due date the engine asks to confirm because it disagrees with the
      // pregnancy week): confirming a value the engine asked for is still an answer, so the case is decided again with
      // it; an empty answer, or one to a field the engine did not ask, changes nothing and sends nothing
      if (value2 == null || x.decision?.question?.field !== field) return;
      setS((y) => ({ ...y, missing: y.missing.filter((m) => m !== field) }));
      void refresh(x.facts, x.vaccines, { field, from: value2 ?? null, to: value2 ?? null });
    },
    [refresh, setFact],
  );

  /**
   * Reads booklet scans (one call per page, in order). Entries the reader is sure of count at once as documented
   * doses; unsure ones wait on the check list and are not sent until the pharmacist answers them (resolveCheck).
   * Entries without a vaccine or an exact date are listed for a look at the booklet, never guessed.
   */
  const addBooklet = useCallback(
    async (files: File[]) => {
      if (!files.length) return;
      const { signal } = reads.current;
      setS((x) => ({
        ...x,
        booklet: { ...x.booklet, reading: true, progress: { done: 0, total: files.length, files } },
        error: null,
      }));
      const doses = [] as Facts['history'];
      const toCheck = [] as BookletState['toCheck'];
      const unread = [] as BookletState['unread'];
      const other = [] as BookletState['other'];
      const crossed = [] as BookletState['crossed'];
      const years = [] as BookletState['years'];
      const persons = [] as BookletState['persons'];
      const notes: BookletState['notes'] = {};
      const sources: BookletState['sources'] = {};
      const images: BookletState['images'] = [];
      const pageUrls: BookletState['pageUrls'] = {};
      const drop = () => Object.values(pageUrls).forEach((u) => URL.revokeObjectURL(u));
      let failed = 0;
      for (const [i, f] of files.entries()) {
        const page = ref.current.booklet.pages + i + 1;
        try {
          // the evidence lens shows the scan exactly as the reader got it, so a row box and the picture match
          const upright = await uprightScan(f);
          if (signal.aborted) return drop();
          images.push({ page, name: f.name, file: upright });
          pageUrls[page] = URL.createObjectURL(upright);
          const r = await readBooklet(upright, langRef.current, signal);
          if (signal.aborted) return drop();
          const got = bookletDoses(r.entries, page);
          doses.push(...got.doses);
          toCheck.push(...got.toCheck);
          unread.push(...got.unread);
          other.push(...got.other);
          crossed.push(...got.crossed);
          years.push(...got.years);
          Object.assign(notes, got.notes);
          Object.assign(sources, bookletSources(r.entries, page));
          if (r.person) persons.push(r.person);
        } catch {
          if (signal.aborted) return drop();
          failed += 1;
        }
        setS((x) => ({ ...x, booklet: { ...x.booklet, progress: { done: i + 1, total: files.length, files } } }));
      }
      const x = ref.current;
      // a page read twice (or two photos of one page) asks about an unsure entry once, and never about a dose the
      // case already holds
      const held = new Set([...x.facts.history, ...doses].map(doseKey));
      const asked = new Set(x.booklet.toCheck.map((c) => `${c.vaccine}|${c.dates.join(',')}`));
      const fresh = toCheck.filter((c) => {
        const k = `${c.vaccine}|${c.dates.join(',')}`;
        if (asked.has(k) || c.dates.some((d) => held.has(doseKey({ vaccine: c.vaccine, date: d })))) return false;
        asked.add(k);
        return true;
      });
      // the same page read twice lists an entry it could not place once
      const seen = new Set(x.booklet.unread.map(unreadKey));
      const freshUnread = unread.filter((u) => !seen.has(unreadKey(u)) && seen.add(unreadKey(u)));
      // a page read twice lists a crossed-out row once and checks a year-only entry once
      const rows = addBookletRows(x.booklet, crossed, years);
      const booklet: BookletState = {
        ...x.booklet,
        pages: x.booklet.pages + files.length,
        failed: x.booklet.failed + failed,
        unread: [...x.booklet.unread, ...freshUnread],
        // a page read twice lists its not-assessed entries once
        other: [...x.booklet.other, ...other].filter(
          (o, i, all) => all.findIndex((y) => y.product === o.product && y.dateRaw === o.dateRaw) === i,
        ),
        pageUrls: { ...x.booklet.pageUrls, ...pageUrls },
        toCheck: [...x.booklet.toCheck, ...fresh, ...rows.toCheck],
        crossed: rows.crossed,
        years: rows.years,
        notes: { ...x.booklet.notes, ...notes },
        reading: false,
        progress: null,
        persons: [...x.booklet.persons, ...persons],
        images: [...x.booklet.images, ...images],
        sources: { ...x.booklet.sources, ...sources },
      };
      const facts = withBooklet({ ...x.facts, history: mergeDoses(x.facts.history, doses) }, booklet);
      if (asking.current) {
        // a question is being read: a refresh now would make its answer stale and drop it. The doses wait in the
        // case, and the question takes them when it lands (ask merges the booklet doses and decides again).
        ref.current = { ...ref.current, booklet, facts };
        setS((y) => ({ ...y, booklet, facts }));
        return;
      }
      // a case started from scans alone asks for what the booklet did not show
      const missing = stillMissing(x.askText ? x.missing : ['canton', 'age'], facts);
      // a page the reader could not read is counted in the panel; the case goes on with what was read
      ref.current = { ...ref.current, booklet };
      setS((y) => ({ ...y, booklet, missing }));
      await refresh(facts, x.vaccines, { field: '_booklet', from: null, to: facts.history.length - x.facts.history.length });
    },
    [refresh],
  );

  /**
   * The pharmacist's answer to one unsure booklet entry: the date that stands in the booklet (one of the readings or
   * typed), which adds the dose as documented, or null, which strikes the entry. Either way it leaves the check list.
   */
  const resolveCheck = useCallback(
    (id: string, date: string | null, vaccine?: string, typedProduct?: string | null) => {
      const x = ref.current;
      const entry = x.booklet.toCheck.find((c) => c.id === id);
      if (!entry) return;
      const toCheck = x.booklet.toCheck.filter((c) => c.id !== id);
      // a year-only entry the pharmacist dated or struck is never checked again
      const years = x.booklet.years.filter((y) => y.id !== id);
      if (date == null) {
        setS((y) => ({
          ...y,
          booklet: { ...y.booklet, toCheck, years },
          receipt: { field: '_check', from: entry.vaccine, to: null, changed: 0, added: 0 },
          changed: new Set(),
        }));
        return;
      }
      // a corrected vaccine drops the printed product: the engine would count it for the product's own vaccine too.
      // A product the pharmacist typed on the card (the type of a pneumococcal dose) is what the booklet says.
      const v = vaccine || entry.vaccine;
      const product = typedProduct !== undefined ? typedProduct : v === entry.vaccine ? entry.product : null;
      const dose = { vaccine: v, date, product, source: 'booklet' as const, confirmed: true };
      const notes = entry.note ? { ...x.booklet.notes, [doseKey(dose)]: entry.note } : x.booklet.notes;
      // the kept dose still opens the page it was read from in the evidence lens
      const source = {
        page: entry.page,
        crop: entry.crop ?? null,
        ...(entry.half ? { half: entry.half } : {}),
        ...(entry.outline ? { outline: entry.outline } : {}),
        dateRaw: entry.dateRaw,
        product: entry.product,
      };
      const booklet: BookletState = {
        ...x.booklet,
        toCheck,
        years,
        notes,
        checked: [...x.booklet.checked, doseKey(dose)],
        sources: { ...x.booklet.sources, [doseKey(dose)]: source },
      };
      ref.current = { ...ref.current, booklet };
      setS((y) => ({ ...y, booklet }));
      void refresh({ ...x.facts, history: mergeDoses(x.facts.history, [dose]) }, x.vaccines, {
        field: '_check',
        from: v,
        to: date,
      });
    },
    [refresh],
  );

  /** Adds a documented booklet dose the pharmacist reads off the booklet, and asks again. */
  const putDose = useCallback(
    (dose: Dose, booklet: BookletState, without: Dose | null, field: '_check' | '_add' | '_edit') => {
      const x = ref.current;
      const key = doseKey(dose);
      const kept = without ? x.facts.history.filter((h) => h !== without) : x.facts.history;
      const next = { ...booklet, checked: [...booklet.checked.filter((k) => k !== key), key] };
      // the year-only check in refresh reads the booklet from ref: it sees this one, not the one before
      ref.current = { ...ref.current, booklet: next };
      setS((y) => ({ ...y, booklet: next }));
      void refresh({ ...x.facts, history: mergeDoses(kept, [dose]) }, x.vaccines, {
        field,
        from: dose.vaccine,
        to: dose.date,
      });
    },
    [refresh],
  );

  /**
   * An entry the reader could not place (no vaccine, or no exact day): the pharmacist names the vaccine and the date
   * that stand in the booklet, and it counts as a documented dose.
   */
  const assignUnread = useCallback(
    (id: string, vaccine: string, date: string, typedProduct?: string | null) => {
      const x = ref.current;
      const u = x.booklet.unread.find((e) => e.id === id);
      if (!u || !vaccine || !date) return;
      // the product as the pharmacist confirmed it in the form (it tells PCV20 from PCV13); without the form, the
      // reader's product text is kept when it named no other vaccine
      const product =
        typedProduct !== undefined ? typedProduct : !u.vaccine || u.vaccine === vaccine ? u.product : null;
      const dose: Dose = { vaccine, date, product, source: 'booklet', confirmed: true };
      putDose(dose, { ...x.booklet, unread: x.booklet.unread.filter((e) => e.id !== id) }, null, '_check');
    },
    [putDose],
  );

  /** An entry the reader could not place that is no dose of the eight vaccines: it leaves the list. */
  const dismissUnread = useCallback((id: string) => {
    setS((y) => ({ ...y, booklet: { ...y.booklet, unread: y.booklet.unread.filter((e) => e.id !== id) } }));
  }, []);

  /** A dose in the booklet the reader missed: added as documented. */
  const addDose = useCallback(
    (vaccine: string, date: string, product: string | null = null) => {
      if (!vaccine || !date) return;
      putDose({ vaccine, date, product, source: 'booklet', confirmed: true }, ref.current.booklet, null, '_add');
    },
    [putDose],
  );

  /**
   * Corrects a read dose's vaccine, date or product (the reader misread it; "Pevamar 20" is Prevenar 20). Without a
   * typed product, a changed vaccine drops the printed one.
   */
  const editDose = useCallback(
    (key: string, vaccine: string, date: string, typedProduct?: string | null) => {
      const x = ref.current;
      const old = x.facts.history.find((h) => doseKey(h) === key);
      if (!old || !vaccine || !date) return;
      const product =
        typedProduct !== undefined ? typedProduct : old.vaccine === vaccine ? (old.product ?? null) : null;
      if (old.vaccine === vaccine && old.date === date && (old.product ?? null) === product) return;
      const dose: Dose = { ...old, vaccine, date, product, confirmed: true };
      const notes = { ...x.booklet.notes };
      const sources = { ...x.booklet.sources };
      // a dose counted from a year written alone: the pharmacist's day replaces it, and the year check never adds
      // the first day of that year back; the corrected dose still opens the row it was read from
      const year = x.booklet.years.find(
        (y) => y.state === 'counted' && y.date && doseKey({ vaccine: y.vaccine, date: y.date }) === key,
      );
      const years = year ? x.booklet.years.filter((y) => y !== year) : x.booklet.years;
      const source =
        sources[key] ??
        (year
          ? {
              page: year.page,
              crop: year.crop ?? null,
              ...(year.half ? { half: year.half } : {}),
              ...(year.outline ? { outline: year.outline } : {}),
              dateRaw: year.dateRaw,
              product: year.product,
            }
          : undefined);
      if (doseKey(dose) !== key) {
        if (notes[key]) {
          notes[doseKey(dose)] = notes[key]!;
          delete notes[key];
        }
        delete sources[key];
      }
      if (source) sources[doseKey(dose)] = source;
      putDose(
        dose,
        { ...x.booklet, notes, sources, years, checked: x.booklet.checked.filter((k) => k !== key) },
        old,
        '_edit',
      );
    },
    [putDose],
  );

  /** Strikes a dose read from the booklet (the reader was sure, the pharmacist is not). */
  const dropDose = useCallback(
    (key: string) => {
      const x = ref.current;
      const dose = x.facts.history.find((h) => doseKey(h) === key);
      if (!dose) return;
      const year = x.booklet.years.find(
        (y) => y.state === 'counted' && y.date && doseKey({ vaccine: y.vaccine, date: y.date }) === key,
      );
      if (year) {
        const booklet = { ...x.booklet, years: x.booklet.years.filter((y) => y !== year) };
        ref.current = { ...ref.current, booklet };
        setS((y) => ({ ...y, booklet }));
      }
      void refresh({ ...x.facts, history: x.facts.history.filter((h) => h !== dose) }, x.vaccines, {
        field: '_drop',
        from: dose.vaccine,
        to: year ? String(year.year) : dose.date,
      });
    },
    [refresh],
  );

  /**
   * The pharmacist counts a row the booklet shows struck out. With a vaccine and one exact date it becomes a documented
   * dose; with only a year written it is checked like any year-only entry; with a date still unsure it goes to the
   * check list, asked like any unsure entry.
   */
  const countCrossed = useCallback(
    (id: string) => {
      const x = ref.current;
      const c = x.booklet.crossed.find((e) => e.id === id);
      if (!c || !c.vaccine || !c.dates.length) return;
      const crossed = x.booklet.crossed.filter((e) => e !== c);
      const vaccine = c.vaccine;
      const year = onlyYear({ unclear_reason: c.rest, date: c.dates[0]!, alternatives: c.dates.slice(1) });
      if (!c.rest && c.dates.length === 1) {
        const dose = { vaccine, date: c.dates[0]!, product: c.product, source: 'booklet' as const, confirmed: true };
        const key = doseKey(dose);
        const booklet: BookletState = {
          ...x.booklet,
          crossed,
          notes: c.note ? { ...x.booklet.notes, [key]: c.note } : x.booklet.notes,
          checked: [...x.booklet.checked, key],
          sources: {
            ...x.booklet.sources,
            [key]: {
              page: c.page,
              crop: c.crop ?? null,
              ...(c.half ? { half: c.half } : {}),
              ...(c.outline ? { outline: c.outline } : {}),
              dateRaw: c.dateRaw,
              product: c.product,
            },
          },
        };
        ref.current = { ...ref.current, booklet };
        setS((y) => ({ ...y, booklet }));
        void refresh({ ...x.facts, history: mergeDoses(x.facts.history, [dose]) }, x.vaccines, {
          field: '_check',
          from: vaccine,
          to: dose.date,
        });
        return;
      }
      const crop = c.crop ? { crop: c.crop } : {};
      const half = { ...(c.half ? { half: c.half } : {}), ...(c.outline ? { outline: c.outline } : {}) };
      const booklet: BookletState =
        year != null
          ? {
              ...x.booklet,
              crossed,
              years: [
                ...x.booklet.years,
                {
                  id: c.id,
                  page: c.page,
                  vaccine,
                  product: c.product,
                  year,
                  dateRaw: c.dateRaw,
                  note: c.note,
                  ...crop,
                  ...half,
                  state: 'wait',
                  date: null,
                  depends: [],
                },
              ],
            }
          : {
              ...x.booklet,
              crossed,
              toCheck: [
                ...x.booklet.toCheck,
                {
                  id: c.id,
                  page: c.page,
                  vaccine,
                  product: c.product,
                  dates: c.dates,
                  dateRaw: c.dateRaw,
                  doubts: doubtsOf(c.rest),
                  reason: c.rest,
                  note: c.note,
                  crop: c.crop ?? null,
                  ...half,
                },
              ],
            };
      ref.current = { ...ref.current, booklet };
      setS((y) => ({ ...y, booklet }));
      // a year-only entry is checked with the next decision; an entry on the check list waits for the pharmacist
      if (year != null && (x.decision || ready(x.facts))) void refresh(x.facts, x.vaccines, null);
    },
    [refresh],
  );

  /**
   * Opens a phone call from the callback queue as a new case: the facts the caller gave go to /api/decide exactly as
   * typed facts do, and the engine asks for the rest. No booklet came with the call; one can still be added.
   */
  const openCall = useCallback(
    (call: CallOrigin, facts: Facts, vaccines: VaccineId[]) => {
      ++seq.current;
      reads.current.abort();
      reads.current = new AbortController();
      asking.current = 0;
      pending.current = null;
      const next: CounterState = {
        ...initial(),
        call,
        facts,
        vaccines,
        patientLang: call.language,
        missing: stillMissing(['canton', 'age'], facts),
      };
      ref.current = next;
      setS(next);
      void refresh(facts, vaccines, null);
    },
    [refresh],
  );

  const reset = useCallback(() => {
    ++seq.current;
    reads.current.abort();
    reads.current = new AbortController();
    pending.current = null;
    onlyOutOfScope.current = false;
    Object.values(ref.current.booklet.pageUrls).forEach((u) => URL.revokeObjectURL(u));
    setS(initial());
  }, []);

  const retry = useCallback(() => {
    const x = ref.current;
    if (x.decision || ready(x.facts)) void refresh(x.facts, x.vaccines, null);
    else if (x.askText) void ask(x.askText);
  }, [ask, refresh]);

  // A language switch asks again with the same facts: texts change, values must not.
  const firstLang = useRef(true);
  useEffect(() => {
    if (firstLang.current) {
      firstLang.current = false;
      return;
    }
    const x = ref.current;
    if (x.decision) {
      void refresh(x.facts, x.vaccines, null, true);
      // the lines beside the verdicts come from the question: asked again in the new language
      if (x.notes.length && x.askText) {
        const my = seq.current;
        apiClient
          .post<AskResponse>('/ask', { question: x.askText, language: lang })
          .then((o) => {
            if (my === seq.current && noteLines(o.notes).length) setS((y) => ({ ...y, notes: noteLines(o.notes) }));
          })
          .catch(() => undefined);
      }
    } else if (x.answer && x.askText) {
      // no decision: the engine's own answer is asked again in the new language; nothing else of the case changes
      const my = seq.current;
      apiClient
        .post<AskResponse>('/ask', { question: x.askText, language: lang })
        .then((o) => {
          if (my !== seq.current || ref.current.decision || typeof o.answer !== 'string' || !o.answer.trim()) return;
          setS((y) => ({ ...y, answer: o.answer!.trim(), outOfScope: outOfScopeItems(o.read?.out_of_scope) }));
        })
        .catch(() => undefined);
    }
  }, [lang, refresh]);

  return {
    s,
    ask,
    setFact,
    answer,
    reset,
    retry,
    addBooklet,
    resolveCheck,
    dropDose,
    countCrossed,
    openCall,
    assignUnread,
    dismissUnread,
    addDose,
    editDose,
  };
}
