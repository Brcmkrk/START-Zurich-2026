import { afterEach, describe, expect, it, vi } from 'vitest';
import { transcribeAudio } from '../../lib/api/voice';

describe('voice transport (#13)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('posts the in-memory recording as multipart audio to the local API route', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('/api/voice/transcribe');
      expect(init?.method).toBe('POST');
      expect(init?.credentials).toBe('same-origin');

      const form = init?.body as FormData;
      expect(form).toBeInstanceOf(FormData);
      expect(form.get('language')).toBe('de');
      expect(form.get('audio')).toBeInstanceOf(File);

      return new Response(JSON.stringify({ text: 'ZH, 70 Jahre, Grippe' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await transcribeAudio(new Blob(['fictional audio'], { type: 'audio/webm' }), 'de');

    expect(result).toEqual({ text: 'ZH, 70 Jahre, Grippe' });
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});
