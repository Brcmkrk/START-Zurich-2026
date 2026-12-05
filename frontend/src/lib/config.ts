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

/**
 * Request timing for the assessment service. After slowNoticeMs the UI says the answer is taking longer than usual;
 * after timeoutMs the request is aborted and shown as timed out (no automatic retry). Measured on the client clock.
 */
export const API_TIMEOUTS = { slowNoticeMs: 30_000, timeoutMs: 60_000 } as const;

/** Base path for the backend. Vite proxies /api to FastAPI in dev and preview (vite.config.ts). */
export const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api';

/**
 * Where the booklet photos are read, for what the screen says about it. By default the university's private GPU
 * cluster (DACHS, reached by the engine through an SSH tunnel, team decision on #19); with VITE_BOOKLET_READER=local an
 * Ollama model on this device, the fallback. These i18next options then pick the "_local" wording of the booklet and
 * privacy strings. It changes only the wording; the engine's reader address is BOOKLET_BASE_URL on the backend.
 */
export const READER_CONTEXT =
  (import.meta.env.VITE_BOOKLET_READER as string | undefined) === 'local' ? { context: 'local' } : {};

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/**
 * True when the API base is an absolute URL on another machine. Patient data would then leave this device, so the
 * shell shows a visible warning (relative paths such as "/api" stay on the same origin and are fine).
 */
export function isRemoteApiBase(base: string = API_BASE): boolean {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(base)) return false;
  try {
    return !LOCAL_HOSTS.has(new URL(base).hostname.toLowerCase());
  } catch {
    return true; // an absolute base that does not parse is not known to be local
  }
}

/** Hard guard called before every fetch so patient data never leaves this device even if misconfigured. */
export function assertLocalApiBase(base: string = API_BASE): void {
  if (isRemoteApiBase(base)) {
    throw new Error(`Refusing non-local API base "${base}": patient data may not leave this device.`);
  }
}
