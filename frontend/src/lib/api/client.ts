import { API_BASE } from '../config';
import type { ApiErrorBody } from '../../types/api';

/**
 * Thin JSON client for the FastAPI backend. It knows URLs and HTTP, nothing about medical rules.
 * Responses are never cached by the browser (cache: 'no-store'), and nothing is logged.
 */

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field: string | null;

  constructor(status: number, code: string, message: string, field: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

/** The backend could not be reached or did not answer with JSON (not running, proxy error, network down). */
export class ServiceUnavailableError extends Error {
  constructor() {
    super('The assessment service is not reachable.');
    this.name = 'ServiceUnavailableError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.body) headers['Content-Type'] = 'application/json';

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, { ...init, cache: 'no-store', credentials: 'same-origin', headers });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ServiceUnavailableError();
  }

  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null; // Not JSON, for example the dev proxy's error page.
  }

  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    if (!err) throw new ServiceUnavailableError();
    throw new ApiError(res.status, err.code, err.message, err.field ?? null);
  }
  if (body === null) throw new ServiceUnavailableError();
  return body as T;
}

export const apiClient = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { method: 'GET', signal: signal ?? null }),
  post: <T>(path: string, data: unknown, signal?: AbortSignal) =>
    request<T>(path, { method: 'POST', body: JSON.stringify(data), signal: signal ?? null }),
};
