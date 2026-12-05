import { API_BASE, assertLocalApiBase } from '../config';
import { ApiError, ServiceUnavailableError } from './client';
import type { ApiErrorBody, ApiLang } from '../../types/api';

/**
 * Speech-to-text on the pharmacy laptop: the recording goes only to the app's own backend on localhost.
 *
 * DEPENDENCY (not yet in contracts/openapi.yaml): POST /api/voice/transcribe was introduced by Merouane's PR #33
 * for #13 (local MediaRecorder -> /api/voice/transcribe). Assumed shape, to confirm against #33 and the contract:
 *   request  multipart/form-data: audio (the recording), language (de | fr | en)
 *   response { "text": "..." }   ({ "transcript": "..." } is accepted too)
 * Until the endpoint answers, the voice panel tells the pharmacist and offers typing the sentence instead.
 */

export interface Transcript {
  text: string;
}

const UNAVAILABLE = new Set([404, 501, 502, 503, 504]);

function extensionFor(type: string): string {
  if (type.includes('ogg')) return 'ogg';
  if (type.includes('mp4') || type.includes('aac')) return 'm4a';
  if (type.includes('wav')) return 'wav';
  return 'webm';
}

export async function transcribeAudio(audio: Blob, language: ApiLang, signal?: AbortSignal): Promise<Transcript> {
  const form = new FormData();
  form.append('audio', audio, `speech.${extensionFor(audio.type)}`);
  form.append('language', language);

  assertLocalApiBase();
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/voice/transcribe`, {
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

  const data = body as { text?: unknown; transcript?: unknown } | null;
  const text = typeof data?.text === 'string' ? data.text : typeof data?.transcript === 'string' ? data.transcript : null;
  if (text === null) throw new ServiceUnavailableError();
  return { text };
}
