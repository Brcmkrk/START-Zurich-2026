import type { ApiLang, VaccineId } from '../../types/api';
import { assertLocalApiBase } from '../config';

/**
 * Local voice-call callback inbox (#88). Served on 127.0.0.1:8765 by `voice.phone_loop --callback` and proxied
 * through Vite under `/voice-desk` so all browser requests stay same-origin (CSP `connect-src 'self'`).
 *
 * When the voice loop is not running, the inbox is quietly absent (no error shown to the pharmacist).
 * Everything lives in memory only; nothing is ever written to browser storage.
 */
export const VOICE_DESK_BASE = '/voice-desk';

export interface IncomingCallPatient {
  canton?: string | null;
  age_years?: number | null;
  pregnant?: boolean | null;
  immunodeficiency?: 'none' | 'moderate' | 'severe' | null;
  immunodeficiency_present?: boolean | null;
  conditions?: string[] | null;
  vaccination_record_available?: boolean | null;
}

export interface IncomingCallQuestion {
  field: string;
  text: string;
  options: Array<{ value: unknown; label: string }>;
}

export interface IncomingCallEntry {
  id: string;
  /** Not collected today (the agent asks no name). Shown instead of "Caller" if an entry ever carries one. */
  name?: string | null;
  received_at: string;
  language: ApiLang;
  vaccines: VaccineId[];
  patient: IncomingCallPatient;
  complete: boolean;
  open_question: IncomingCallQuestion | null;
  /** Field names the pharmacist should check first on the callback (reader and model disagreed). Never words. */
  to_check?: string[];
  /** The caller asked for a person; the agent promised a callback and ended the call. */
  wants_person?: boolean;
  no_answer?: boolean;
  headline?: string | null;
  engine?: unknown;
}

export async function fetchIncomingCalls(signal?: AbortSignal): Promise<IncomingCallEntry[] | null> {
  assertLocalApiBase(VOICE_DESK_BASE);
  try {
    const res = await fetch(`${VOICE_DESK_BASE}/calls`, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
      signal: signal ?? null,
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { calls?: unknown } | null;
    if (!body || !Array.isArray(body.calls)) return null;
    return body.calls as IncomingCallEntry[];
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return null;
  }
}

export async function markCallDone(id: string): Promise<boolean> {
  assertLocalApiBase(VOICE_DESK_BASE);
  try {
    const res = await fetch(`${VOICE_DESK_BASE}/calls/done`, {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ id }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** The live call stream of the voice loop (Server-Sent Events), same-origin through the proxy. */
export const VOICE_DESK_EVENTS = `${VOICE_DESK_BASE}/events`;

/** The buttons of the voice loop's desk (`phone_loop --standby`). */
export type DeskAction = 'answer' | 'hangup' | 'confirm';

/** Presses a desk button. False when the loop did not take it (not running, no standby); never throws. */
export async function postDeskAction(name: DeskAction, body: Record<string, unknown> = {}): Promise<boolean> {
  assertLocalApiBase(VOICE_DESK_BASE);
  try {
    const res = await fetch(`${VOICE_DESK_BASE}/${name}`, {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}
