import { describe, expect, it } from 'vitest';
import { ageMatches, completedYears } from '../lib/age';

describe('completedYears', () => {
  it('counts completed years on calendar dates', () => {
    expect(completedYears('1971-02-02', '2026-12-05')).toBe(55);
    expect(completedYears('1971-12-05', '2026-12-05')).toBe(55);
    expect(completedYears('1971-12-06', '2026-12-05')).toBe(54);
    expect(completedYears('2026-12-05', '2026-12-05')).toBe(0);
  });

  it('counts a 29 February birthday on 1 March in non-leap years', () => {
    expect(completedYears('2000-02-29', '2027-02-28')).toBe(26);
    expect(completedYears('2000-02-29', '2027-03-01')).toBe(27);
    expect(completedYears('2000-02-29', '2028-02-29')).toBe(28);
  });

  it('is NaN for malformed dates', () => {
    expect(completedYears('02.02.1971', '2026-12-05')).toBeNaN();
  });

  it('does not depend on the time zone', () => {
    const tz = process.env.TZ;
    process.env.TZ = 'Pacific/Kiritimati';
    try {
      expect(completedYears('1971-12-05', '2026-12-05')).toBe(55);
    } finally {
      process.env.TZ = tz;
    }
  });
});

describe('ageMatches', () => {
  it('compares the stated age with the birth date on the assessment date', () => {
    expect(ageMatches('1971-02-02', 55, '2026-12-05')).toBe(true);
    expect(ageMatches('1971-02-02', '55', '2026-12-05')).toBe(true);
    expect(ageMatches('1971-02-02', '56', '2026-12-05')).toBe(false);
    expect(ageMatches('1971-02-02', 'abc', '2026-12-05')).toBe(false);
    expect(ageMatches('1971-02-02', 55, '2027-02-02')).toBe(false);
  });
});
