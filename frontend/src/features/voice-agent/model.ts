import type { IncomingCallEntry } from '../../lib/api/voiceDesk';

/**
 * The Voice agent view's state, rebuilt from the voice loop's event stream (voice/events.py, voice/monitor.py).
 *
 * The state lives in the voice loop, not in the browser: on every (re)connect the monitor replays the call inbox, the
 * standby state and the current call's events, and this reducer rebuilds the same picture from them. Two tabs that
 * read the same stream therefore show the same call. Memory only: nothing here is written anywhere.
 */

/** off = /voice-desk does not answer; idle = the loop runs without standby; standby / ringing = waiting for a call. */
export type DeskStatus = 'off' | 'idle' | 'standby' | 'ringing' | 'call';

export type NoteKey = 'language' | 'auto' | 'confirmed' | 'corrected' | 'hung_up' | 'guard';

export type Line =
  | { kind: 'agent'; text: string }
  | { kind: 'caller'; text: string; removed: boolean }
  | { kind: 'note'; note: NoteKey; params?: Record<string, string> };

export interface SentFact {
  field: string;
  value: unknown;
  /** reader | llm | reader+llm | operator | ... | answer | loop | pharmacy; null = not known, sent as null. */
  source: string | null;
  /** The value differs from what was sent the turn before. */
  fresh: boolean;
}

export const CELL_KEYS = ['recommended', 'pharmacy', 'coverage_today', 'coverage_2027'] as const;
export type CellKey = (typeof CELL_KEYS)[number];

export interface VerdictCell {
  value: string | null;
  rule_id: string | null;
}

export interface VerdictCard {
  vaccine: string | null;
  label: string | null;
  status: string | null;
  cells: Partial<Record<CellKey, VerdictCell>>;
  /** cell -> the value before this turn, for a verdict that changed. */
  changed: Partial<Record<CellKey, unknown>>;
}

export const TIMING_KEYS = ['stt_ms', 'reader_ms', 'llm_ms', 'engine_ms', 'operator_ms', 'tts_ms', 'first_sound_ms'] as const;
export type TimingKey = (typeof TIMING_KEYS)[number];
export type Timing = { turn: number } & Partial<Record<TimingKey, number | null>>;

export interface CallInfo {
  lang: string;
  canton: string;
  brain: string;
  mode: string;
}

export interface OperatorRequest {
  notes: string[];
  fields: Record<string, unknown>;
  error: string | null;
}

export interface EngineQuestion {
  id: string | null;
  text: string;
  options: string[];
}

export interface DeskState {
  connected: boolean;
  status: DeskStatus;
  call: CallInfo | null;
  /** The last call ended (until the next one starts). */
  ended: boolean;
  /** The ended call went into the callback queue (--callback): its answers stay in the loop's memory until ticked off. */
  queued: boolean;
  /** "Let the AI agent answer" was pressed; cleared by the next standby or call_started event. */
  answering: boolean;
  lines: Line[];
  facts: SentFact[];
  unknown: string[];
  /** field -> JSON of the value last sent, to mark what changed. */
  sent: Record<string, string>;
  /** source -> fields heard this turn. */
  heard: Record<string, Record<string, unknown>>;
  question: EngineQuestion | null;
  operator: OperatorRequest | null;
  verdicts: VerdictCard[];
  timings: Timing[];
  /** The callback queue (call inbox), as the loop holds it. */
  calls: IncomingCallEntry[];
}

export type DeskEvent = { type: string; [key: string]: unknown };

export type DeskAction =
  | { type: 'open' }
  | { type: 'offline' }
  | { type: 'event'; event: DeskEvent }
  | { type: 'answering'; on: boolean }
  | { type: 'done'; id: string };

const MAX_LINES = 500;
const MAX_TIMINGS = 200;

const NO_CALL = {
  call: null,
  answering: false,
  lines: [] as Line[],
  facts: [] as SentFact[],
  unknown: [] as string[],
  sent: {} as Record<string, string>,
  heard: {} as Record<string, Record<string, unknown>>,
  question: null,
  operator: null,
  verdicts: [] as VerdictCard[],
  timings: [] as Timing[],
};

export const OFFLINE: DeskState = { connected: false, status: 'off', ended: false, queued: false, calls: [], ...NO_CALL };

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function addLine(state: DeskState, line: Line): DeskState {
  return { ...state, lines: [...state.lines, line].slice(-MAX_LINES) };
}

/** The 'sent' facts event: rows with a known source or a changed value; the rest is listed as unknown. */
function sentFacts(state: DeskState, rawFields: unknown): DeskState {
  const fields = (Array.isArray(rawFields) ? rawFields : []).map(record).filter((f) => typeof f.field === 'string');
  const sent = { ...state.sent };
  const json = (v: unknown) => JSON.stringify(v ?? null);
  const changed = (f: Record<string, unknown>) => (f.field as string) in sent && sent[f.field as string] !== json(f.value);
  const known = (f: Record<string, unknown>) => Boolean(f.source) || changed(f);
  const unknown = fields.filter((f) => !known(f)).map((f) => f.field as string);
  const facts: SentFact[] = fields.filter(known).map((f) => ({
    field: f.field as string,
    value: f.value ?? null,
    source: str(f.source),
    fresh: changed(f),
  }));
  for (const f of fields) sent[f.field as string] = json(f.value);
  return { ...state, facts, unknown, sent };
}

function verdictCards(raw: unknown): VerdictCard[] {
  return (Array.isArray(raw) ? raw : []).map(record).map((v) => {
    const cells: Partial<Record<CellKey, VerdictCell>> = {};
    const rawCells = record(v.cells);
    for (const key of CELL_KEYS) {
      const c = record(rawCells[key]);
      cells[key] = { value: str(c.value), rule_id: str(c.rule_id) };
    }
    const changed: Partial<Record<CellKey, unknown>> = {};
    const rawChanged = record(v.changed);
    for (const key of CELL_KEYS) if (key in rawChanged) changed[key] = rawChanged[key];
    return { vaccine: str(v.vaccine), label: str(v.label), status: str(v.status), cells, changed };
  });
}

/** One event of voice/events.py or voice/standby.py onto the state. Unknown event types change nothing. */
export function applyEvent(state: DeskState, e: DeskEvent): DeskState {
  switch (e.type) {
    case 'inbox': {
      if (!Array.isArray(e.calls)) return state;
      const calls = e.calls as IncomingCallEntry[];
      // a new entry right after a call ended: that call's answers were put into the callback queue
      const known = new Set(state.calls.map((c) => c.id));
      const queued = state.queued || (state.ended && calls.some((c) => !known.has(c.id)));
      return { ...state, calls, queued };
    }
    case 'standby':
      if (state.status === 'call') return state; // a late ring report during a call: the call wins
      return { ...state, ...NO_CALL, status: e.ringing ? 'ringing' : 'standby', answering: false };
    case 'call_started':
      return {
        ...state,
        ...NO_CALL,
        status: 'call',
        ended: false,
        queued: false,
        call: { lang: str(e.lang) ?? '', canton: str(e.canton) ?? '', brain: str(e.brain) ?? '', mode: str(e.mode) ?? '' },
      };
    case 'call_ended':
      return { ...state, ...NO_CALL, status: 'idle', ended: true, queued: false };
    case 'language': {
      const lang = str(e.lang) ?? '';
      const next = state.call ? { ...state, call: { ...state.call, lang } } : state;
      return addLine(next, { kind: 'note', note: 'language', params: { lang } });
    }
    case 'assistant_said':
      return addLine(state, { kind: 'agent', text: str(e.text) ?? '' });
    case 'caller_heard':
      return addLine({ ...state, heard: {} }, { kind: 'caller', text: str(e.text) ?? '', removed: Boolean(e.removed) });
    case 'facts':
      if (e.stage === 'proposed') {
        const source = str(e.source) ?? 'loop';
        return { ...state, heard: { ...state.heard, [source]: record(e.fields) } };
      }
      return sentFacts(state, e.fields);
    case 'operator_needed':
      return {
        ...state,
        operator: {
          notes: (Array.isArray(e.notes) ? e.notes : []).map(String),
          fields: record(e.fields),
          error: str(e.error),
        },
      };
    case 'operator': {
      const action = str(e.action);
      const note: NoteKey | null =
        action === 'auto' || action === 'confirmed' || action === 'corrected' || action === 'hung_up' ? action : null;
      const fixes = Object.entries(record(e.fields))
        .map(([k, v]) => `${k} = ${showValue(v)}`)
        .join(', ');
      const next = { ...state, operator: null };
      return note ? addLine(next, { kind: 'note', note, params: { fields: fixes } }) : next;
    }
    case 'guard':
      return addLine(state, { kind: 'note', note: 'guard', params: { reason: str(e.reason) ?? '' } });
    case 'engine_question':
      return {
        ...state,
        question: {
          id: str(e.id),
          text: str(e.text) ?? '',
          options: (Array.isArray(e.options) ? e.options : []).map(String),
        },
      };
    case 'verdicts':
      // an engine_question event follows if the engine still asks
      return { ...state, question: null, verdicts: verdictCards(e.vaccines) };
    case 'latency': {
      const row: Timing = { turn: num(e.turn) ?? 0 };
      for (const k of TIMING_KEYS) row[k] = num(e[k]);
      return { ...state, timings: [...state.timings, row].slice(-MAX_TIMINGS) };
    }
    default:
      return state;
  }
}

export function deskReducer(state: DeskState, action: DeskAction): DeskState {
  switch (action.type) {
    case 'open':
      // The stream (re)connected: the monitor replays inbox, standby and the current call next.
      return { ...OFFLINE, connected: true, status: 'idle' };
    case 'offline':
      return OFFLINE;
    case 'event':
      return state.connected ? applyEvent(state, action.event) : state;
    case 'answering':
      return { ...state, answering: action.on };
    case 'done':
      return { ...state, calls: state.calls.filter((c) => c.id !== action.id) };
    default:
      return state;
  }
}

/** Events in order onto a fresh connection: what a tab opened now shows. */
export function replay(events: DeskEvent[]): DeskState {
  return events.reduce((s, event) => deskReducer(s, { type: 'event', event }), deskReducer(OFFLINE, { type: 'open' }));
}

export type DeskBadge = { kind: 'dot' } | { kind: 'count'; count: number } | null;

/** The top-bar badge: a dot while a call rings, else the number of callbacks waiting; nothing when the agent is off. */
export function deskBadge(state: DeskState): DeskBadge {
  if (!state.connected) return null;
  if (state.status === 'ringing') return { kind: 'dot' };
  return state.calls.length > 0 ? { kind: 'count', count: state.calls.length } : null;
}

/** A fact value as the monitor page shows it: ids with spaces, lists joined; null = unknown. */
export function showValue(v: unknown, labels: { unknown: string; yes: string; no: string } = DEFAULT_LABELS): string {
  if (v === null || v === undefined || (Array.isArray(v) && v.length === 0)) return labels.unknown;
  if (v === true) return labels.yes;
  if (v === false) return labels.no;
  if (Array.isArray(v)) return v.map((x) => String(x).replaceAll('_', ' ')).join(', ');
  return String(v).replaceAll('_', ' ');
}

const DEFAULT_LABELS = { unknown: 'unknown', yes: 'yes', no: 'no' };

export type Tone = 'yes' | 'cond' | 'no' | 'stop' | 'later';

const TONE: Record<string, Tone> = {
  recommended: 'yes',
  allowed: 'yes',
  covered: 'yes',
  covered_pharmacy: 'yes',
  covered_with_medical_order: 'cond',
  followup_doses_only: 'cond',
  not_recommended: 'no',
  not_covered: 'no',
  not_allowed: 'no',
  doctor_needed: 'stop',
  needs_info: 'later',
};

export function toneOfValue(value: string | null | undefined, fallback: Tone = 'cond'): Tone {
  return (value && TONE[value]) || fallback;
}
