import { describe, expect, it } from 'vitest';
import {
  comparePartial,
  formatPartialDate,
  isPartialAfter,
  isValidPartialDate,
  parsePartialDate,
} from '../lib/datePrecision';

describe('parsePartialDate', () => {
  it.each([
    ['20.05.2008', 'exact', '2008-05-20'],
    ['20.5.2008', 'exact', '2008-05-20'],
    ['1.2.1999', 'exact', '1999-02-01'],
    ['20/05/2008', 'exact', '2008-05-20'],
    ['2008-05-20', 'exact', '2008-05-20'],
    [' 20. 05. 2008 ', 'exact', '2008-05-20'],
    ['05.2008', 'month', '2008-05'],
    ['5.2008', 'month', '2008-05'],
    ['5/2008', 'month', '2008-05'],
    ['2008-05', 'month', '2008-05'],
    ['1968', 'year', '1968'],
  ] as const)('reads %s as %s %s', (text, precision, value) => {
    expect(parsePartialDate(text)).toEqual({ precision, value, original_text: text, valid: true });
  });

  it('never pads a year-only or month-only date', () => {
    expect(parsePartialDate('1977').value).toBe('1977');
    expect(parsePartialDate('1977').value).not.toBe('1977-01-01');
    expect(parsePartialDate('05.2008').value).toBe('2008-05');
  });

  it.each(['', '?', 'unbekannt', 'Unbekannt', 'inconnu', 'unknown', 'sconosciuto'])(
    'reads %j as an explicit unknown date',
    (text) => {
      expect(parsePartialDate(text)).toEqual({ precision: 'unknown', value: null, original_text: text, valid: true });
    },
  );

  it.each(['12.3.18', '31.02.2008', '13.2008', '00.2008', 'Penicillin?', '2008-13-01', '20.05/2008', '0012', '12/2008/1'])(
    'refuses to guess %j',
    (text) => {
      const parsed = parsePartialDate(text);
      expect(parsed.valid).toBe(false);
      expect(parsed.value).toBeNull();
      expect(parsed.original_text).toBe(text);
    },
  );
});

describe('formatPartialDate', () => {
  it('formats each precision the Swiss way', () => {
    expect(formatPartialDate('2008-05-20', 'exact', 'de-CH')).toBe('20.05.2008');
    expect(formatPartialDate('2008-05', 'month', 'fr-CH')).toBe('05.2008');
    expect(formatPartialDate('1968', 'year', 'en-CH')).toBe('1968');
    expect(formatPartialDate(null, 'unknown', 'de-CH')).toBe('');
  });

  it('gives nothing for a value that does not fit its precision', () => {
    expect(formatPartialDate('1968', 'exact', 'de-CH')).toBe('');
    expect(formatPartialDate('2008-02-30', 'exact', 'de-CH')).toBe('');
  });
});

describe('isValidPartialDate', () => {
  it('checks the form and the calendar for each precision', () => {
    expect(isValidPartialDate('2008-05-20', 'exact')).toBe(true);
    expect(isValidPartialDate('2008-02-30', 'exact')).toBe(false);
    expect(isValidPartialDate('2008-13', 'month')).toBe(false);
    expect(isValidPartialDate('1977', 'year')).toBe(true);
    expect(isValidPartialDate(null, 'unknown')).toBe(true);
    expect(isValidPartialDate('1977', 'unknown')).toBe(false);
  });
});

describe('isPartialAfter', () => {
  const today = '2026-12-05';
  it('is true only when every possible day is after the date', () => {
    expect(isPartialAfter('2027', 'year', today)).toBe(true);
    expect(isPartialAfter('2026', 'year', today)).toBe(false);
    expect(isPartialAfter('2027-01', 'month', today)).toBe(true);
    expect(isPartialAfter('2026-12', 'month', today)).toBe(false);
    expect(isPartialAfter('2026-12-06', 'exact', today)).toBe(true);
    expect(isPartialAfter('2026-12-05', 'exact', today)).toBe(false);
    expect(isPartialAfter(null, 'unknown', today)).toBe(false);
  });
});

describe('comparePartial', () => {
  it('sorts chronologically, less precise first within a period, unknown last', () => {
    const dates = [
      { value: null, precision: 'unknown' as const },
      { value: '2008-05-20', precision: 'exact' as const },
      { value: '2008', precision: 'year' as const },
      { value: '1977', precision: 'year' as const },
      { value: '2008-05', precision: 'month' as const },
    ];
    expect([...dates].sort(comparePartial).map((d) => d.value)).toEqual(['1977', '2008', '2008-05', '2008-05-20', null]);
  });
});
