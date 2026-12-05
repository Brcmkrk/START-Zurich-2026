/**
 * Age in completed years from calendar dates. Works on the integer parts of ISO dates (no Date objects), so the
 * browser's time zone can never shift a birthday. This is arithmetic only, not a medical rule.
 */

interface Ymd {
  y: number;
  m: number;
  d: number;
}

function parts(iso: string): Ymd | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/**
 * Completed years on `onIso` for someone born on `birthIso`; NaN if either date is malformed.
 * Convention: a 29 February birthday counts on 1 March in non-leap years.
 */
export function completedYears(birthIso: string, onIso: string): number {
  const b = parts(birthIso);
  const o = parts(onIso);
  if (!b || !o) return Number.NaN;
  let bm = b.m;
  let bd = b.d;
  if (bm === 2 && bd === 29 && !isLeap(o.y)) {
    bm = 3;
    bd = 1;
  }
  let years = o.y - b.y;
  if (o.m < bm || (o.m === bm && o.d < bd)) years -= 1;
  return years;
}

/** True if the stated age in completed years fits the birth date on `onIso`. */
export function ageMatches(birthIso: string, ageYears: number | string, onIso: string): boolean {
  const stated = typeof ageYears === 'number' ? ageYears : Number(String(ageYears).trim());
  if (!Number.isInteger(stated)) return false;
  const computed = completedYears(birthIso, onIso);
  return Number.isFinite(computed) && computed === stated;
}
