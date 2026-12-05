/**
 * The canton this pharmacy vaccinates in, kept on this device only. It is never filled into a case on its own: the
 * canton question still comes whenever a case names no canton, and this canton is offered there as one tap.
 */
const KEY = 'vaxguide.pharmacyCanton';

export function loadPharmacyCanton(): string | null {
  try {
    return localStorage.getItem(KEY) || null;
  } catch {
    return null;
  }
}

export function savePharmacyCanton(code: string | null): void {
  try {
    if (code) localStorage.setItem(KEY, code);
    else localStorage.removeItem(KEY);
  } catch {
    // private mode or storage disabled: the button is simply not offered next time
  }
}
