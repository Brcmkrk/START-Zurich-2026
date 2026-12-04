/**
 * The only browser storage this app uses. Patient data, uploads and results never go to localStorage,
 * sessionStorage, IndexedDB, the URL or any cache: they live in React state only and vanish with the tab.
 * Only keys on this allow-list can be stored, so a later change cannot persist patient data by accident.
 */

const ALLOWED_KEYS = ['vaxguide.language'] as const;
export type PreferenceKey = (typeof ALLOWED_KEYS)[number];

function isAllowed(key: string): key is PreferenceKey {
  return (ALLOWED_KEYS as readonly string[]).includes(key);
}

export function readPreference(key: PreferenceKey): string | null {
  if (!isAllowed(key)) return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null; // Private mode or blocked storage: fall back to defaults.
  }
}

export function writePreference(key: PreferenceKey, value: string): void {
  if (!isAllowed(key)) {
    throw new Error(`Refusing to store "${String(key)}": only non-sensitive preferences may be stored.`);
  }
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the preference is simply not remembered.
  }
}

export const PREFERENCE_KEYS = ALLOWED_KEYS;
