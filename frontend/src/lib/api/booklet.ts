import { API_BASE } from '../config';
import { ApiError, ServiceUnavailableError } from './client';
import type { ApiErrorBody, ApiLang } from '../../types/api';

/**
 * POST /api/booklet/read from the contract (contracts/openapi.yaml on task/contract): one booklet photo in,
 * candidate entries out. The pharmacist confirms unclear entries before anything reaches /api/decide.
 * The image is sent once and never stored by the frontend.
 *
 * BookletEntry and BookletRead mirror the contract schemas; they can move to src/types/api.ts.
 */

export interface BookletCrop {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BookletEntry {
  id: string;
  vaccine: string | null;
  section_heading: string;
  date: string | null;
  date_raw: string;
  product: string | null;
  lot: string | null;
  /** Sticker EXP, never a vaccination date. */
  expiry_raw: string | null;
  confidence: number;
  unclear: boolean;
  unclear_reason: string | null;
  /** Other readings of an unclear date (ISO). */
  alternatives: string[];
  crop?: BookletCrop;
}

export interface BookletRead {
  booklet_id: string;
  entries: BookletEntry[];
}

/** Status codes that mean "the reader is not available here" rather than "your input is wrong". */
const UNAVAILABLE = new Set([404, 501, 502, 503, 504]);

export async function readBooklet(image: File, language: ApiLang, signal?: AbortSignal): Promise<BookletRead> {
  const form = new FormData();
  form.append('image', image);
  form.append('language', language);

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/booklet/read`, {
      method: 'POST',
      body: form,
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: signal ?? null,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ServiceUnavailableError();
  }

  let body: unknown = null;
  try {
    const text = await res.text();
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }

  if (!res.ok) {
    if (UNAVAILABLE.has(res.status)) throw new ServiceUnavailableError();
    const err = (body as ApiErrorBody | null)?.error;
    if (!err) throw new ServiceUnavailableError();
    throw new ApiError(res.status, err.code, err.message, err.field ?? null);
  }
  if (!body || !Array.isArray((body as BookletRead).entries)) throw new ServiceUnavailableError();
  return body as BookletRead;
}
