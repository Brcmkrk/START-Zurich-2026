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

/** Booklet upload limits (configurable here). Checked before anything is read or sent. */
export const UPLOAD_LIMITS = { maxFileBytes: 10 * 1024 * 1024, maxPages: 12 } as const;

/** Image types the booklet upload accepts. */
export const ACCEPTED_IMAGE_TYPES = ['image/jpeg', 'image/png'] as const;

/** The contract's /api/booklet/read takes one image per call and no PDF, so PDF upload stays off. */
export const PDF_SUPPORTED = false;

/**
 * Demonstration assessment date for the 2027 reimbursement framework (in force from 1 January 2027). Offered as a
 * clearly labelled preset only: which rules apply on a given date is decided by the backend, never here.
 */
export const DEMO_ASSESSMENT_DATE = '2027-01-01';

/** The data the case is built on is frozen on this date (GSK data pack). */
export const DATASET_DATE = '2026-12-02';

/** Base path for the backend. Vite proxies /api to FastAPI in dev and preview (vite.config.ts). */
export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api';
