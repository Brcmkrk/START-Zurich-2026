/**
 * The counter's booklet rules: which read entries become doses, which owner facts the booklet may fill, and what is
 * still to ask. Made-up entries only.
 */
import { describe, expect, it } from 'vitest';
import type { BookletEntry } from '../types/api';
import { blankFacts, bookletDoses, doubtsOf, mergeDoses, noBooklet, stillMissing, withBooklet } from '../features/counter/model';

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
    expect(unread).toEqual([{ page: 2, text: 'Encepur · 30.2.26' }]);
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
    expect(unread).toEqual([{ page: 2, text: 'Pocken · 1977' }]);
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
