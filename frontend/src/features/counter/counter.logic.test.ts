import { describe, expect, it } from 'vitest';
import type { Citation, Decision, Dose, VaccineDecision, Verdict } from '../../types/api';
import { keepPunct } from './format';
import { applyAnswer, blankFacts, diffCells, groupCitations, patientBody, ready, signature, toneOf } from './model';
import type { Facts } from './model';

const bookletDose = (vaccine: Dose['vaccine'], date: string): Dose => ({
  vaccine,
  date,
  source: 'booklet',
  confirmed: false,
});

const factsWithHistory = (): Facts => ({
  ...blankFacts(),
  canton: 'ZH',
  history: [
    bookletDose('influenza', '2025-11-03'),
    bookletDose('covid19', '2025-11-10'),
    bookletDose('tbe', '2026-03-16'),
  ],
});

describe('applyAnswer', () => {
  it('sets a plain fact on a new object without mutating the input', () => {
    const facts = factsWithHistory();
    const result = applyAnswer(facts, 'canton', 'BE');

    expect(result).not.toBe(facts);
    expect(result).toStrictEqual({ ...factsWithHistory(), canton: 'BE' });
    expect(facts).toStrictEqual(factsWithHistory());
  });

  it('removes only the rejected history entry', () => {
    const facts = factsWithHistory();
    const result = applyAnswer(facts, 'history[1].confirmed', false);

    expect(result).toStrictEqual({
      ...factsWithHistory(),
      history: [bookletDose('influenza', '2025-11-03'), bookletDose('tbe', '2026-03-16')],
    });
    expect(facts).toStrictEqual(factsWithHistory());
  });

  it('confirms only the selected entry and preserves its other fields', () => {
    const facts = factsWithHistory();
    const expected = factsWithHistory();
    expected.history[1] = {
      ...bookletDose('covid19', '2025-11-10'),
      confirmed: true,
    };

    expect(applyAnswer(facts, 'history[1].confirmed', true)).toStrictEqual(expected);
    expect(facts).toStrictEqual(factsWithHistory());
  });

  it('sets the selected date and confirms that entry', () => {
    const facts = factsWithHistory();
    const expected = factsWithHistory();
    expected.history[1] = {
      ...bookletDose('covid19', '2025-11-12'),
      confirmed: true,
    };

    expect(applyAnswer(facts, 'history[1].date', '2025-11-12')).toStrictEqual(expected);
    expect(facts).toStrictEqual(factsWithHistory());
  });

  it('reads the full index in a history field with two digits', () => {
    const dose = bookletDose('tbe', '2026-03-16');
    const facts = {
      ...blankFacts(),
      history: Array.from({ length: 11 }, () => ({ ...dose })),
    };
    const result = applyAnswer(facts, 'history[10].confirmed', true);

    expect(result.history).toStrictEqual([...Array<Dose>(10).fill(dose), { ...dose, confirmed: true }]);
  });
});

describe('patientBody', () => {
  it('omits null facts and keeps known facts', () => {
    const facts = { ...factsWithHistory(), age_years: 67 };

    expect(patientBody(facts)).toStrictEqual({
      canton: 'ZH',
      age_years: 67,
      history: facts.history,
    });
  });

  it('omits an explicitly undefined fact at runtime', () => {
    const facts = factsWithHistory();
    const input = { ...facts, pregnant: undefined } as unknown as Facts;

    expect(patientBody(input)).toStrictEqual({
      canton: 'ZH',
      history: facts.history,
    });
  });

  it('keeps false and zero as known values', () => {
    const facts = { ...factsWithHistory(), age_years: 0, pregnant: false };

    expect(patientBody(facts)).toStrictEqual({
      canton: 'ZH',
      age_years: 0,
      pregnant: false,
      history: facts.history,
    });
  });
});

describe('ready', () => {
  it.each<[string, Partial<Facts>, boolean]>([
    ['no facts', {}, false],
    ['canton alone', { canton: 'ZH' }, false],
    ['age without canton', { age_years: 42 }, false],
    ['birth date without canton', { birth_date: '1984-05-04' }, false],
    ['canton and age', { canton: 'ZH', age_years: 42 }, true],
    ['canton and birth date', { canton: 'ZH', birth_date: '1984-05-04' }, true],
    ['canton and age zero', { canton: 'ZH', age_years: 0 }, true],
  ])('checks readiness with %s', (_label, facts, expected) => {
    expect(ready({ ...blankFacts(), ...facts })).toBe(expected);
  });
});

const verdict = (value: string): Verdict => ({
  value,
  rule_id: 'fixture',
  reason: 'Fixture reason',
  citations: [],
});

const influenza: VaccineDecision = {
  vaccine: 'influenza',
  status: 'due_now',
  recommended: verdict('recommended'),
  pharmacy: verdict('allowed'),
  coverage: {
    today: verdict('not_covered'),
    from_2027_01_01: verdict('covered_pharmacy'),
  },
  calculation: [],
};

const tbe: VaccineDecision = {
  vaccine: 'tbe',
  status: 'info_missing',
  recommended: verdict('needs_info'),
  pharmacy: verdict('doctor_needed'),
  coverage: {
    today: verdict('covered_with_medical_order'),
    from_2027_01_01: verdict('not_covered'),
  },
  calculation: [],
};

const decision = (...vaccines: VaccineDecision[]): Decision => ({
  decision_id: 'counter-fixture',
  today: '2026-12-05',
  language: 'en',
  rules_version: 'fixture',
  vaccines,
});

describe('signature', () => {
  it('maps every vaccine and row to its verdict value', () => {
    expect(signature(decision(influenza, tbe))).toStrictEqual(
      new Map([
        ['influenza.recommended', 'recommended'],
        ['influenza.pharmacy', 'allowed'],
        ['influenza.coverage.today', 'not_covered'],
        ['influenza.coverage.from_2027_01_01', 'covered_pharmacy'],
        ['tbe.recommended', 'needs_info'],
        ['tbe.pharmacy', 'doctor_needed'],
        ['tbe.coverage.today', 'covered_with_medical_order'],
        ['tbe.coverage.from_2027_01_01', 'not_covered'],
      ]),
    );
  });

  it('omits an absent optional coverage cell without dropping the other rows', () => {
    const partial = {
      ...influenza,
      coverage: { from_2027_01_01: verdict('covered_pharmacy') },
    };

    expect(signature(decision(partial))).toStrictEqual(
      new Map([
        ['influenza.recommended', 'recommended'],
        ['influenza.pharmacy', 'allowed'],
        ['influenza.coverage.from_2027_01_01', 'covered_pharmacy'],
      ]),
    );
  });
});

describe('diffCells', () => {
  it('returns exactly the shared cells whose values change', () => {
    const revised = { ...influenza, pharmacy: verdict('doctor_needed') };

    expect(diffCells(decision(influenza, tbe), decision(revised, tbe))).toStrictEqual(new Set(['influenza.pharmacy']));
  });

  // By design the diff covers cells present on both sides: a new cell is counted as "added" in the receipt, not
  // flashed as changed (model.ts, diffCells doc comment).
  it('compares only cells present in both decisions', () => {
    const before = {
      ...influenza,
      coverage: { today: verdict('not_covered') },
    };
    const after = {
      ...influenza,
      pharmacy: verdict('doctor_needed'),
      coverage: { from_2027_01_01: verdict('covered_pharmacy') },
    };

    expect(diffCells(decision(before), decision(after))).toStrictEqual(new Set(['influenza.pharmacy']));
  });

  it('ignores a change in verdict metadata and vaccine order when values agree', () => {
    const revised = {
      ...influenza,
      recommended: { ...influenza.recommended, reason: 'Updated wording' },
    };

    expect(diffCells(decision(influenza, tbe), decision(tbe, revised))).toStrictEqual(new Set());
  });
});

describe('toneOf', () => {
  it.each([
    ['recommended', 'yes'],
    ['allowed', 'yes'],
    ['covered_pharmacy', 'yes'],
    ['same_visit_ok', 'yes'],
    ['needs_info', 'open'],
    ['doctor_needed', 'stop'],
    ['not_recommended', 'no'],
    ['not_covered', 'no'],
    ['covered_with_medical_order', 'cond'],
    ['followup_doses_only', 'cond'],
    ['optional_on_request', 'later'],
    ['due_later', 'later'],
  ])('maps %s to %s', (value, tone) => {
    expect(toneOf(value)).toBe(tone);
  });

  it.each(['future_verdict', ''])('accepts the unknown value %j without throwing', (value) => {
    expect(() => toneOf(value)).not.toThrow();
  });
});

const citation = (doc_id: string, page: number | null): Citation => ({
  doc_id,
  page,
  title: 'Fixture document',
  version: '2026',
  quote: 'Fixture text',
});

describe('groupCitations', () => {
  it('groups by document ID and formats unique pages in numeric order', () => {
    const schedule = [citation('schedule', 16), citation('schedule', 15), citation('schedule', 16)];
    const coverage = [citation('coverage', 11), citation('coverage', 2), citation('coverage', 3)];
    const groups = groupCitations([...schedule.slice(0, 1), ...coverage, ...schedule.slice(1)]);

    expect(groups).toHaveLength(2);
    expect(groups).toEqual(
      expect.arrayContaining([
        { key: 'schedule', doc: 'schedule', pages: '15–16', cites: schedule },
        {
          key: 'coverage',
          doc: 'coverage',
          pages: '2, 3, 11',
          cites: coverage,
        },
      ]),
    );
  });

  it('keeps a document with no page number and gives it an empty page label', () => {
    const unpaged = citation('notice', null);

    expect(groupCitations([unpaged])).toStrictEqual([{ key: 'notice', doc: 'notice', pages: '', cites: [unpaged] }]);
  });
});

describe('keepPunct', () => {
  it.each([
    ['Ensemble ?', 'Ensemble\u202f?'],
    ['Attention !', 'Attention\u202f!'],
    ['Note : suite', 'Note\u202f: suite'],
    ['Oui ; ensuite', 'Oui\u202f; ensuite'],
    ['« Ensemble »', '«\u202fEnsemble\u202f»'],
  ])('formats French punctuation in %j', (input, expected) => {
    expect(keepPunct(input)).toBe(expected);
  });

  it.each(['Zusammen? Ja!', 'Together? Yes!', 'Ensemble demain'])('leaves %j unchanged', (input) => {
    expect(keepPunct(input)).toBe(input);
  });

  it('preserves existing narrow no-break spaces when it formats a mixed string', () => {
    expect(keepPunct('«\u202fEnsemble ? »')).toBe('«\u202fEnsemble\u202f?\u202f»');
  });
});

describe('conditions question answers', () => {
  it('adds the chosen code to the conditions already known, and "none" keeps them', () => {
    const base = { ...blankFacts(), conditions: ['diabetes_organ'] };
    expect(applyAnswer(base, 'conditions', 'asthma').conditions).toEqual(['diabetes_organ', 'asthma']);
    expect(applyAnswer(base, 'conditions', 'none').conditions).toEqual(['diabetes_organ']);
    expect(applyAnswer(blankFacts(), 'conditions', 'none').conditions).toEqual([]);
    expect(applyAnswer(blankFacts(), 'conditions', 'copd').conditions).toEqual(['copd']);
  });
});
