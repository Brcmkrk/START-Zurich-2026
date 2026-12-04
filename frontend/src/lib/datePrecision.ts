import { PARTIAL_DATE_PATTERN, type DatePrecision } from '../features/assessment/model';
import { isIsoDate } from './date';

/**
 * Dates with explicit precision, as they appear in vaccination booklets: "20.05.2008", "05.2008", "1968" or nothing.
 * Values are partial ISO strings ("2008-05-20", "2008-05", "2008") and are never padded: a year-only date is never
 * turned into 1 January, a month-only date never into the 1st. No Date objects, so no time-zone shifts.
 */

export interface ParsedPartialDate {
  precision: DatePrecision;
  /** Partial ISO for the precision, null for an unknown date or invalid input. */
  value: string | null;
  /** The text exactly as given, kept for verification. */
  original_text: string;
  /** false = the text is not a date we can read without guessing (two-digit year, 31.02., free text). */
  valid: boolean;
}

export interface PartialDate {
  value: string | null;
  precision: DatePrecision;
}

/** Texts that explicitly mean "date unknown" (compared case-insensitively, after trimming). */
const UNKNOWN_TEXTS = new Set(['', '?', '??', '???', 'unbekannt', 'unknown', 'inconnu', 'inconnue', 'sconosciuto', 'sconosciuta']);

const MIN_YEAR = 1880;
const MAX_YEAR = 2100;

function yearOk(y: string): boolean {
  const n = Number(y);
  return n >= MIN_YEAR && n <= MAX_YEAR;
}

function monthOk(m: number): boolean {
  return m >= 1 && m <= 12;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Reads a booklet date. Day-first (Swiss and French usage); never guesses a century, day or month. */
export function parsePartialDate(text: string): ParsedPartialDate {
  const original_text = text;
  const invalid: ParsedPartialDate = { precision: 'unknown', value: null, original_text, valid: false };
  // Spaces around separators are tolerated ("20. 05. 2008"); everything else must match exactly.
  const t = text.trim().replace(/\s*([./-])\s*/g, '$1');

  if (UNKNOWN_TEXTS.has(t.toLowerCase())) return { precision: 'unknown', value: null, original_text, valid: true };

  let m = /^(\d{1,2})([./])(\d{1,2})\2(\d{4})$/.exec(t);
  if (m) {
    const iso = `${m[4]}-${pad2(Number(m[3]))}-${pad2(Number(m[1]))}`;
    return yearOk(m[4]!) && isIsoDate(iso) ? { precision: 'exact', value: iso, original_text, valid: true } : invalid;
  }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (m) {
    return yearOk(m[1]!) && isIsoDate(t) ? { precision: 'exact', value: t, original_text, valid: true } : invalid;
  }
  m = /^(\d{1,2})[./](\d{4})$/.exec(t);
  if (m) {
    const month = Number(m[1]);
    return yearOk(m[2]!) && monthOk(month)
      ? { precision: 'month', value: `${m[2]}-${pad2(month)}`, original_text, valid: true }
      : invalid;
  }
  m = /^(\d{4})-(\d{2})$/.exec(t);
  if (m) {
    return yearOk(m[1]!) && monthOk(Number(m[2])) ? { precision: 'month', value: t, original_text, valid: true } : invalid;
  }
  m = /^(\d{4})$/.exec(t);
  if (m) {
    return yearOk(t) ? { precision: 'year', value: t, original_text, valid: true } : invalid;
  }
  return invalid;
}

/** True if `value` is a well-formed partial ISO date for `precision` (null only for unknown). */
export function isValidPartialDate(value: string | null, precision: DatePrecision): boolean {
  if (precision === 'unknown') return value === null;
  if (value === null || !PARTIAL_DATE_PATTERN[precision].test(value)) return false;
  if (!yearOk(value.slice(0, 4))) return false;
  if (precision === 'exact') return isIsoDate(value);
  if (precision === 'month') return monthOk(Number(value.slice(5, 7)));
  return true;
}

/**
 * Display form used in Swiss booklets for de-CH, fr-CH and en-CH: "20.05.2008", "05.2008", "1968".
 * Unknown (or malformed) gives '': the UI shows t('datePrecision.unknownDate') instead.
 * `locale` is accepted for future locales with another order; the three supported ones share this form.
 */
export function formatPartialDate(value: string | null, precision: DatePrecision, _locale?: string): string {
  if (!isValidPartialDate(value, precision) || value === null) return '';
  if (precision === 'exact') return `${value.slice(8, 10)}.${value.slice(5, 7)}.${value.slice(0, 4)}`;
  if (precision === 'month') return `${value.slice(5, 7)}.${value.slice(0, 4)}`;
  return value;
}

/**
 * True only if every day the partial value can mean is after `isoDay` (e.g. "2027" is after 2026-12-05,
 * "2026" is not). Unknown or malformed values are never "after".
 */
export function isPartialAfter(value: string | null, precision: DatePrecision, isoDay: string): boolean {
  if (!isValidPartialDate(value, precision) || value === null) return false;
  if (precision === 'exact') return value > isoDay;
  if (precision === 'month') return value > isoDay.slice(0, 7);
  return value > isoDay.slice(0, 4);
}

/**
 * Chronological order for sorting. A less precise value sorts before more precise ones in the same period
 * ("2008" before "2008-05-20"); unknown dates sort last.
 */
export function comparePartial(a: PartialDate, b: PartialDate): number {
  const ka = isValidPartialDate(a.value, a.precision) ? a.value : null;
  const kb = isValidPartialDate(b.value, b.precision) ? b.value : null;
  if (ka === null && kb === null) return 0;
  if (ka === null) return 1;
  if (kb === null) return -1;
  return ka < kb ? -1 : ka > kb ? 1 : 0;
}
