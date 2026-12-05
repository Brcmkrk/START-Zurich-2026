/**
 * Booklet rows the counter routes on the reader's reason: a row struck out in the booklet (never asked, never sent) and
 * an entry with only a year written (counted when no answer depends on the day, else asked). Made-up entries only.
 */
import { describe, expect, it } from 'vitest';
import type { BookletEntry, Decision, Dose, VaccineDecision } from '../types/api';
import {
  addBookletRows,
  blankFacts,
  bookletDoses,
  checkYears,
  dayDepends,
  noBooklet,
  onlyYear,
  showYearOnly,
  withYearChecks,
  yearCheck,
  yearSpan,
  yearsDue,
  yearsFingerprint,
  type CheckEntry,
  type Facts,
  type YearEntry,
} from '../features/counter/model';

const REF = '2026-12-05';
const CROSSED = "the row may be crossed out or entered by mistake ('falsch' is written next to it)";

const entry = (over: Partial<BookletEntry>): BookletEntry => ({
  id: 'e',
  vaccine: 'dtp_booster',
  section_heading: 'Tetanus',
  date: '1981-01-01',
  date_raw: '1981',
  product: 'Td-pur',
  lot: null,
  expiry_raw: null,
  confidence: 0.5,
  unclear: true,
  unclear_reason: 'only the year is written',
  alternatives: [],
  counts_for: 'dtp_booster',
  ...over,
});

describe('routing', () => {
  it('a crossed-out row is listed apart with its remark: never a dose, never on the check list', () => {
    const got = bookletDoses(
      [
        entry({
          id: 'e4',
          vaccine: 'influenza',
          counts_for: 'influenza',
          product: 'Vaxigrip',
          date: '2019-11-02',
          date_raw: '2.11.19',
          unclear_reason: CROSSED,
          note: 'falsche Person eingetragen',
        }),
      ],
      2,
    );
    expect([got.doses, got.toCheck, got.unread, got.years]).toEqual([[], [], [], []]);
    expect(got.crossed).toEqual([
      {
        id: 'p2-e4',
        page: 2,
        vaccine: 'influenza',
        product: 'Vaxigrip',
        dates: ['2019-11-02'],
        dateRaw: '2.11.19',
        remark: 'falsche Person eingetragen',
        note: 'falsche Person eingetragen',
        rest: null,
      },
    ]);
  });

  it('a crossed-out row without a note shows the word the reader saw; its other doubts are kept for later', () => {
    const [c] = bookletDoses(
      [
        entry({
          date: '2019-11-02',
          date_raw: '2.11.19',
          unclear_reason: `${CROSSED}; the handwriting is not certain`,
        }),
      ],
      1,
    ).crossed;
    expect(c).toMatchObject({ remark: 'falsch', note: null, rest: 'the handwriting is not certain' });
  });

  it('a crossed-out row with no vaccine or no date is still listed apart, and a vaccine outside the eight stays "other"', () => {
    const got = bookletDoses(
      [
        entry({ id: 'a', counts_for: null, vaccine: null, unclear_reason: CROSSED }),
        entry({ id: 'b', date: null, date_raw: '?', unclear_reason: CROSSED }),
        entry({ id: 'c', counts_for: 'other', unclear_reason: CROSSED }),
      ],
      1,
    );
    expect(got.crossed.map((c) => [c.id, c.vaccine, c.dates])).toEqual([
      ['p1-a', null, ['1981-01-01']],
      ['p1-b', 'dtp_booster', []],
    ]);
    expect(got.other).toHaveLength(1);
  });

  it('a year written alone with no other doubt waits to be checked; it is neither a dose nor a question', () => {
    const got = bookletDoses([entry({ id: 'e1', note: 'Militär' })], 1);
    expect([got.doses, got.toCheck, got.unread, got.crossed]).toEqual([[], [], [], []]);
    expect(got.years).toEqual([
      {
        id: 'p1-e1',
        page: 1,
        vaccine: 'dtp_booster',
        product: 'Td-pur',
        year: 1981,
        dateRaw: '1981',
        note: 'Militär',
        state: 'wait',
        date: null,
        depends: [],
      },
    ]);
  });

  it('a year with another doubt, another reading or no vaccine is routed as before', () => {
    const two = bookletDoses(
      [entry({ unclear_reason: 'only the year is written; the handwriting is not certain' })],
      1,
    );
    expect([two.years, two.toCheck.length]).toEqual([[], 1]);
    const alt = bookletDoses([entry({ alternatives: ['1987-01-01'] })], 1);
    expect([alt.years, alt.toCheck.length]).toEqual([[], 1]);
    const none = bookletDoses([entry({ counts_for: null, vaccine: null })], 1);
    expect([none.years, none.toCheck, none.unread.length]).toEqual([[], [], 1]);
    expect(
      onlyYear({ unclear_reason: 'only the month and year are written', date: '1981-05-01', alternatives: [] }),
    ).toBeNull();
    expect(onlyYear({ unclear_reason: ' only the year is written ', date: '1981-01-01', alternatives: [] })).toBe(1981);
  });
});

describe('yearSpan', () => {
  it('runs from 1 January to 31 December, clamped to the birth date and the reference date', () => {
    expect(yearSpan(1981, blankFacts(), REF)).toEqual({ early: '1981-01-01', late: '1981-12-31' });
    expect(yearSpan(1981, { birth_date: '1981-05-20', age_years: null }, REF)).toEqual({
      early: '1981-05-20',
      late: '1981-12-31',
    });
    expect(yearSpan(2026, blankFacts(), REF)).toEqual({ early: '2026-01-01', late: REF });
    expect(yearSpan(1979, { birth_date: '1981-05-20', age_years: null }, REF)).toBeNull();
    expect(yearSpan(2027, blankFacts(), REF)).toBeNull();
  });

  it('with only an age, starts at the earliest birth date that age allows', () => {
    // 45 on 5 Dec 2026: born 6 Dec 1980 at the earliest
    expect(yearSpan(1980, { birth_date: null, age_years: 45 }, REF)).toEqual({
      early: '1980-12-06',
      late: '1980-12-31',
    });
    expect(yearSpan(1979, { birth_date: null, age_years: 45 }, REF)).toBeNull();
  });
});

const verdict = (value: string) => ({ value, rule_id: 'r', reason: 'x', citations: [] });
const vac = (vaccine: string, rec: string, over: Partial<VaccineDecision> = {}): VaccineDecision =>
  ({
    vaccine,
    status: 'up_to_date',
    recommended: verdict(rec),
    pharmacy: verdict('allowed'),
    coverage: { today: verdict('covered_pharmacy'), from_2027_01_01: verdict('covered_pharmacy') },
    next_due: null,
    calculation: [],
    ...over,
  }) as VaccineDecision;
const decision = (...vaccines: VaccineDecision[]): Decision => ({
  decision_id: 'd',
  today: REF,
  language: 'en',
  rules_version: 't',
  vaccines,
});

describe('dayDepends', () => {
  it('names the verdict cells that differ; a status or due date counts as the recommended answer', () => {
    const a = decision(vac('dtp_booster', 'recommended'), vac('influenza', 'recommended'));
    expect(dayDepends(a, a)).toEqual([]);
    expect(dayDepends(a, decision(vac('dtp_booster', 'due_later'), vac('influenza', 'recommended')))).toEqual([
      'dtp_booster.recommended',
    ]);
    const due = decision(
      vac('dtp_booster', 'recommended', { next_due: '2031-01-01' }),
      vac('influenza', 'recommended'),
    );
    expect(dayDepends(a, due)).toEqual(['dtp_booster.recommended']);
    const st = decision(vac('dtp_booster', 'recommended'), vac('influenza', 'recommended', { status: 'due_now' }));
    expect(dayDepends(a, st)).toEqual(['influenza.recommended']);
    const pay = decision(
      vac('dtp_booster', 'recommended', {
        coverage: { today: verdict('not_covered'), from_2027_01_01: verdict('covered_pharmacy') },
      }),
      vac('influenza', 'recommended'),
    );
    expect(dayDepends(a, pay)).toEqual(['dtp_booster.coverage.today']);
    // an answer only one of them has differs too
    expect(dayDepends(a, decision(vac('dtp_booster', 'recommended')))).toContain('influenza.recommended');
  });
});

const year = (over: Partial<YearEntry>): YearEntry => ({
  id: 'p1-e1',
  page: 1,
  vaccine: 'dtp_booster',
  product: 'Td-pur',
  year: 1981,
  dateRaw: '1981',
  note: null,
  state: 'wait',
  date: null,
  depends: [],
  ...over,
});
const facts = (history: Dose[] = [], over: Partial<Facts> = {}): Facts => ({
  ...blankFacts(),
  canton: 'BS',
  birth_date: '1960-03-02',
  history,
  ...over,
});
const sure: Dose = {
  vaccine: 'dtp_booster',
  date: '2016-06-21',
  product: 'Boostrix',
  source: 'booklet',
  confirmed: true,
};

/** A fake engine: "recommended" unless the rule says otherwise for the history it is sent. */
function engine(rule: (h: Dose[]) => string) {
  const calls: Dose[][] = [];
  const decide = async (f: Facts) => {
    calls.push(f.history);
    return decision(vac('dtp_booster', rule(f.history)), vac('influenza', 'recommended'));
  };
  return { calls, decide };
}

describe('checkYears', () => {
  it('counts an entry whose answers do not depend on the day, sent with the first day of its year', async () => {
    const e = engine(() => 'recommended');
    const r = await checkYears(facts([sure]), [year({})], REF, e.decide);
    expect(r.years).toEqual([year({ state: 'counted', date: '1981-01-01' })]);
    expect(r.history).toEqual([sure, { ...sure, date: '1981-01-01', product: 'Td-pur' }]);
    expect(e.calls.map((h) => h.map((d) => d.date))).toEqual([
      ['2016-06-21', '1981-01-01'],
      ['2016-06-21', '1981-12-31'],
    ]);
  });

  it('asks about an entry whose answers differ between the first and the last day, naming those answers', async () => {
    const e = engine((h) => (h.some((d) => d.date === '1981-12-31') ? 'due_later' : 'recommended'));
    const r = await checkYears(facts(), [year({})], REF, e.decide);
    expect(r.years).toEqual([year({ state: 'asked', depends: ['dtp_booster.recommended'] })]);
    expect(r.history).toEqual([]);
  });

  it('clamps to the birth date: a dose in the birth year is probed from the birth date on', async () => {
    const e = engine(() => 'recommended');
    const r = await checkYears(facts([], { birth_date: '1981-05-20' }), [year({})], REF, e.decide);
    expect(e.calls.map((h) => h[0]!.date)).toEqual(['1981-05-20', '1981-12-31']);
    expect(r.years[0]).toMatchObject({ state: 'counted', date: '1981-05-20' });
  });

  it('a year with no possible day is asked, without probing the engine', async () => {
    const e = engine(() => 'recommended');
    const r = await checkYears(facts([], { birth_date: '1985-01-01' }), [year({})], REF, e.decide);
    expect(r.years[0]).toMatchObject({ state: 'asked', depends: [] });
    expect(e.calls).toEqual([]);
  });

  it('checks several entries one by one: the ones still to check are held out, the ones counted before stay in', async () => {
    const e = engine(() => 'recommended');
    const a = year({ id: 'a', year: 1981 });
    const b = year({ id: 'b', year: 1991, dateRaw: '1991' });
    await checkYears(facts(), [a, b], REF, e.decide);
    expect(e.calls.map((h) => h.map((d) => d.date))).toEqual([
      ['1981-01-01'],
      ['1981-12-31'],
      ['1981-01-01', '1991-01-01'],
      ['1981-01-01', '1991-12-31'],
    ]);
  });

  it('re-checks a counted entry with the facts that changed: it keeps its place, or leaves the history when asked', async () => {
    const counted = year({ state: 'counted', date: '1981-01-01' });
    const dose = {
      vaccine: 'dtp_booster',
      date: '1981-01-01',
      product: 'Td-pur',
      source: 'booklet' as const,
      confirmed: true,
    };
    const later = { ...sure, date: '2022-02-02' };
    const stays = await checkYears(
      facts([dose, later], { birth_date: '1981-03-03' }),
      [counted],
      REF,
      engine(() => 'recommended').decide,
    );
    expect(stays.history).toEqual([{ ...dose, date: '1981-03-03' }, later]);
    const asks = await checkYears(
      facts([dose, later]),
      [counted],
      REF,
      engine((h) => (h.some((d) => d.date === '1981-12-31') ? 'due_later' : 'recommended')).decide,
    );
    expect(asks.history).toEqual([later]);
    expect(asks.years[0]).toMatchObject({ state: 'asked', date: null });
  });

  it('nothing counts on an error', async () => {
    const failing = async () => {
      throw new Error('engine down');
    };
    await expect(checkYears(facts(), [year({})], REF, failing)).rejects.toThrow('engine down');
  });
});

describe('when to check, and the check list', () => {
  it('checks when an entry waits or the other facts changed; never for the year-only doses themselves or a language', () => {
    const counted = year({ state: 'counted', date: '1981-01-01' });
    const dose = {
      vaccine: 'dtp_booster',
      date: '1981-01-01',
      product: 'Td-pur',
      source: 'booklet' as const,
      confirmed: true,
    };
    const f = facts([sure]);
    const fp = yearsFingerprint(f, [], [counted]);
    expect(yearsFingerprint({ ...f, history: [sure, dose] }, [], [counted])).toBe(fp);
    expect(yearsDue({ years: [counted], yearsFor: fp }, fp)).toBe(false);
    expect(yearsDue({ years: [year({})], yearsFor: fp }, fp)).toBe(true);
    expect(yearsFingerprint({ ...f, canton: 'ZH' }, [], [counted])).not.toBe(fp);
    expect(yearsFingerprint(f, ['influenza'], [counted])).not.toBe(fp);
    expect(yearsDue({ ...noBooklet() }, fp)).toBe(false);
  });

  it('an asked entry joins the check list last, a counted one leaves it, other entries keep their place', () => {
    const other: CheckEntry = {
      id: 'x',
      page: 1,
      vaccine: 'tbe',
      product: null,
      dates: ['2017-08-14'],
      dateRaw: '14.8.17',
      doubts: ['handwriting'],
      reason: 'the handwriting is not certain',
      note: null,
      crop: null,
    };
    const asked = year({ id: 'a', state: 'asked', depends: ['dtp_booster.recommended'] });
    const list = withYearChecks([other], [asked]);
    expect(list).toEqual([other, yearCheck(asked)]);
    expect(list[1]).toMatchObject({ year: 1981, dates: ['1981-01-01'], depends: ['dtp_booster.recommended'] });
    const moved = withYearChecks(list, [{ ...asked, depends: ['dtp_booster.pharmacy'] }]);
    expect(moved[1]!.depends).toEqual(['dtp_booster.pharmacy']);
    expect(withYearChecks(list, [{ ...asked, state: 'counted', date: '1981-01-01' }])).toEqual([other]);
  });
});

describe('showYearOnly', () => {
  it('names a counted year-only dose by its year in the engine texts; values, codes and due dates stay', () => {
    const d = decision(vac('dtp_booster', 'recommended', { next_due: '1981-01-01' }), vac('influenza', 'recommended'));
    d.vaccines[0]!.recommended = {
      ...d.vaccines[0]!.recommended,
      reason: 'Letzte Dosis 01.01.1981, Intervall 20 Jahre: fällig seit 01.01.2001.',
    };
    d.vaccines[1]!.recommended = {
      ...d.vaccines[1]!.recommended,
      reason: 'Last dose 1981-01-01; other 11.01.1981 and 2001.01.1981x',
    };
    const counted = year({ state: 'counted', date: '1981-01-01' });
    const out = showYearOnly(d, [counted], (y) => String(y) + ' (nur Jahr)');
    expect(out.vaccines[0]!.recommended.reason).toBe(
      'Letzte Dosis 1981 (nur Jahr), Intervall 20 Jahre: fällig seit 01.01.2001.',
    );
    expect(out.vaccines[1]!.recommended.reason).toBe('Last dose 1981 (nur Jahr); other 11.01.1981 and 2001.01.1981x');
    expect(out.vaccines[0]!.next_due).toBe('1981-01-01');
    expect(out.vaccines[0]!.recommended.value).toBe('recommended');
    // nothing counted from a year alone: the decision is returned as it came
    expect(showYearOnly(d, [year({})], String)).toBe(d);
  });
});

describe('addBookletRows', () => {
  const crossedRow = (page: number, id: string) => ({
    id,
    page,
    vaccine: 'influenza',
    product: 'Vaxigrip',
    dates: ['2019-11-02'],
    dateRaw: '2.11.19',
    remark: 'falsche Person eingetragen',
    note: 'falsche Person eingetragen',
    rest: null,
  });

  it('a page read again adds nothing; a second like row on the same page stays in view', () => {
    const first = addBookletRows(noBooklet(), [crossedRow(1, 'p1-a')], [year({ id: 'p1-y', page: 1 })]);
    expect(first.crossed.map((c) => c.id)).toEqual(['p1-a']);
    expect(first.years.map((y) => y.id)).toEqual(['p1-y']);
    expect(first.toCheck).toEqual([]);
    // the same page read again as page 2: nothing new
    const again = addBookletRows(first, [crossedRow(2, 'p2-a')], [year({ id: 'p2-y', page: 2 })]);
    expect([again.crossed.length, again.years.length, again.toCheck]).toEqual([1, 1, []]);
    // two doses written "1981" on one page: the first is checked from the year, the second needs its own date
    const two = addBookletRows(noBooklet(), [], [year({ id: 'p1-a', page: 1 }), year({ id: 'p1-b', page: 1 })]);
    expect(two.years.map((y) => y.id)).toEqual(['p1-a']);
    expect(two.toCheck).toEqual([{ ...yearCheck(year({ id: 'p1-b', page: 1 })), sameYear: true }]);
    // two like crossed-out rows on one page are both listed
    expect(addBookletRows(noBooklet(), [crossedRow(1, 'p1-a'), crossedRow(1, 'p1-b')], []).crossed).toHaveLength(2);
  });
});

describe('showYearOnly and the sources', () => {
  it('never rewrites a quoted source', () => {
    const d = decision(vac('dtp_booster', 'recommended'));
    const quote = { doc_id: 'plan', page: 3, quote: 'Stichtag 01.01.1981 laut Plan', url: null };
    d.vaccines[0]!.recommended = {
      ...d.vaccines[0]!.recommended,
      reason: 'Letzte Dosis 01.01.1981',
      citations: [quote] as never,
    };
    const out = showYearOnly(d, [year({ state: 'counted', date: '1981-01-01' })], (y) => String(y) + ' (nur Jahr)');
    expect(out.vaccines[0]!.recommended.reason).toBe('Letzte Dosis 1981 (nur Jahr)');
    expect(out.vaccines[0]!.recommended.citations).toEqual([quote]);
  });
});
