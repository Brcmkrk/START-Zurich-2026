/**
 * App-wide constants. No secrets here: this file ships to the browser.
 */

/** Case rule from the GSK data pack README and the contract default: 5 December 2026 is "today". */
export const REFERENCE_DATE = '2026-12-05';

/** The 26 Swiss cantons by their official two-letter codes (names come from the locale files). */
export const CANTON_CODES = [
  'AG', 'AI', 'AR', 'BE', 'BL', 'BS', 'FR', 'GE', 'GL', 'GR', 'JU', 'LU', 'NE',
  'NW', 'OW', 'SG', 'SH', 'SO', 'SZ', 'TG', 'TI', 'UR', 'VD', 'VS', 'ZG', 'ZH',
] as const;
export type CantonCode = (typeof CANTON_CODES)[number];

/** Base path for the backend. Vite proxies /api to FastAPI in dev and preview (vite.config.ts). */
export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api';
