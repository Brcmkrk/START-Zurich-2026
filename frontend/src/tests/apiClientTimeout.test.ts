/**
 * Client timeout, abort and sanitized errors (STEP 3): 60 s without an answer -> TimeoutError; the caller's abort is
 * an AbortError, never a timeout; every error carries an i18n key, never the server's text as the thing to show.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  MalformedResponseError,
  ServiceUnavailableError,
  TimeoutError,
  apiClient,
  errorMessageKey,
} from '../lib/api/client';
import { postAssessment } from '../lib/api/assessment';
import { postDecide } from '../lib/api/decide';
import { API_TIMEOUTS } from '../lib/config';
import i18n from '../i18n';
import decideSuccess from './fixtures/contract-v05/decide.success.json';

/** A fetch that never answers on its own and rejects like the browser when its signal aborts. */
function hangingFetch() {
  const fn = vi.fn(
    (_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
  );
  vi.stubGlobal('fetch', fn);
  return fn;
}

const request = { patient: { canton: 'ZH', history: [] } };

describe('client timeout and abort', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is configured at 30 s (slow notice) and 60 s (timeout)', () => {
    expect(API_TIMEOUTS).toEqual({ slowNoticeMs: 30_000, timeoutMs: 60_000 });
  });

  it('aborts after 60 s with TimeoutError, not before', async () => {
    const fetchFn = hangingFetch();
    const outcome = apiClient.post('/decide', request).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(API_TIMEOUTS.timeoutMs - 1);
    expect(fetchFn.mock.calls[0]![1]!.signal!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const err = await outcome;
    expect(err).toBeInstanceOf(TimeoutError);
    expect(fetchFn.mock.calls[0]![1]!.signal!.aborted).toBe(true);
    expect((err as TimeoutError).messageKey).toBe('apiError.timeout');
  });

  it("passes the caller's abort through as an AbortError", async () => {
    hangingFetch();
    const ac = new AbortController();
    const outcome = apiClient.post('/decide', request, ac.signal).catch((e: unknown) => e);
    ac.abort();
    const err = await outcome;
    expect(err).toBeInstanceOf(DOMException);
    expect((err as DOMException).name).toBe('AbortError');
    // The timer is gone: nothing turns into a timeout later.
    await vi.advanceTimersByTimeAsync(API_TIMEOUTS.timeoutMs);
  });

  it('does not even call fetch for an already aborted signal', async () => {
    const fetchFn = hangingFetch();
    const ac = new AbortController();
    ac.abort();
    await expect(apiClient.get('/meta', ac.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('drops an answer that arrives after the timeout', async () => {
    let resolve: ((r: Response) => void) | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => (resolve = r))), // ignores the abort on purpose
    );
    const outcome = apiClient.post('/decide', request).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(API_TIMEOUTS.timeoutMs);
    resolve!(new Response(JSON.stringify(decideSuccess), { status: 200 }));
    expect(await outcome).toBeInstanceOf(TimeoutError);
  });
});

describe('sanitized errors and response validation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('gives every error class an i18n key that exists in all three languages', () => {
    const errors = [
      new ApiError(422, 'invalid_input', "Unknown canton code 'ZX'.", 'patient.canton'),
      new ApiError(500, 'internal', 'Traceback (most recent call last): ...'),
      new ServiceUnavailableError(),
      new TimeoutError(60_000),
      new MalformedResponseError(),
    ];
    expect(errors.map(errorMessageKey)).toEqual([
      'apiError.invalidInput',
      'apiError.server',
      'apiError.unavailable',
      'apiError.timeout',
      'apiError.malformed',
    ]);
    for (const key of errors.map(errorMessageKey)) {
      for (const lng of ['de-CH', 'fr-CH', 'en-CH']) expect(i18n.exists(key, { lng }), `${key} ${lng}`).toBe(true);
    }
    expect(errorMessageKey(new Error('boom'))).toBe('apiError.server');
  });

  it("keeps the server's text out of the key: a 422 carries code, field and key", async () => {
    const body = { error: { code: 'invalid_input', message: 'This prototype evaluates the case date 2026-12-05 only.', field: 'today' } };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 422 })));
    const err = (await apiClient.post('/decide', request).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 422, code: 'invalid_input', field: 'today', messageKey: 'apiError.invalidInput' });
    expect(err.messageKey).not.toContain('2026-12-05');
  });

  it('a 5xx with an HTML page is "unavailable", never its body', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<pre>Traceback ...</pre>', { status: 500 })));
    const err = await apiClient.post('/decide', request).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableError);
  });

  it('postAssessment validates the answer: a valid Decision passes, anything else is MalformedResponseError', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(decideSuccess), { status: 200 })));
    const ok = await postAssessment(request, new AbortController().signal);
    expect(ok.decision_id).toBe(decideSuccess.decision_id);

    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ decision_id: 'x', vaccines: 'none' }), { status: 200 })));
    await expect(postAssessment(request, new AbortController().signal)).rejects.toBeInstanceOf(MalformedResponseError);
    await expect(postDecide(request)).rejects.toBeInstanceOf(MalformedResponseError);
  });

  it('postAssessment sends the request once, with no-store and the abort signal', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify(decideSuccess), { status: 200 }));
    vi.stubGlobal('fetch', fetchFn);
    await postAssessment(request, new AbortController().signal);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/decide');
    expect(init.cache).toBe('no-store');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });
});
