/**
 * The counter's booklet rules: which read entries become doses, which owner facts the booklet may fill, and what is
 * still to ask. Made-up entries only.
 */
import { describe, expect, it } from 'vitest';
import type { BookletEntry } from '../types/api';
import {
  applyAnswer,
  blankFacts,
  bookletDoses,
  cropOf,
  doubtsOf,
  earliestDose,
  earliestStatedDose,
  factOfField,
  lastDoseVaccine,
  mergeDoses,
  noBooklet,
  noteParts,
  outOfScopeItems,
  secondReadOf,
  spellingRatio,
  startProduct,
  stillMissing,
  uniqueCites,
  withBooklet,
} from '../features/counter/model';

const entry = (over: Partial<BookletEntry>): BookletEntry => ({
  id: 'e',
  vaccine: 'tbe',
  section_heading: 'FSME',
  date: '2016-05-02',
  date_raw: '2.5.16',
  product: 'Encepur',
  lot: null,
  expiry_raw: null,
  confidence: 0.9,
  unclear: false,
  unclear_reason: null,
  alternatives: [],
  counts_for: 'tbe',
  ...over,
});

describe('bookletDoses', () => {
  it('an entry the reader is sure of counts at once as a documented dose for what it counts for', () => {
    const { doses, toCheck, unread } = bookletDoses([entry({ vaccine: 'tbe', counts_for: 'herpes_zoster' })], 1);
    expect(doses).toEqual([
      { vaccine: 'herpes_zoster', date: '2016-05-02', product: 'Encepur', source: 'booklet', confirmed: true },
    ]);
    expect(toCheck).toEqual([]);
    expect(unread).toEqual([]);
  });

  it('an unclear entry with a dated reading waits on the check list and is never sent as a dose', () => {
    const { doses, toCheck } = bookletDoses(
      [
        entry({
          id: 'e7',
          unclear: true,
          unclear_reason: "the row may be crossed out or entered by mistake ('falsch' is written next to it)",
          note: 'falscher Patient',
        }),
      ],
      3,
    );
    expect(doses).toEqual([]);
    expect(toCheck).toEqual([
      {
        id: 'p3-e7',
        page: 3,
        vaccine: 'tbe',
        product: 'Encepur',
        dates: ['2016-05-02'],
        dateRaw: '2.5.16',
        doubts: ['crossed'],
        reason: "the row may be crossed out or entered by mistake ('falsch' is written next to it)",
        note: 'falscher Patient',
        crop: null,
      },
    ]);
  });

  it("a sure dose keeps the reader's note under its key", () => {
    const { notes } = bookletDoses([entry({ note: 'recopié' })], 1);
    expect(notes).toEqual({ 'tbe|2016-05-02': 'recopié' });
  });

  it('a date that does not exist is listed, never sent', () => {
    const { doses, unread } = bookletDoses([entry({ date: '2026-02-30', date_raw: '30.2.26' })], 2);
    expect(doses).toEqual([]);
    // the vaccine is known, only the day is not: the pharmacist's "Impfung zuordnen" starts from it
    expect(unread).toEqual([
      { id: 'p2-e', page: 2, text: 'Encepur · 30.2.26', vaccine: 'tbe', product: 'Encepur', secondRead: null, date: null, crop: null },
    ]);
  });

  it('an unclear date offers every reading, the reader\'s own first', () => {
    const { doses, toCheck, unread } = bookletDoses(
      [
        entry({
          unclear: true,
          unclear_reason: 'another reading of the date is 11.6.19; a second read did not find this entry',
          date: '2019-06-14',
          date_raw: '14.6.19?',
          alternatives: ['2019-06-11', '2019-06-14'],
        }),
      ],
      1,
    );
    expect(doses).toEqual([]);
    expect(unread).toEqual([]);
    expect(toCheck[0]).toMatchObject({ dates: ['2019-06-14', '2019-06-11'], doubts: ['date', 'reads'] });
  });

  it('an unclear entry with no vaccine or no exact reading is listed for a look, never guessed', () => {
    const { doses, toCheck, unread } = bookletDoses(
      [entry({ unclear: true, counts_for: null, vaccine: null, product: 'Pocken', date: null, date_raw: '1977' })],
      2,
    );
    expect([doses, toCheck]).toEqual([[], []]);
    expect(unread).toEqual([
      { id: 'p2-e', page: 2, text: 'Pocken · 1977', vaccine: null, product: 'Pocken', secondRead: null, date: null, crop: null },
    ]);
  });

  it('keeps the reader\'s box for the crop, and only a usable one', () => {
    const box = { x: 0.1, y: 0.2, w: 0.5, h: 0.05 };
    const { toCheck, unread } = bookletDoses(
      [
        entry({ id: 'a', unclear: true, unclear_reason: 'date', crop: box }),
        entry({ id: 'b', vaccine: null, counts_for: null, date: null, date_raw: 'Herbst 2023', crop: { x: 0, y: 0, w: 0, h: 0 } }),
      ],
      1,
    );
    expect(toCheck[0]!.crop).toEqual(box);
    expect(unread[0]!.crop).toBeNull();
    expect(cropOf({ x: 0.9, y: 0.1, w: 0.2, h: 1.2 })).toBeNull();
  });
});

describe('answers that become doses (I1 last_dose)', () => {
  it('a date adds the dose as the person states it; "unknown" says there is no record', () => {
    const f = blankFacts();
    expect(applyAnswer(f, 'last_dose.dtp_booster', '2012-05-01').history).toEqual([
      { vaccine: 'dtp_booster', date: '2012-05-01', source: 'patient', confirmed: true },
    ]);
    const u = applyAnswer({ ...f, vaccination_record_available: true }, 'last_dose.dtp_booster', 'unknown');
    expect(u.vaccination_record_available).toBe(false);
    expect(u.history).toEqual([]);
    expect(Object.keys(u)).not.toContain('last_dose.dtp_booster');
    expect(factOfField('last_dose.tbe')).toBe('history');
    expect(lastDoseVaccine('last_dose.herpes_zoster')).toBe('herpes_zoster');
    expect(lastDoseVaccine('due_date')).toBeNull();
  });
});

describe('out-of-scope items (I3)', () => {
  it('reads objects with or without a pointer, and the older plain strings', () => {
    const cite = { doc_id: 'D01', title: 'Schweizerischer Impfplan 2026', version: 'Stand Februar 2026', page: 14, section: '1.4 b', quote: 'q' };
    expect(
      outOfScopeItems([
        { vaccine: 'hpv', words: 'HPV' },
        { vaccine: 'yellow_fever', words: 'Gelbfieber', pointer: 'Reisemedizin' },
        { vaccine: 'mmr', words: 'Masern', pointer: { kind: 'plan', citations: [cite, 'x', null] } },
        'MMR',
        7,
        null,
      ]),
    ).toEqual([
      { vaccine: 'hpv', words: 'HPV', pointer: null, citations: [] },
      { vaccine: 'yellow_fever', words: 'Gelbfieber', pointer: 'Reisemedizin', citations: [] },
      { vaccine: 'mmr', words: 'Masern', pointer: null, citations: [cite] },
      { vaccine: 'MMR', words: 'MMR' },
    ]);
    expect(outOfScopeItems(undefined)).toEqual([]);
  });

  it('turns the reader\'s own English note into the pharmacist\'s words, and leaves booklet text alone', () => {
    expect(noteParts('written in the tbe table')).toEqual({ table: 'tbe' });
    expect(noteParts('falscher Patient')).toBeNull();
  });

  it('"other" is listed as read, not assessed, and never a dose; counts_for null means nothing the engine assesses', () => {
    expect(bookletDoses([entry({ counts_for: 'other' })], 1)).toEqual({
      doses: [],
      toCheck: [],
      unread: [],
      other: [{ page: 1, product: 'Encepur', heading: 'FSME', date: '2016-05-02', dateRaw: '2.5.16' }],
      notes: {},
    });
    // an unsure date is shown as written, never as a calendar date
    expect(bookletDoses([entry({ counts_for: 'other', unclear: true })], 2).other).toEqual([
      { page: 2, product: 'Encepur', heading: 'FSME', date: null, dateRaw: '2.5.16' },
    ]);
    expect(bookletDoses([entry({ counts_for: null })], 1).doses).toEqual([]);
  });

  it('the same vaccine and day read twice is one dose', () => {
    const d = bookletDoses([entry({})], 1).doses;
    expect(mergeDoses(d, d)).toHaveLength(1);
  });
});

describe('withBooklet and stillMissing', () => {
  const person = (birth_date: string | null, canton: string | null) => ({ birth_date, birth_date_raw: null, canton });

  it('fills only what the question left open', () => {
    const booklet = { ...noBooklet(), persons: [person('1958-03-02', 'ZH')] };
    expect(withBooklet(blankFacts(), booklet)).toMatchObject({ birth_date: '1958-03-02', canton: null });
    const typed = { ...blankFacts(), age_years: 55, canton: 'BE' };
    expect(withBooklet(typed, booklet)).toBe(typed);
  });

  it('never fills the canton: the booklet holds the home address, the rules are those where the vaccination is given', () => {
    const booklet = { ...noBooklet(), persons: [person(null, 'AG')] };
    expect(withBooklet(blankFacts(), booklet).canton).toBeNull();
    expect(stillMissing(['canton', 'age'], withBooklet({ ...blankFacts(), age_years: 70 }, booklet))).toEqual(['canton']);
  });

  it('pages that disagree, or a date that does not exist, fill nothing', () => {
    const two = { ...noBooklet(), persons: [person('1958-03-02', 'ZH'), person('1958-03-08', 'ZH')] };
    expect(withBooklet(blankFacts(), two)).toMatchObject({ birth_date: null, canton: null });
    const bad = { ...noBooklet(), persons: [person('1958-02-30', null)] };
    expect(withBooklet(blankFacts(), bad).birth_date).toBeNull();
  });

  it('asks for the canton and the age until one of age or birth date is known', () => {
    expect(stillMissing(['canton', 'age'], blankFacts())).toEqual(['canton', 'age']);
    expect(stillMissing(['canton', 'age'], { ...blankFacts(), birth_date: '1958-03-02' })).toEqual(['canton']);
    expect(stillMissing(['canton', 'age'], { ...blankFacts(), canton: 'ZH', age_years: 0 })).toEqual([]);
  });
});

describe('doubtsOf', () => {
  it("names each kind of doubt in the reader's reason once, in the reader's order", () => {
    expect(
      doubtsOf(
        'the date is written with slashes in a US context: day and month order are not certain; the handwriting is ' +
          'not certain; a second read gives the vaccine as Boostrix; the date lies after today',
      ),
    ).toEqual(['order', 'handwriting', 'reads', 'implausible']);
    expect(doubtsOf('the date is the birth date: it may be the birth date copied into the table')).toEqual(['implausible']);
    expect(doubtsOf(null)).toEqual([]);
  });
});

describe('repair round: the product a second read gives (B8 "Pevamar 20")', () => {
  // the stored B8 read of the organisers' booklet: the first read wrote an unknown product, a second read Prevenar 20
  const b8 = entry({
    id: 'e3',
    vaccine: null,
    counts_for: null,
    section_heading: 'Vaccinations de base',
    date: '2024-10-21',
    date_raw: '21.10.2024',
    product: 'Pevamar 20',
    unclear: true,
    unclear_reason: 'a second read gives the vaccine as Prevenar 20; the vaccine is not recognised',
  });

  it('keeps the second read beside the first, for the row and the assign form', () => {
    const { unread } = bookletDoses([b8], 1);
    expect(unread).toEqual([
      expect.objectContaining({ product: 'Pevamar 20', secondRead: 'Prevenar 20', date: '2024-10-21', vaccine: null }),
    ]);
  });

  it('measures spellings as the reader does (difflib ratio, Python values)', () => {
    // python3 -c "import difflib; ..." with the reader's fold: 0.762, 0.9, 0.815, 0.118
    expect(spellingRatio('Pevamar 20', 'Prevenar 20')).toBeCloseTo(0.762, 3);
    expect(spellingRatio('RSME-Immun', 'FSME-Immun')).toBeCloseTo(0.9, 3);
    expect(spellingRatio('Comirnaty LPBI', 'Combinary LPBI')).toBeCloseTo(0.815, 3);
    expect(spellingRatio('Shingix*', 'Encepur N')).toBeCloseTo(0.118, 3);
  });

  it('starts from the second read only when it is the same word read again', () => {
    expect(startProduct({ vaccine: null, product: 'Pevamar 20', secondRead: 'Prevenar 20' })).toEqual({
      product: 'Prevenar 20',
      fromSecondRead: true,
    });
    // B8 page 2: the second read slipped to the line of a TBE dose; the first read stays
    expect(startProduct({ vaccine: null, product: 'Shingix*', secondRead: 'Encepur N' })).toEqual({
      product: 'Shingix*',
      fromSecondRead: false,
    });
    // a first read the reader placed keeps its product
    expect(startProduct({ vaccine: 'tbe', product: 'RSME-Immun', secondRead: 'FSME-Immun' })).toEqual({
      product: 'RSME-Immun',
      fromSecondRead: false,
    });
  });

  it('reads only the second-read clause, never "?" or the first read again', () => {
    expect(secondReadOf('another reading of the date is 1.2.20; a second read gives the vaccine as PCV13', 'X')).toBe('PCV13');
    expect(secondReadOf('a second read gives the vaccine as ?', 'X')).toBeNull();
    expect(secondReadOf('a second read gives the vaccine as Boostrix', 'boostrix')).toBeNull();
    expect(secondReadOf('a second read did not find this entry', 'X')).toBeNull();
    expect(secondReadOf(null, 'X')).toBeNull();
  });
});

describe('repair round: a new last-dose answer replaces the earlier one (I1)', () => {
  const facts = { ...blankFacts(), age_years: 40, canton: 'BE' };
  const refused = applyAnswer(facts, 'last_dose.dtp_booster', '1975-01-01');

  it('a second date replaces the refused one; only one stated dose is sent', () => {
    const again = applyAnswer(refused, 'last_dose.dtp_booster', '2012-05-01');
    expect(again.history).toEqual([{ vaccine: 'dtp_booster', date: '2012-05-01', source: 'patient', confirmed: true }]);
  });

  it('"unknown" after a refused date drops it as well', () => {
    const unknown = applyAnswer(refused, 'last_dose.dtp_booster', 'unknown');
    expect(unknown.history).toEqual([]);
    expect(unknown.vaccination_record_available).toBe(false);
  });

  it('booklet doses and stated doses of other vaccines stay', () => {
    const withBook = {
      ...refused,
      history: [
        ...refused.history,
        { vaccine: 'dtp_booster', date: '2008-09-03', product: 'Boostrix', source: 'booklet' as const, confirmed: true },
        { vaccine: 'tbe', date: '2020-04-01', source: 'patient' as const, confirmed: true },
      ],
    };
    const again = applyAnswer(withBook, 'last_dose.dtp_booster', '2012-05-01');
    expect(again.history.map((h) => `${h.vaccine}:${h.date}:${h.source}`)).toEqual([
      'dtp_booster:2008-09-03:booklet',
      'tbe:2020-04-01:patient',
      'dtp_booster:2012-05-01:patient',
    ]);
  });
});

describe('repair round: the earliest date a dose can have', () => {
  it('mirrors the engine birth_window: age 40 on 5 Dec 2026 allows births from 6 Dec 1985', () => {
    // the engine's refusal for the same case names 1985-12-06 as the earliest birth date age_years allows
    expect(earliestDose({ age_years: 40, birth_date: null }, '2026-12-05')).toBe('1985-12-06');
    expect(earliestDose({ age_years: 0, birth_date: null }, '2026-12-05')).toBe('2025-12-06');
  });

  it('a stated dose may name only the year: from 1 January of the earliest birth year, as the engine refuses', () => {
    // engine-rules 14176f0 accepts a stated dose on 1985-12-05 for age 40 and refuses 1975-01-01 (probe on DACHS)
    expect(earliestStatedDose({ age_years: 40, birth_date: null }, '2026-12-05')).toBe('1985-01-01');
    expect(earliestStatedDose({ age_years: null, birth_date: '1986-03-01' }, '2026-12-05')).toBe('1986-01-01');
    expect(earliestStatedDose({ age_years: null, birth_date: null }, '2026-12-05')).toBeNull();
  });

  it('a birth date wins over the age; nothing known gives no limit', () => {
    expect(earliestDose({ age_years: 40, birth_date: '1986-03-01' }, '2026-12-05')).toBe('1986-03-01');
    expect(earliestDose({ age_years: null, birth_date: null }, '2026-12-05')).toBeNull();
  });

  it('29 February: the year before is counted as the engine add_years does (28 February)', () => {
    // 29 Feb 2028 minus 3 years is 28 Feb 2025 (not 1 March), so the earliest birth date is 1 March 2025
    expect(earliestDose({ age_years: 2, birth_date: null }, '2028-02-29')).toBe('2025-03-01');
  });
});

describe('repair round: one link per place to look up', () => {
  const cite = (quote: string, page = 38) => ({
    doc_id: 'D01',
    title: 'Schweizerischer Impfplan 2026',
    version: 'Stand Februar 2026',
    page,
    section: '3.3 a',
    quote,
    url: 'https://example.org/plan.pdf#page=38',
  });

  it('two quotes from the same page of the yellow-fever pointer give one link', () => {
    const [o] = outOfScopeItems([
      {
        vaccine: 'yellow_fever',
        words: 'Gelbfieber',
        pointer: { kind: 'travel', citations: [cite('Für Auslandreisende ...'), cite('Diese Impfempfehlungen ...')] },
      },
    ]);
    expect(o?.citations).toHaveLength(1);
  });

  it('a different page or section stays', () => {
    expect(uniqueCites([cite('a'), cite('b', 39), { ...cite('c'), section: '3.3 b' }])).toHaveLength(3);
  });
});
