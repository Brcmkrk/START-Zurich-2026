/**
 * Voice agent view (#95): the event reducer, the top-bar badge, the "agent off" state, and two tabs that show the same
 * live state because both read it from the voice loop (a fake of voice/monitor.py's Hub below).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../app/App';
import { AppProviders } from '../app/providers';
import i18n, { setLocale } from '../i18n';
import { deskBadge, deskReducer, OFFLINE, replay, type DeskEvent } from '../features/voice-agent/model';
import { VoiceAgentPage } from '../features/voice-agent/VoiceAgentPage';
import { VoiceDeskProvider, type DeskConnect, type DeskStream } from '../features/voice-agent/VoiceDeskProvider';
import { VoiceNavBadge } from '../features/voice-agent/VoiceNavBadge';
import type { IncomingCallEntry } from '../lib/api/voiceDesk';
import '../features/counter/strings';
import decideSuccess from './fixtures/contract-v05/decide.success.json';

const t = (key: string, o?: Record<string, unknown>) => i18n.t(key, o);
const tc = (key: string, o?: Record<string, unknown>) => i18n.t(key, { ns: 'counter', ...o });

// ---- fictional data -------------------------------------------------------------------------------------------
const ENTRY: IncomingCallEntry = {
  id: 'a1b2c3d4',
  received_at: '2026-12-05T15:40:12',
  language: 'en',
  vaccines: ['herpes_zoster'],
  patient: { canton: 'ZH', age_years: 55, immunodeficiency: 'none' },
  complete: true,
  open_question: null,
  headline: 'Shingles: not recommended',
};

const CALL: DeskEvent[] = [
  { type: 'call_started', lang: 'en', canton: 'ZH', brain: 'llm', mode: 'text', turn: 0, t: 0 },
  { type: 'assistant_said', text: 'Hello, this is the pharmacy pre-check.', turn: 0, t: 1 },
  { type: 'caller_heard', text: 'I am 55 and want the shingles shot.', removed: false, stt_ms: null, turn: 1, t: 2 },
  { type: 'facts', stage: 'proposed', source: 'reader', fields: { age_years: 55, vaccines: ['herpes_zoster'] }, turn: 1, t: 3 },
  {
    type: 'facts',
    stage: 'sent',
    fields: [
      { field: 'vaccines', value: ['herpes_zoster'], source: 'reader' },
      { field: 'canton', value: 'ZH', source: 'pharmacy' },
      { field: 'age_years', value: 55, source: 'reader+llm' },
      { field: 'pregnant', value: null, source: null },
    ],
    turn: 1,
    t: 4,
  },
  {
    type: 'verdicts',
    headline: 'x',
    flipped: false,
    vaccines: [
      {
        vaccine: 'herpes_zoster',
        label: 'Shingles (herpes zoster)',
        status: 'not_recommended',
        cells: {
          recommended: { value: 'not_recommended', rule_id: 'hz.rec.age65' },
          pharmacy: { value: 'allowed', rule_id: 'canton.ZH.herpes_zoster' },
          coverage_today: { value: 'not_covered', rule_id: 'okp.no_indication' },
          coverage_2027: { value: 'not_covered', rule_id: 'okp.no_indication' },
        },
        changed: {},
      },
    ],
    turn: 1,
    t: 5,
  },
  { type: 'engine_question', id: 'immunodeficiency', text: 'Do you have a weakened immune system?', options: ['No', 'Yes'], turn: 1, t: 6 },
  { type: 'assistant_said', text: 'Do you have a weakened immune system?', turn: 1, t: 7 },
  { type: 'latency', stt_ms: null, reader_ms: 12, llm_ms: 800, engine_ms: 30, operator_ms: 0, tts_ms: null, first_sound_ms: 900, turn: 1, t: 8 },
];

const OPERATOR: DeskEvent = {
  type: 'operator_needed',
  notes: ['The reader and the LLM disagree on immunodeficiency.'],
  fields: { immunodeficiency: 'moderate' },
  error: null,
};

// ---- a fake of voice/monitor.py: the state lives here, every stream gets a replay on connect -------------------
class FakeLoop {
  up = true;
  events: DeskEvent[] = [];
  idle: DeskEvent | null = null;
  calls: IncomingCallEntry[] = [];
  clients = new Set<FakeStream>();
  opened = 0;

  publish(e: DeskEvent) {
    if (e.type === 'standby') this.idle = e;
    else if (e.type === 'call_started') [this.idle, this.events] = [null, [e]];
    else if (e.type === 'call_ended') this.events = [];
    else if (e.type !== 'inbox') this.events.push(e);
    for (const c of this.clients) c.send(e);
  }
  addCall(entry: IncomingCallEntry) {
    this.calls = [...this.calls, entry];
    this.publish({ type: 'inbox', calls: this.calls });
  }
  done(id: string) {
    this.calls = this.calls.filter((c) => c.id !== id);
    this.publish({ type: 'inbox', calls: this.calls });
  }
  stop() {
    this.up = false;
    for (const c of [...this.clients]) c.drop();
  }
  connect: DeskConnect = () => {
    const s = new FakeStream(this);
    this.opened += 1;
    queueMicrotask(() => s.start());
    return s;
  };
}

class FakeStream implements DeskStream {
  readyState = 0;
  onopen: DeskStream['onopen'] = null;
  onmessage: DeskStream['onmessage'] = null;
  onerror: DeskStream['onerror'] = null;
  constructor(private loop: FakeLoop) {}
  start() {
    if (this.readyState === 2) return;
    if (!this.loop.up) {
      this.readyState = 2; // the proxy answers 502: EventSource gives up, the desk retries later
      this.onerror?.(new Event('error'));
      return;
    }
    this.readyState = 1;
    this.loop.clients.add(this);
    this.onopen?.(new Event('open'));
    const replayed = [
      ...(this.loop.calls.length ? [{ type: 'inbox', calls: this.loop.calls }] : []),
      ...(this.loop.idle ? [this.loop.idle] : []),
      ...this.loop.events,
    ];
    for (const e of replayed) this.send(e);
  }
  send(e: DeskEvent) {
    if (this.readyState === 1) this.onmessage?.(new MessageEvent('message', { data: JSON.stringify(e) }));
  }
  drop() {
    this.loop.clients.delete(this);
    this.readyState = 2;
    this.onerror?.(new Event('error'));
  }
  close() {
    this.loop.clients.delete(this);
    this.readyState = 2;
  }
}

function Tab({ loop, label }: { loop: FakeLoop; label: string }) {
  return (
    <section aria-label={label}>
      <VoiceDeskProvider connect={loop.connect}>
        <span data-testid="nav">
          {t('nav.voice')}
          <VoiceNavBadge />
        </span>
        <VoiceAgentPage active={false} />
      </VoiceDeskProvider>
    </section>
  );
}

function stubFetch(loop?: FakeLoop) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!loop?.up) throw new TypeError('Failed to fetch');
    if (url === '/voice-desk/calls/done') {
      loop.done((JSON.parse(String(init?.body)) as { id: string }).id);
      return new Response(null, { status: 204 });
    }
    if (url.startsWith('/voice-desk/')) return new Response(null, { status: 204 });
    if (url.endsWith('/api/decide')) {
      return new Response(JSON.stringify(decideSuccess), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new TypeError('Failed to fetch');
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(async () => {
  await act(() => setLocale('en-CH'));
});
afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await act(() => setLocale('de-CH'));
});

// ---------------------------------------------------------------------------------------------------------------
describe('voice desk reducer', () => {
  it('rebuilds a running call from the replayed events', () => {
    const s = replay([{ type: 'inbox', calls: [ENTRY] }, ...CALL, OPERATOR]);
    expect(s.status).toBe('call');
    expect(s.call).toEqual({ lang: 'en', canton: 'ZH', brain: 'llm', mode: 'text' });
    expect(s.lines.map((l) => l.kind)).toEqual(['agent', 'caller', 'agent']);
    // rows with a source; the field never said is "unknown, sent as null"
    expect(s.facts.map((f) => [f.field, f.source])).toEqual([
      ['vaccines', 'reader'],
      ['canton', 'pharmacy'],
      ['age_years', 'reader+llm'],
    ]);
    expect(s.unknown).toEqual(['pregnant']);
    expect(s.heard).toEqual({ reader: { age_years: 55, vaccines: ['herpes_zoster'] } }); // heard this turn
    expect(s.question?.text).toBe('Do you have a weakened immune system?');
    expect(s.verdicts[0]?.cells.recommended).toEqual({ value: 'not_recommended', rule_id: 'hz.rec.age65' });
    expect(s.operator?.fields).toEqual({ immunodeficiency: 'moderate' });
    expect(s.timings).toHaveLength(1);
    expect(s.calls).toEqual([ENTRY]);
  });

  it('keeps what was heard this turn until the caller speaks again', () => {
    const s = replay(CALL.slice(0, 4));
    expect(s.heard).toEqual({ reader: { age_years: 55, vaccines: ['herpes_zoster'] } });
    const next = deskReducer(s, { type: 'event', event: { type: 'caller_heard', text: 'No.' } });
    expect(next.heard).toEqual({});
  });

  it('marks a changed fact and a flipped verdict, and closes the Operator box with a note', () => {
    let s = replay([...CALL, OPERATOR]);
    s = deskReducer(s, { type: 'event', event: { type: 'operator', action: 'corrected', fields: { immunodeficiency: 'moderate' } } });
    expect(s.operator).toBeNull();
    expect(s.lines.at(-1)).toEqual({ kind: 'note', note: 'corrected', params: { fields: 'immunodeficiency = moderate' } });
    s = deskReducer(s, {
      type: 'event',
      event: {
        type: 'facts',
        stage: 'sent',
        fields: [
          { field: 'age_years', value: 55, source: 'reader+llm' },
          { field: 'immunodeficiency', value: 'moderate', source: 'operator' },
          { field: 'pregnant', value: false, source: null },
        ],
      },
    });
    expect(s.facts.find((f) => f.field === 'age_years')?.fresh).toBe(false);
    // pregnant was sent as null before and is false now: shown although nobody is named as its source
    expect(s.facts.find((f) => f.field === 'pregnant')).toEqual({ field: 'pregnant', value: false, source: null, fresh: true });
    s = deskReducer(s, {
      type: 'event',
      event: {
        type: 'verdicts',
        vaccines: [{ vaccine: 'herpes_zoster', status: 'doctor_needed', cells: {}, changed: { recommended: 'not_recommended' } }],
      },
    });
    expect(s.question).toBeNull();
    expect(s.verdicts[0]?.changed).toEqual({ recommended: 'not_recommended' });
  });

  it('forgets the call when it ends, then shows standby and ringing', () => {
    let s = replay([...CALL, { type: 'call_ended' }]);
    expect(s).toMatchObject({ status: 'idle', ended: true, lines: [], facts: [], verdicts: [], question: null });
    s = deskReducer(s, { type: 'event', event: { type: 'standby', ringing: true } });
    expect(s.status).toBe('ringing');
    s = deskReducer(s, { type: 'answering', on: true });
    s = deskReducer(s, { type: 'event', event: { type: 'standby', ringing: false } });
    expect(s).toMatchObject({ status: 'standby', answering: false });
    // a late ring report during a call does not end the call on screen
    s = replay([...CALL, { type: 'standby', ringing: true }]);
    expect(s.status).toBe('call');
  });

  it('marks an ended call as queued only when its entry reaches the callback queue (--callback)', () => {
    // without a callback inbox: the call ended and nothing went into a queue
    expect(replay([...CALL, { type: 'call_ended' }])).toMatchObject({ ended: true, queued: false });
    // an older entry was already waiting: a re-sent list without a new entry is not this call
    const old = replay([{ type: 'inbox', calls: [ENTRY] }, ...CALL, { type: 'call_ended' }, { type: 'inbox', calls: [ENTRY] }]);
    expect(old).toMatchObject({ ended: true, queued: false });
    // --callback: the loop puts the finished call into the inbox right after call_ended
    const next = { ...ENTRY, id: 'e5f6a7b8' };
    let s = replay([{ type: 'inbox', calls: [ENTRY] }, ...CALL, { type: 'call_ended' }, { type: 'inbox', calls: [ENTRY, next] }]);
    expect(s).toMatchObject({ ended: true, queued: true });
    s = deskReducer(s, { type: 'event', event: { type: 'call_started', lang: 'en' } });
    expect(s).toMatchObject({ ended: false, queued: false });
    // a new entry outside the end of a call (no call ended) is not a claim about a call on screen
    expect(replay([{ type: 'inbox', calls: [next] }])).toMatchObject({ ended: false, queued: false });
  });

  it('drops everything when the stream goes away and ignores events while offline', () => {
    const s = deskReducer(replay([{ type: 'inbox', calls: [ENTRY] }, ...CALL]), { type: 'offline' });
    expect(s).toEqual(OFFLINE);
    expect(deskReducer(s, { type: 'event', event: { type: 'inbox', calls: [ENTRY] } })).toEqual(OFFLINE);
  });

  it('ignores unknown and malformed events', () => {
    const s = replay([{ type: 'something_new', x: 1 }, { type: 'facts', stage: 'sent', fields: 'nope' }, { type: 'inbox', calls: 'x' }]);
    expect(s).toMatchObject({ status: 'idle', facts: [], calls: [] });
  });
});

describe('voice desk badge', () => {
  it('is a dot while a call rings, the callback count otherwise, nothing when off or nothing waits', () => {
    expect(deskBadge(OFFLINE)).toBeNull();
    expect(deskBadge(replay([{ type: 'standby', ringing: false }]))).toBeNull();
    expect(deskBadge(replay([{ type: 'standby', ringing: true }]))).toEqual({ kind: 'dot' });
    expect(deskBadge(replay([{ type: 'inbox', calls: [ENTRY, { ...ENTRY, id: 'e5f6' }] }]))).toEqual({ kind: 'count', count: 2 });
    expect(deskBadge(replay([{ type: 'inbox', calls: [ENTRY] }, { type: 'standby', ringing: true }]))).toEqual({ kind: 'dot' });
    expect(deskBadge(replay([{ type: 'inbox', calls: [ENTRY] }, ...CALL]))).toEqual({ kind: 'count', count: 1 });
  });
});

describe('Voice agent view', { timeout: 20_000 }, () => {
  it('says the agent is off when /voice-desk does not answer: no error, no badge, and it retries quietly', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const loop = new FakeLoop();
    loop.up = false;
    stubFetch(loop);
    render(<Tab loop={loop} label="tab" />);
    await act(async () => {});
    expect(screen.getByRole('heading', { name: t('voiceAgent.offTitle') })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByTestId('voice-badge')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('voiceAgent.answer') })).not.toBeInTheDocument();
    expect(loop.opened).toBe(1);

    // the loop starts: no retry before 5 s (#88's backoff), then the next retry connects and the view follows
    loop.up = true;
    loop.publish({ type: 'standby', ringing: true });
    await act(async () => {
      vi.advanceTimersByTime(4900);
    });
    expect(loop.opened).toBe(1);
    await act(async () => {
      vi.advanceTimersByTime(200);
    });
    await act(async () => {});
    expect(loop.opened).toBe(2);
    expect(screen.getByRole('heading', { name: t('voiceAgent.ringingTitle') })).toBeInTheDocument();
    expect(screen.getByTestId('voice-badge')).toHaveAttribute('data-badge', 'ringing');

    // the loop stops: back to off, no error
    await act(async () => loop.stop());
    expect(screen.getByRole('heading', { name: t('voiceAgent.offTitle') })).toBeInTheDocument();
    expect(screen.queryByTestId('voice-badge')).not.toBeInTheDocument();
  });

  it('shows status, conversation, facts with their source, the open question and the queue; buttons post to the loop', async () => {
    const user = userEvent.setup();
    const loop = new FakeLoop();
    const fetchMock = stubFetch(loop);
    loop.addCall(ENTRY);
    loop.publish({ type: 'standby', ringing: false });
    render(<Tab loop={loop} label="tab" />);

    const answer = await screen.findByRole('button', { name: t('voiceAgent.answer') });
    expect(screen.getByTestId('voice-badge')).toHaveTextContent('1');
    await user.click(answer);
    expect(fetchMock).toHaveBeenCalledWith('/voice-desk/answer', expect.objectContaining({ method: 'POST', body: '{}' }));

    await act(async () => CALL.forEach((e) => loop.publish(e)));
    expect(screen.getByRole('heading', { name: t('voiceAgent.status.call') })).toBeInTheDocument();
    const log = screen.getByRole('log');
    expect(within(log).getByText('Hello, this is the pharmacy pre-check.')).toBeInTheDocument();
    expect(within(log).getByText('I am 55 and want the shingles shot.')).toBeInTheDocument();
    const facts = screen.getByRole('table', { name: t('voiceAgent.facts.caption') });
    expect(within(facts).getByRole('row', { name: new RegExp(`${t('voiceAgent.fields.age_years').replace(/[()]/g, '.')}.*55.*reader \\+ LLM`) })).toBeInTheDocument();
    expect(within(facts).getByText(t('voiceAgent.source.pharmacy'))).toBeInTheDocument();
    expect(screen.getByText(t('voiceAgent.facts.unknown', { fields: t('voiceAgent.fields.pregnant') }))).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: t('voiceAgent.question.title') }).parentElement).toHaveTextContent(
      'Do you have a weakened immune system?',
    );
    expect(screen.getByText('hz.rec.age65')).toBeInTheDocument();
    expect(screen.getByText(t('incomingCalls.caller', { time: '15:40' }))).toBeInTheDocument();

    // the Operator box: Enter alone confirms, field=value corrects
    await act(async () => loop.publish(OPERATOR));
    const box = screen.getByRole('textbox', { name: t('voiceAgent.operator.label') });
    await user.type(box, '{Enter}');
    expect(fetchMock).toHaveBeenCalledWith('/voice-desk/confirm', expect.objectContaining({ body: JSON.stringify({ line: '' }) }));
    await user.type(box, 'immunodeficiency=moderate{Enter}');
    expect(fetchMock).toHaveBeenCalledWith(
      '/voice-desk/confirm',
      expect.objectContaining({ body: JSON.stringify({ line: 'immunodeficiency=moderate' }) }),
    );
    await act(async () => loop.publish({ type: 'operator', action: 'confirmed', fields: {} }));
    expect(screen.queryByRole('textbox', { name: t('voiceAgent.operator.label') })).not.toBeInTheDocument();
    expect(within(log).getByText(t('voiceAgent.note.confirmed'))).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: t('voiceAgent.hangup') }));
    expect(fetchMock).toHaveBeenCalledWith('/voice-desk/hangup', expect.objectContaining({ method: 'POST' }));
    await act(async () => loop.publish({ type: 'call_ended' }));
    expect(screen.queryByRole('button', { name: t('voiceAgent.hangup') })).not.toBeInTheDocument();
    expect(screen.getAllByText(t('voiceAgent.ended')).length).toBeGreaterThan(0);
  });

  it('never says "nothing was kept" while the ended call sits in the callback queue, in both tabs', async () => {
    const loop = new FakeLoop();
    stubFetch(loop);
    loop.publish({ type: 'standby', ringing: false });
    render(<Tab loop={loop} label="one" />);
    render(<Tab loop={loop} label="two" />);
    await act(async () => {});
    await act(async () => CALL.forEach((e) => loop.publish(e)));
    await act(async () => {
      loop.publish({ type: 'call_ended' });
      loop.addCall(ENTRY); // phone_loop --callback: the finished call goes into the inbox
    });
    for (const name of ['one', 'two']) {
      const tab = screen.getByRole('region', { name });
      expect(within(tab).getAllByText(t('voiceAgent.endedQueued')).length).toBeGreaterThan(0);
      expect(within(tab).queryByText(t('voiceAgent.ended'))).not.toBeInTheDocument();
      expect(within(tab).getByText(t('incomingCalls.caller', { time: '15:40' }))).toBeInTheDocument();
    }
  });

  it('privacy texts claim no "nothing kept" and name the callback queue, in every language', async () => {
    for (const locale of ['de-CH', 'fr-CH', 'en-CH'] as const) {
      await setLocale(locale);
      for (const key of ['voiceAgent.privacy', 'voiceAgent.ended', 'voiceAgent.endedQueued']) {
        expect(t(key)).not.toMatch(/nothing (is stored|was kept)|nichts wird gespeichert|nichts wurde behalten|rien n'est enregistré|rien n'a été gardé/i);
      }
      expect(t('voiceAgent.privacy')).toContain(t('incomingCalls.title'));
      expect(t('voiceAgent.endedQueued')).toContain(t('incomingCalls.title'));
    }
    await setLocale('en-CH');
  });

  it('shows a name instead of "Caller" if a queue entry ever carries one', async () => {
    const loop = new FakeLoop();
    stubFetch(loop);
    loop.addCall({ ...ENTRY, name: 'Test Person' });
    render(<Tab loop={loop} label="tab" />);
    expect(await screen.findByText('Test Person · 15:40')).toBeInTheDocument();
  });

  it('two tabs show the same live state, also a tab opened mid-call, and a callback ticked off in one leaves both', async () => {
    const user = userEvent.setup();
    const loop = new FakeLoop();
    stubFetch(loop);
    loop.addCall(ENTRY);
    render(<Tab loop={loop} label="one" />);
    await act(async () => {
      loop.publish({ type: 'standby', ringing: false });
      CALL.slice(0, 5).forEach((e) => loop.publish(e));
    });
    // the second tab opens mid-call: the loop replays, it builds the same picture
    render(<Tab loop={loop} label="two" />);
    await act(async () => {});
    await act(async () => CALL.slice(5).forEach((e) => loop.publish(e)));

    const one = screen.getByRole('region', { name: 'one' });
    const two = screen.getByRole('region', { name: 'two' });
    const text = (el: HTMLElement) => el.textContent;
    expect(text(two)).toBe(text(one));
    expect(within(two).getByText('I am 55 and want the shingles shot.')).toBeInTheDocument();
    expect(within(two).getByTestId('voice-badge')).toHaveTextContent('1');

    await user.click(within(one).getByRole('button', { name: t('incomingCalls.calledBack') }));
    await waitFor(() => expect(within(two).queryByText(t('incomingCalls.caller', { time: '15:40' }))).not.toBeInTheDocument());
    expect(within(one).queryByTestId('voice-badge')).not.toBeInTheDocument();
    expect(text(two)).toBe(text(one));
  });
});

// ---- the whole app: top bar, Counter queue, Open into the counter and the assessment, nothing stored ----------------------------
class GlobalSource extends FakeStream {
  static loop: FakeLoop;
  constructor(_url: string) {
    super(GlobalSource.loop);
    GlobalSource.loop.opened += 1;
    queueMicrotask(() => this.start());
  }
}

describe('Voice agent in the app', { timeout: 30_000 }, () => {
  it('top-bar item with badge; Open runs the call through /api/decide on the counter and fills the form; nothing stored', async () => {
    const user = userEvent.setup();
    const loop = new FakeLoop();
    const fetchMock = stubFetch(loop);
    loop.addCall(ENTRY);
    GlobalSource.loop = loop;
    vi.stubGlobal('EventSource', GlobalSource);
    const setItem = vi.spyOn(Storage.prototype, 'setItem');

    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    // the counter is the landing view; the Voice agent item sits next to it
    expect(screen.getByRole('button', { name: t('nav.counter') })).toHaveAttribute('aria-current', 'page');
    const voiceNav = await screen.findByRole('button', { name: new RegExp(`^${t('nav.voice')}`) });
    await waitFor(() => expect(within(voiceNav).getByTestId('voice-badge')).toHaveTextContent('1'));

    const counterQueue = await screen.findByRole('region', { name: t('incomingCalls.title') });
    expect(within(counterQueue).getByText(t('incomingCalls.caller', { time: '15:40' }))).toBeVisible();
    // the facts in the row are named in the screen's language, never as keys or raw values
    expect(within(counterQueue).getByText(new RegExp(`${t('safety.short.immunodeficiency')}: ${t('common.no')}`))).toBeVisible();

    await user.click(within(counterQueue).getByRole('button', { name: t('incomingCalls.open') }));
    // the counter holds the call as its case, marked as coming from the phone
    const origin = await screen.findByRole('region', { name: tc('fromCall', { time: '15:40' }) });
    expect(within(origin).getByText(tc('fromCallComplete'))).toBeVisible();
    expect(within(origin).getByRole('button', { name: tc('fromCallSkip') })).toBeVisible();
    const announced = [...document.querySelectorAll('[aria-live="polite"]')].map((el) => el.textContent);
    expect(announced).toContain(tc('fromCall', { time: '15:40' }));

    // the answer comes from a fresh /api/decide run with the call's facts, never from the call's own engine block
    await waitFor(() => {
      const decides = fetchMock.mock.calls.filter(([u]) => String(u).endsWith('/api/decide'));
      const bodies = decides.map(([, init]) => JSON.parse(String(init?.body)) as { vaccines?: string[]; patient: Record<string, unknown> });
      expect(bodies).toContainEqual(
        expect.objectContaining({ vaccines: ['herpes_zoster'], patient: { canton: 'ZH', age_years: 55, immunodeficiency: 'none' } }),
      );
    });
    expect((await screen.findAllByText(decideSuccess.vaccines[1]!.recommended.reason)).length).toBeGreaterThan(0);
    expect(screen.queryByText(ENTRY.headline!)).not.toBeInTheDocument();

    // no booklet came with the call: go on without it, and add it back later
    await user.click(within(origin).getByRole('button', { name: tc('fromCallSkip') }));
    expect(within(origin).getByText(new RegExp(tc('fromCallSkipped')))).toBeVisible();

    // the form holds the same call
    await user.click(screen.getByRole('button', { name: t('nav.assessment') }));
    expect(await screen.findByRole('heading', { level: 1, name: t('assessment.title') })).toBeVisible();
    await waitFor(() => expect(screen.getByLabelText(new RegExp(`^${t('patient.ageYears.label')}`))).toHaveValue('55'));

    // "Called back" on the counter: the row goes, the case stays
    await user.click(screen.getByRole('button', { name: t('nav.counter') }));
    const queueAgain = screen.getByRole('region', { name: t('incomingCalls.title') });
    await user.click(within(queueAgain).getByRole('button', { name: t('incomingCalls.calledBack') }));
    await waitFor(() => expect(screen.queryByText(t('incomingCalls.caller', { time: '15:40' }))).not.toBeInTheDocument());
    expect(fetchMock.mock.calls.some(([u]) => String(u) === '/voice-desk/calls/done')).toBe(true);
    expect(screen.getByRole('region', { name: tc('fromCall', { time: '15:40' }) })).toBeVisible();

    await user.click(screen.getByRole('button', { name: new RegExp(`^${t('nav.voice')}`) }));
    expect(await screen.findByRole('heading', { level: 1, name: t('voiceAgent.title') })).toBeVisible();
    await act(async () => loop.publish({ type: 'standby', ringing: true }));
    expect(within(screen.getByRole('button', { name: new RegExp(`^${t('nav.voice')}`) })).getByTestId('voice-badge')).toHaveAttribute(
      'data-badge',
      'ringing',
    );

    const keys = new Set(setItem.mock.calls.map(([key]) => key));
    keys.delete('vaxguide.language');
    expect([...keys]).toEqual([]);
    expect(window.sessionStorage.length).toBe(0);
    expect(window.location.search).toBe('');
  });

  it('a caller who said "weakened immune system: yes" without a severity: counter and form both send it, nothing re-asks it', async () => {
    const user = userEvent.setup();
    const loop = new FakeLoop();
    const fetchMock = stubFetch(loop);
    const entry: IncomingCallEntry = {
      ...ENTRY,
      id: 'b2c3d4e5',
      vaccines: ['influenza'],
      patient: { canton: 'ZH', age_years: 67, immunodeficiency: null, immunodeficiency_present: true },
    };
    loop.addCall(entry);
    GlobalSource.loop = loop;
    vi.stubGlobal('EventSource', GlobalSource);

    render(
      <AppProviders>
        <App />
      </AppProviders>,
    );
    const queue = await screen.findByRole('region', { name: t('incomingCalls.title') });
    expect(within(queue).getByText(new RegExp(`${t('safety.short.immunodeficiency')}: ${t('common.yes')}`))).toBeVisible();
    await user.click(within(queue).getByRole('button', { name: t('incomingCalls.open') }));
    await screen.findByRole('region', { name: tc('fromCall', { time: '15:40' }) });

    // both runs (the counter's and the form's) carry the answer; neither leaves it open for the engine to ask again
    await waitFor(() => {
      const bodies = fetchMock.mock.calls
        .filter(([u]) => String(u).endsWith('/api/decide'))
        .map(([, init]) => JSON.parse(String(init?.body)) as { today?: string; patient: Record<string, unknown> });
      // the counter: known facts only
      expect(bodies).toContainEqual({
        language: 'en',
        vaccines: ['influenza'],
        patient: { canton: 'ZH', age_years: 67, immunodeficiency_present: true },
      });
      // the form: the same answer, the severity unknown
      const form = bodies.find((b) => b.today);
      expect(form?.patient).toMatchObject({ canton: 'ZH', age_years: 67, immunodeficiency: null, immunodeficiency_present: true });
    });
    // the counter shows the answer as given ("yes"), not as an open fact
    const facts = screen.getByRole('list', { name: tc('facts') });
    const chip = within(facts).getByRole('button', { name: new RegExp(`^${tc('fact.immunodeficiency')}`) });
    expect(chip).toHaveTextContent(tc('yes'));
    expect(chip).not.toHaveAttribute('data-open');
  });
});
