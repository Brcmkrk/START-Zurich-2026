import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, ServiceUnavailableError, apiClient } from '../lib/api/client';

function mockFetch(impl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>) {
  const fn = vi.fn(impl);
  vi.stubGlobal('fetch', fn);
  return fn;
}

describe('apiClient', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns parsed JSON and never lets the browser cache the response', async () => {
    const fetchFn = mockFetch(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    await expect(apiClient.post('/decide', { patient: { canton: 'ZH', history: [] } })).resolves.toEqual({ ok: 1 });
    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toBe('/api/decide');
    expect(init?.cache).toBe('no-store');
    expect(init?.method).toBe('POST');
    expect((init?.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(JSON.parse(String(init?.body))).toEqual({ patient: { canton: 'ZH', history: [] } });
  });

  it('turns a network failure into ServiceUnavailableError', async () => {
    mockFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(apiClient.get('/meta')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('turns a JSON error body into ApiError with code and field', async () => {
    const body = { error: { code: 'invalid_input', message: 'canton is required', field: 'patient.canton' } };
    mockFetch(async () => new Response(JSON.stringify(body), { status: 422 }));
    const err = await apiClient.post('/decide', {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 422, code: 'invalid_input', field: 'patient.canton', message: 'canton is required' });
  });

  it('treats a proxy HTML error page (502) as service unavailable', async () => {
    mockFetch(async () => new Response('<html><body>Bad Gateway</body></html>', { status: 502 }));
    await expect(apiClient.get('/meta')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('treats an empty 200 as service unavailable instead of crashing', async () => {
    mockFetch(async () => new Response('', { status: 200 }));
    await expect(apiClient.get('/meta')).rejects.toBeInstanceOf(ServiceUnavailableError);
  });

  it('lets an abort propagate as an abort', async () => {
    mockFetch(async () => {
      throw new DOMException('aborted', 'AbortError');
    });
    const err = await apiClient.get('/meta').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DOMException);
    expect((err as DOMException).name).toBe('AbortError');
  });
});
