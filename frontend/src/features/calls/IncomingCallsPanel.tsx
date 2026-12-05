import { useEffect, useId, useRef, useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { PhoneCall, PhoneOff, ArrowRight } from 'lucide-react';
import { Button, Panel } from '../../components/ui';
import { fetchIncomingCalls, markCallDone, type IncomingCallEntry } from '../../lib/api/voiceDesk';
import { useOptionalVoiceDesk } from '../voice-agent/VoiceDeskProvider';
import { formatCallTime } from './callBridge';

const POLL_INTERVAL_MS = 5000;
const BACKOFF_MS = [5000, 15000, 60000] as const;

function summarizeFacts(entry: IncomingCallEntry, t: (k: string, o?: Record<string, unknown>) => string): string {
  const parts: string[] = [];
  const p = entry.patient;
  if (p.canton) parts.push(`${t('patient.canton.label')}: ${p.canton}`);
  if (p.age_years != null) parts.push(`${t('patient.ageYears.label')}: ${p.age_years}`);
  if (p.pregnant === true) parts.push(`${t('safety.short.pregnancy')}: ${t('common.yes')}`);
  else if (p.pregnant === false) parts.push(`${t('safety.short.pregnancy')}: ${t('common.no')}`);
  if (p.immunodeficiency === 'none') {
    parts.push(`${t('safety.short.immunodeficiency')}: ${t('common.no')}`);
  } else if (p.immunodeficiency === 'moderate' || p.immunodeficiency === 'severe') {
    parts.push(`${t('safety.short.immunodeficiency')}: ${t(`safety.severity.${p.immunodeficiency}`)}`);
  } else if (p.immunodeficiency_present === true) {
    parts.push(`${t('safety.short.immunodeficiency')}: ${t('common.yes')}`);
  } else if (p.immunodeficiency_present === false) {
    parts.push(`${t('safety.short.immunodeficiency')}: ${t('common.no')}`);
  }
  return parts.length > 0 ? parts.join(' · ') : t('incomingCalls.noFactsYet');
}

const CHECK_LABEL: Record<string, string> = {
  vaccines: 'incomingCalls.vaccinesField',
  canton: 'patient.canton.label',
  age_years: 'patient.ageYears.label',
  pregnant: 'safety.short.pregnancy',
  immunodeficiency: 'safety.short.immunodeficiency',
  immunodeficiency_present: 'safety.short.immunodeficiency',
};

/** "Check first: Age, Vaccinations": only known field names, deduplicated; unknown ids are dropped, never shown. */
export function checkFirstText(entry: IncomingCallEntry, t: (k: string) => string): string | null {
  const labels = [...new Set((entry.to_check ?? []).filter((k) => k in CHECK_LABEL).map((k) => t(CHECK_LABEL[k]!)))];
  return labels.length > 0 ? labels.join(', ') : null;
}

export interface IncomingCallsPanelProps {
  /** Default: the voice desk opens the entry in the assessment. */
  onOpenCall?: (entry: IncomingCallEntry) => void;
  pollIntervalMs?: number;
}

/** "Caller · 13:10"; a name instead of "Caller" if an entry ever carries one (the agent asks none today). */
function callerLabel(
  entry: IncomingCallEntry,
  time: string,
  t: (k: string, o?: Record<string, unknown>) => string,
): string {
  const name = typeof entry.name === 'string' ? entry.name.trim() : '';
  return name ? t('incomingCalls.named', { name, time }) : t('incomingCalls.caller', { time });
}

/**
 * Pharmacist's callback queue (#88), in memory only. Inside the app it reads the voice desk's live stream (the loop
 * holds the queue, so every tab shows the same one); on its own it polls `/voice-desk/calls`.
 * Hidden silently when the voice loop is not running.
 */
export function IncomingCallsPanel({
  onOpenCall,
  pollIntervalMs = POLL_INTERVAL_MS,
}: IncomingCallsPanelProps): JSX.Element | null {
  const { t, i18n } = useTranslation();
  const desk = useOptionalVoiceDesk();
  const hasDesk = desk !== null;
  const [polled, setCalls] = useState<IncomingCallEntry[] | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** Said once a call is ticked off, here or in another tab (the row, and maybe the focused button, are gone). */
  const [announcement, setAnnouncement] = useState('');
  const listRef = useRef<HTMLUListElement>(null);
  /** Where focus goes once the ticked-off row has left: the next row, else the view's heading. */
  const focusNext = useRef<{
    id: string;
    index: number;
    fallback: HTMLElement | null;
  } | null>(null);
  const baseId = useId();
  const calls = desk ? (desk.state.connected ? desk.state.calls : null) : polled;
  const open = onOpenCall ?? desk?.openCall;

  useEffect(() => {
    if (hasDesk) return undefined;
    const controller = new AbortController();
    let timerId: number | undefined;
    let failCount = 0;

    const schedule = () => {
      const delay =
        failCount === 0
          ? pollIntervalMs
          : Math.max(pollIntervalMs, BACKOFF_MS[Math.min(failCount - 1, BACKOFF_MS.length - 1)]!);
      timerId = window.setTimeout(async () => {
        if (controller.signal.aborted) return;
        try {
          const next = await fetchIncomingCalls(controller.signal);
          failCount = next === null ? failCount + 1 : 0;
          setCalls(next);
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          failCount += 1;
          setCalls(null);
        }
        if (!controller.signal.aborted) schedule();
      }, delay);
    };

    void (async () => {
      try {
        const next = await fetchIncomingCalls(controller.signal);
        failCount = next === null ? 1 : 0;
        setCalls(next);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        failCount = 1;
        setCalls(null);
      }
      if (!controller.signal.aborted) schedule();
    })();

    return () => {
      controller.abort();
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [pollIntervalMs, hasDesk]);

  // After a tick-off the row is gone (here at once; in the app when the stream says so): focus the row that took its
  // place, or the view's heading when the queue is empty, so a keyboard user keeps their place.
  useEffect(() => {
    const next = focusNext.current;
    if (!next || calls?.some((c) => c.id === next.id)) return;
    focusNext.current = null;
    const rows = listRef.current ? [...listRef.current.querySelectorAll<HTMLElement>(':scope > li')] : [];
    const row = rows[Math.min(next.index, rows.length - 1)];
    const target = row?.querySelector<HTMLElement>('button:not([disabled])') ?? next.fallback;
    if (!target) return;
    if (!target.matches('button, [tabindex]')) target.setAttribute('tabindex', '-1');
    target.focus();
  }, [calls]);

  // Every row that leaves the queue while the loop runs was ticked off (here or in another tab): say which.
  const previous = useRef<IncomingCallEntry[] | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = calls;
    if (!before || !calls) return;
    const gone = before.filter((b) => !calls.some((c) => c.id === b.id));
    if (gone.length === 0) return;
    const labels = gone.map((g) => callerLabel(g, formatCallTime(g.received_at, i18n.language), t));
    setAnnouncement(t('incomingCalls.cleared', { caller: labels.join(', ') }));
  }, [calls, t, i18n.language]);

  async function handleDone(entry: IncomingCallEntry) {
    const index = Math.max(calls?.findIndex((c) => c.id === entry.id) ?? 0, 0);
    const fallback = listRef.current?.closest('main > div')?.querySelector<HTMLElement>('h1') ?? null;
    setBusyId(entry.id);
    focusNext.current = { id: entry.id, index, fallback };
    const ok = desk ? await desk.markDone(entry.id) : await markCallDone(entry.id);
    setBusyId(null);
    if (!ok) {
      focusNext.current = null;
      return;
    }
    if (!desk) setCalls((prev) => (prev ? prev.filter((c) => c.id !== entry.id) : prev));
  }

  // A polite status line, there while the queue has rows and kept once it has said something, so a tick-off is
  // announced even when the list empties (and an empty queue adds no extra status to the page).
  const status =
    (calls !== null && calls.length > 0) || announcement ? (
      <p role="status" className="sr-only">
        {announcement}
      </p>
    ) : null;

  // the same tree position with and without rows, so the status line is one live region throughout
  if (!calls || calls.length === 0)
    return (
      <>
        {status}
        {null}
      </>
    );

  return (
    <>
      {status}
      <Panel as="section" title={t('incomingCalls.title')}>
        <p className="mb-3 text-sm text-ink-muted">{t('incomingCalls.description')}</p>
        <ul ref={listRef} className="space-y-3" aria-label={t('incomingCalls.title')}>
          {calls.map((entry) => {
            const label = callerLabel(entry, formatCallTime(entry.received_at, i18n.language), t);
            const labelId = `${baseId}-${entry.id}`;
            const vaccineText =
              entry.vaccines.length > 0
                ? entry.vaccines.map((v) => t(`vaccines.${v}`, { defaultValue: v })).join(', ')
                : t('incomingCalls.allVaccines');
            const statusText = entry.wants_person
              ? t('incomingCalls.wantsPerson')
              : entry.complete
              ? t('incomingCalls.allAnswered')
              : entry.open_question?.text || t('incomingCalls.endedEarly');
            return (
              <li
                key={entry.id}
                className="flex flex-wrap items-start justify-between gap-3 rounded border border-line bg-surface p-3"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-ink">
                    <PhoneCall aria-hidden="true" className="size-4 text-primary" />
                    <span id={labelId}>{label}</span>
                    <span className="rounded border border-line px-1.5 py-0.5 text-xs uppercase">{entry.language}</span>
                    <span>{vaccineText}</span>
                  </div>
                  <p className="text-sm text-ink-muted">{summarizeFacts(entry, t)}</p>
                  <p className="text-sm font-medium text-ink">
                    {t('incomingCalls.statusLabel')}: {statusText}
                  </p>
                  {checkFirstText(entry, t) ? (
                    <p className="text-sm font-medium text-ink">
                      {t('incomingCalls.checkFirst')}: {checkFirstText(entry, t)}
                    </p>
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {open ? (
                    <Button
                      variant="primary"
                      icon={<ArrowRight aria-hidden="true" className="size-4" />}
                      aria-describedby={labelId}
                      onClick={() => open(entry)}
                    >
                      {t('incomingCalls.open')}
                    </Button>
                  ) : null}
                  <Button
                    variant="secondary"
                    disabled={busyId === entry.id}
                    icon={<PhoneOff aria-hidden="true" className="size-4" />}
                    aria-describedby={labelId}
                    onClick={() => void handleDone(entry)}
                  >
                    {t('incomingCalls.calledBack')}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </Panel>
    </>
  );
}
