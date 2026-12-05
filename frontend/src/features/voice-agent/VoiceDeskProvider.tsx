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
const RETRY_MS = [2000, 4000, 8000, 10_000];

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
  /** Open a callback entry in the assessment (navigates there). */
  openCall: (entry: IncomingCallEntry) => void;
  /** The entry the assessment should open next, once. */
  pendingOpen: IncomingCallEntry | null;
  takePendingOpen: () => IncomingCallEntry | null;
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
  const [pendingOpen, setPendingOpen] = useState<IncomingCallEntry | null>(null);
  const pendingRef = useRef<IncomingCallEntry | null>(null);
  const onOpenRef = useRef(onOpenCall);
  onOpenRef.current = onOpenCall;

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
          const wait = RETRY_MS[Math.min(failures, RETRY_MS.length - 1)];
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
  const openCall = useCallback((entry: IncomingCallEntry) => {
    pendingRef.current = entry;
    setPendingOpen(entry);
    onOpenRef.current?.();
  }, []);
  const takePendingOpen = useCallback(() => {
    const entry = pendingRef.current;
    pendingRef.current = null;
    setPendingOpen(null);
    return entry;
  }, []);

  const value = useMemo<VoiceDesk>(
    () => ({ state, answer, hangup, confirm, markDone, openCall, pendingOpen, takePendingOpen }),
    [state, answer, hangup, confirm, markDone, openCall, pendingOpen, takePendingOpen],
  );
  return <DeskContext.Provider value={value}>{children}</DeskContext.Provider>;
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
