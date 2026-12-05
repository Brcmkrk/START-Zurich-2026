import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  VOICE_DESK_EVENTS,
  markCallDone,
  postDeskAction,
  type IncomingCallEntry,
} from '../../lib/api/voiceDesk';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../components/ui';
import { assertLocalApiBase } from '../../lib/config';
import { OFFLINE, deskReducer, type DeskEvent, type DeskState } from './model';

/** The part of EventSource the desk uses, so tests can hand in a fake stream. */
export interface DeskStream {
  readonly readyState: number;
  onopen: ((ev: Event) => unknown) | null;
  onmessage: ((ev: MessageEvent) => unknown) | null;
  onerror: ((ev: Event) => unknown) | null;
  close(): void;
}

export type DeskConnect = (url: string) => DeskStream;

const CLOSED = 2;
/** As the callback queue's polling (#88): 5 s, then 15 s, then every 60 s while /voice-desk does not answer. */
export const RETRY_MS = [5000, 15_000, 60_000] as const;

function browserConnect(): DeskConnect | null {
  if (typeof window === 'undefined' || typeof window.EventSource === 'undefined') return null;
  const Source = window.EventSource;
  return (url) => new Source(url) as unknown as DeskStream;
}

export interface VoiceDesk {
  state: DeskState;
  answer: () => Promise<boolean>;
  hangup: () => Promise<boolean>;
  confirm: (line: string) => Promise<boolean>;
  markDone: (id: string) => Promise<boolean>;
  /**
   * Opens a callback entry as the current case: the counter and the assessment form each take its facts and ask
   * /api/decide. By default the app then shows the counter; `stay` keeps the current view (the assessment's own queue).
   */
  openCall: (entry: IncomingCallEntry, options?: { stay?: boolean }) => void;
  /** The call opened last, with a number that grows on every open (the same call opened twice is opened twice). */
  opened: OpenedCall | null;
  /** Registers a "this view holds work an opened call would replace" check; returns the unregister. */
  registerGuard: (busy: () => boolean) => () => void;
}

export interface OpenedCall {
  entry: IncomingCallEntry;
  seq: number;
}

const DeskContext = createContext<VoiceDesk | null>(null);

/**
 * One connection per tab to the voice loop's event stream (`/voice-desk/events`, same-origin through the Vite proxy).
 * The loop holds the state; this keeps only what the stream said since it connected. When /voice-desk does not
 * answer, the state is "off" and it reconnects quietly. Memory only: no storage, no URL.
 */
export function VoiceDeskProvider({
  children,
  connect: connectProp,
  onOpenCall,
}: {
  children: ReactNode;
  /** Default: the browser's EventSource; none (jsdom, old browser) = the agent is shown as off. */
  connect?: DeskConnect | null;
  onOpenCall?: () => void;
}) {
  const [defaultConnect] = useState(browserConnect);
  const connect = connectProp === undefined ? defaultConnect : connectProp;
  const [state, dispatch] = useReducer(deskReducer, OFFLINE);
  const [opened, setOpened] = useState<OpenedCall | null>(null);
  const onOpenRef = useRef(onOpenCall);
  onOpenRef.current = onOpenCall;
  const { t } = useTranslation();
  /** Views with a case of their own (typed, scanned or changed since a call was opened) register a check here. */
  const guards = useRef(new Set<() => boolean>());
  /** A call waiting for "replace the current case?" to be answered. */
  const [pending, setPending] = useState<{ entry: IncomingCallEntry; options?: { stay?: boolean } } | null>(null);

  useEffect(() => {
    if (!connect) return undefined;
    assertLocalApiBase(VOICE_DESK_EVENTS);
    let stream: DeskStream | null = null;
    let timer: number | undefined;
    let failures = 0;
    let stopped = false;

    const start = () => {
      if (stopped) return;
      const s = connect(VOICE_DESK_EVENTS);
      stream = s;
      s.onopen = () => {
        failures = 0;
        dispatch({ type: 'open' });
      };
      s.onmessage = (m: MessageEvent) => {
        let event: unknown;
        try {
          event = JSON.parse(String(m.data));
        } catch {
          return;
        }
        if (event && typeof event === 'object' && typeof (event as DeskEvent).type === 'string') {
          dispatch({ type: 'event', event: event as DeskEvent });
        }
      };
      s.onerror = () => {
        dispatch({ type: 'offline' });
        // The browser retries a dropped stream by itself; a refused one (the proxy answers 502) stays closed.
        if (s.readyState === CLOSED && !stopped) {
          s.close();
          const wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)]!;
          failures += 1;
          timer = window.setTimeout(start, wait);
        }
      };
    };
    start();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.close();
    };
  }, [connect]);

  const answer = useCallback(async () => {
    dispatch({ type: 'answering', on: true });
    const ok = await postDeskAction('answer');
    if (!ok) dispatch({ type: 'answering', on: false });
    return ok;
  }, []);
  const hangup = useCallback(() => postDeskAction('hangup'), []);
  const confirm = useCallback((line: string) => postDeskAction('confirm', { line }), []);
  const markDone = useCallback(async (id: string) => {
    const ok = await markCallDone(id);
    if (ok) dispatch({ type: 'done', id }); // the loop also publishes the shorter inbox to every tab
    return ok;
  }, []);
  const openNow = useCallback((entry: IncomingCallEntry, options?: { stay?: boolean }) => {
    setOpened((prev) => ({ entry, seq: (prev?.seq ?? 0) + 1 }));
    if (!options?.stay) onOpenRef.current?.();
  }, []);
  // Opening a call replaces the counter's case and the form's input: when either holds work of its own, ask first.
  const openCall = useCallback(
    (entry: IncomingCallEntry, options?: { stay?: boolean }) => {
      if ([...guards.current].some((busy) => busy())) setPending({ entry, options });
      else openNow(entry, options);
    },
    [openNow],
  );
  const registerGuard = useCallback((busy: () => boolean) => {
    guards.current.add(busy);
    return () => {
      guards.current.delete(busy);
    };
  }, []);

  const value = useMemo<VoiceDesk>(
    () => ({ state, answer, hangup, confirm, markDone, openCall, opened, registerGuard }),
    [state, answer, hangup, confirm, markDone, openCall, opened, registerGuard],
  );
  return (
    <DeskContext.Provider value={value}>
      {children}
      <Dialog
        open={pending !== null}
        onClose={() => setPending(null)}
        title={t('incomingCalls.replace.title')}
        description={t('incomingCalls.replace.body')}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPending(null)}>
              {t('incomingCalls.replace.cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                const next = pending;
                setPending(null);
                if (next) openNow(next.entry, next.options);
              }}
            >
              {t('incomingCalls.replace.confirm')}
            </Button>
          </>
        }
      />
    </DeskContext.Provider>
  );
}

/** The desk, or null outside a VoiceDeskProvider (a panel rendered on its own). */
export function useOptionalVoiceDesk(): VoiceDesk | null {
  return useContext(DeskContext);
}

export function useVoiceDesk(): VoiceDesk {
  const desk = useContext(DeskContext);
  if (!desk) throw new Error('useVoiceDesk needs a VoiceDeskProvider');
  return desk;
}

/**
 * Runs `handler` once for every call opened after this component mounted (a view remounted by "clear" does not
 * open the last call again). Outside a VoiceDeskProvider it never runs.
 */
export function useOnCallOpened(handler: (entry: IncomingCallEntry) => void): void {
  const opened = useContext(DeskContext)?.opened ?? null;
  const seen = useRef(opened?.seq ?? 0);
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => {
    if (!opened || opened.seq <= seen.current) return;
    seen.current = opened.seq;
    handlerRef.current(opened.entry);
  }, [opened]);
}

/**
 * Asks before an opened call replaces this view's work: `busy` says whether the view holds a case or input of its own
 * (anything but an untouched call opened earlier). Outside a VoiceDeskProvider it does nothing.
 */
export function useOpenCallGuard(busy: () => boolean): void {
  const register = useContext(DeskContext)?.registerGuard;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => (register ? register(() => busyRef.current()) : undefined), [register]);
}
