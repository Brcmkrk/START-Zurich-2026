import { afterEach, describe, expect, it } from 'vitest';
import { formatIsoDate, isAfter, isIsoDate } from '../lib/date';

describe('isIsoDate', () => {
  it('accepts real calendar dates', () => {
    expect(isIsoDate('2026-12-05')).toBe(true);
    expect(isIsoDate('2024-02-29')).toBe(true); // leap year
    expect(isIsoDate('2000-02-29')).toBe(true);
  });

  it('rejects impossible dates', () => {
    expect(isIsoDate('2026-02-30')).toBe(false);
    expect(isIsoDate('2025-02-29')).toBe(false);
    expect(isIsoDate('1900-02-29')).toBe(false);
    expect(isIsoDate('2026-13-01')).toBe(false);
    expect(isIsoDate('2026-00-10')).toBe(false);
    expect(isIsoDate('2026-04-31')).toBe(false);
  });

  it('rejects other shapes', () => {
    for (const value of ['', '05.12.2026', '2026-1-5', '2026/12/05', '2026-12-05T00:00:00Z', ' 2026-12-05', '20261205', '2026']) {
      expect(isIsoDate(value), value).toBe(false);
    }
  });
});

describe('isAfter', () => {
  it('compares ISO dates', () => {
    expect(isAfter('2026-12-06', '2026-12-05')).toBe(true);
    expect(isAfter('2026-12-05', '2026-12-05')).toBe(false);
    expect(isAfter('2025-12-31', '2026-01-01')).toBe(false);
  });
});

describe('formatIsoDate', () => {
  const originalTz = process.env.TZ;
  afterEach(() => {
    if (originalTz === undefined) delete process.env.TZ;
    else process.env.TZ = originalTz;
  });

  it('formats per locale', () => {
    expect(formatIsoDate('2026-12-05', 'de-CH')).toBe('05.12.2026');
    expect(formatIsoDate('2026-12-05', 'fr-CH')).toBe('05.12.2026');
    expect(formatIsoDate('2026-12-05', 'en-CH')).toBe('05.12.2026');
    expect(formatIsoDate('2026-12-05', 'de-CH', 'long')).toBe('5. Dezember 2026');
    expect(formatIsoDate('2026-12-05', 'fr-CH', 'long')).toBe('5 décembre 2026');
    expect(formatIsoDate('2026-12-05', 'en-CH', 'long')).toBe('5 December 2026');
  });

  it('never shifts the day, whatever the timezone', () => {
    for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/Los_Angeles', 'Asia/Tokyo', 'Europe/Zurich', 'UTC']) {
      process.env.TZ = tz;
      expect(formatIsoDate('2026-12-05', 'de-CH'), tz).toBe('05.12.2026');
      expect(formatIsoDate('2027-01-01', 'de-CH'), tz).toBe('01.01.2027');
      expect(formatIsoDate('1971-03-14', 'fr-CH', 'long'), tz).toBe('14 mars 1971');
    }
  });

  it('returns non-ISO input unchanged', () => {
    expect(formatIsoDate('4/1.19', 'de-CH')).toBe('4/1.19');
    expect(formatIsoDate('', 'de-CH')).toBe('');
  });
});
