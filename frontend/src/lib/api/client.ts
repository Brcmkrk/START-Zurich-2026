import { API_BASE, API_TIMEOUTS, assertLocalApiBase } from '../config';
import type { ApiErrorBody } from '../../types/api';

/**
 * Thin JSON client for the FastAPI backend. It knows URLs and HTTP, nothing about medical rules.
 * Responses are never cached by the browser (cache: 'no-store'), and nothing is logged.
 *
 * Every error class carries `messageKey`, an i18n key (namespace apiError). The UI shows that key's text only,
 * never the server's own message or a stack trace.
 */

export type ApiErrorKey =
  | 'apiError.invalidInput'
  | 'apiError.server'
  | 'apiError.unavailable'
  | 'apiError.timeout'
  | 'apiError.malformed';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly field: string | null;
  /** i18n key for the UI. */
  readonly messageKey: ApiErrorKey;
  /**
   * The server's own text (English, technical). Diagnostic only: never render it and never log it.
   * `message` still holds the same text for STEP 2 code that has not moved to messageKey yet.
   */
  readonly serverMessage: string;

  constructor(status: number, code: string, message: string, field: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.field = field;
    this.serverMessage = message;
    this.messageKey = status === 422 || code === 'invalid_input' ? 'apiError.invalidInput' : 'apiError.server';
  }
}

/** The backend could not be reached or did not answer with JSON (not running, proxy error, network down). */
export class ServiceUnavailableError extends Error {
  readonly messageKey: ApiErrorKey = 'apiError.unavailable';
  constructor() {
    super('The assessment service is not reachable.');
    this.name = 'ServiceUnavailableError';
  }
}

/** No answer within the configured time (API_TIMEOUTS.timeoutMs). The request was aborted; nothing is retried. */
export class TimeoutError extends Error {
  readonly messageKey: ApiErrorKey = 'apiError.timeout';
  readonly timeoutMs: number;
  constructor(timeoutMs: number) {
    super('apiError.timeout');
    this.name = 'TimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

/** The answer was JSON but not in the contract's shape. Nothing from it is shown. */
export class MalformedResponseError extends Error {
  readonly messageKey: ApiErrorKey = 'apiError.malformed';
  constructor() {
    super('apiError.malformed');
    this.name = 'MalformedResponseError';
  }
}

/** The i18n key to show for any error from this client (or a generic one for anything else). */
export function errorMessageKey(err: unknown): ApiErrorKey {
  if (err instanceof ApiError || err instanceof ServiceUnavailableError || err instanceof TimeoutError || err instanceof MalformedResponseError) {
    return err.messageKey;
  }
  return 'apiError.server';
}

export function isAbortError(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

export interface RequestOptions<T> {
  /** Caller's signal (cancel, clear, unmount). Aborting it rejects with the AbortError, never a TimeoutError. */
  signal?: AbortSignal | undefined;
  /** Milliseconds until the request is aborted with TimeoutError. Default API_TIMEOUTS.timeoutMs; null = none. */
  timeoutMs?: number | null | undefined;
  /** Response validation hook: return the typed value or throw (MalformedResponseError). */
  validate?: ((body: unknown) => T) | undefined;
}

function abortError(): DOMException {
  return new DOMException('The request was aborted.', 'AbortError');
}

async function request<T>(path: string, init: RequestInit, options: RequestOptions<T> = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (init.body) headers['Content-Type'] = 'application/json';

  const outer = options.signal ?? null;
  if (outer?.aborted) throw abortError();
  const timeoutMs = options.timeoutMs === undefined ? API_TIMEOUTS.timeoutMs : options.timeoutMs;

  // One internal controller, aborted by the caller's signal or by the timer (AbortSignal.any is not everywhere yet).
  const controller = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => controller.abort();
  outer?.addEventListener('abort', onOuterAbort, { once: true });
  const timer =
    timeoutMs !== null
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  // After an abort, whatever fetch or the body reader throws is replaced by the reason we know.
  const settleAbort = (err: unknown): never => {
    if (timedOut) throw new TimeoutError(timeoutMs ?? 0);
    if (outer?.aborted || isAbortError(err)) throw abortError();
    throw err;
  };

  try {
    assertLocalApiBase();
    let res: Response;
    try {
      res = await fetch(`${API_BASE}${path}`, {
        ...init,
        cache: 'no-store',
        credentials: 'same-origin',
        headers,
        signal: controller.signal,
      });
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) settleAbort(err);
      throw new ServiceUnavailableError();
    }

    let text: string;
    try {
      text = await res.text();
    } catch (err) {
      if (controller.signal.aborted || isAbortError(err)) settleAbort(err);
      throw new ServiceUnavailableError();
    }
    if (controller.signal.aborted) settleAbort(null);

    let body: unknown = null;
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null; // Not JSON, for example the dev proxy's error page.
    }

    if (!res.ok) {
      const err = parseErrorBody(body);
      if (!err) throw new ServiceUnavailableError();
      throw new ApiError(res.status, err.code, err.message, err.field ?? null);
    }
    if (body === null) throw new ServiceUnavailableError();
    return options.validate ? options.validate(body) : (body as T);
  } finally {
    if (timer !== null) clearTimeout(timer);
    outer?.removeEventListener('abort', onOuterAbort);
  }
}

/** The contract's Error body, or null when the body is something else (an HTML error page, an empty answer). */
function parseErrorBody(body: unknown): ApiErrorBody['error'] | null {
  if (typeof body !== 'object' || body === null) return null;
  const err = (body as { error?: unknown }).error;
  if (typeof err !== 'object' || err === null) return null;
  const { code, message, field } = err as Record<string, unknown>;
  if (typeof code !== 'string') return null;
  return {
    code,
    message: typeof message === 'string' ? message : '',
    field: typeof field === 'string' ? field : null,
  };
}

export const apiClient = {
  get: <T>(path: string, signal?: AbortSignal, options: Omit<RequestOptions<T>, 'signal'> = {}) =>
    request<T>(path, { method: 'GET' }, { ...options, signal }),
  post: <T>(path: string, data: unknown, signal?: AbortSignal, options: Omit<RequestOptions<T>, 'signal'> = {}) =>
    request<T>(path, { method: 'POST', body: JSON.stringify(data) }, { ...options, signal }),
};
