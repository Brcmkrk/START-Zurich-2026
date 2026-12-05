/**
 * The counter's booklet rules: which read entries become doses, which owner facts the booklet may fill, and what is
 * still to ask. Made-up entries only.
 */
import { describe, expect, it } from 'vitest';
import type { BookletEntry } from '../types/api';
import { blankFacts, bookletDoses, mergeDoses, noBooklet, stillMissing, withBooklet } from '../features/counter/model';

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
  it('a dated entry becomes an unconfirmed dose for what it counts for', () => {
    const { doses, unread } = bookletDoses([entry({ vaccine: 'tbe', counts_for: 'herpes_zoster' })], 1);
    expect(doses).toEqual([
      { vaccine: 'herpes_zoster', date: '2016-05-02', product: 'Encepur', source: 'booklet', confirmed: false },
    ]);
    expect(unread).toEqual([]);
  });

  it('a date that does not exist is listed, never sent', () => {
    const { doses, unread } = bookletDoses([entry({ date: '2026-02-30', date_raw: '30.2.26' })], 2);
    expect(doses).toEqual([]);
    expect(unread).toEqual([{ page: 2, text: 'Encepur · 30.2.26' }]);
  });

  it('an unclear date with other readings is listed with them', () => {
    const { doses, unread } = bookletDoses(
      [entry({ unclear: true, date: '2019-06-14', date_raw: '14.6.19?', alternatives: ['2019-06-11'] })],
      1,
    );
    expect(doses).toEqual([]);
    expect(unread[0]!.text).toBe('Encepur · 14.6.19? · (2019-06-14 / 2019-06-11)');
  });

  it('"other" is not sent; counts_for null means nothing the engine assesses', () => {
    expect(bookletDoses([entry({ counts_for: 'other' })], 1)).toEqual({ doses: [], unread: [] });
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
    expect(withBooklet(blankFacts(), booklet)).toMatchObject({ birth_date: '1958-03-02', canton: 'ZH' });
    const typed = { ...blankFacts(), age_years: 55, canton: 'BE' };
    expect(withBooklet(typed, booklet)).toBe(typed);
  });

  it('pages that disagree, or a date that does not exist, fill nothing', () => {
    const two = { ...noBooklet(), persons: [person('1958-03-02', 'ZH'), person('1958-03-08', 'ZH')] };
    expect(withBooklet(blankFacts(), two)).toMatchObject({ birth_date: null, canton: 'ZH' });
    const bad = { ...noBooklet(), persons: [person('1958-02-30', null)] };
    expect(withBooklet(blankFacts(), bad).birth_date).toBeNull();
  });

  it('asks for the canton and the age until one of age or birth date is known', () => {
    expect(stillMissing(['canton', 'age'], blankFacts())).toEqual(['canton', 'age']);
    expect(stillMissing(['canton', 'age'], { ...blankFacts(), birth_date: '1958-03-02' })).toEqual(['canton']);
    expect(stillMissing(['canton', 'age'], { ...blankFacts(), canton: 'ZH', age_years: 0 })).toEqual([]);
  });
});
