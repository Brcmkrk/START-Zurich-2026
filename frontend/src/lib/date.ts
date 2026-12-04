/**
 * Dates are stored as ISO strings (YYYY-MM-DD) and only formatted for display. Parsing and formatting both use
 * UTC, so a date never shifts by a day because of the browser timezone.
 */

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export function isIsoDate(value: string): boolean {
  const m = ISO_DATE.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

/** Compares two ISO dates; string order is date order for YYYY-MM-DD. */
export function isAfter(a: string, b: string): boolean {
  return a > b;
}

/** Formats an ISO date for a locale, e.g. 05.12.2026 in de-CH. Returns the input unchanged if it is not ISO. */
export function formatIsoDate(value: string, locale: string, style: 'short' | 'long' = 'short'): string {
  if (!isIsoDate(value)) return value;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  const options: Intl.DateTimeFormatOptions =
    style === 'long'
      ? { timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric' }
      : { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' };
  return new Intl.DateTimeFormat(locale, options).format(date);
}
