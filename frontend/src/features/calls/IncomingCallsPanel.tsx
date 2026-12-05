import { useEffect, useState, type JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { PhoneCall, PhoneOff, ArrowRight } from 'lucide-react';
import { Button, Panel } from '../../components/ui';
import { fetchIncomingCalls, markCallDone, type IncomingCallEntry } from '../../lib/api/voiceDesk';
import { useOptionalVoiceDesk } from '../voice-agent/VoiceDeskProvider';

const POLL_INTERVAL_MS = 5000;
const BACKOFF_MS = [5000, 15000, 60000] as const;

function formatCallTime(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(date);
  } catch {
    return iso;
  }
}

function summarizeFacts(entry: IncomingCallEntry, t: (k: string, o?: Record<string, unknown>) => string): string {
  const parts: string[] = [];
  const p = entry.patient;
  if (p.canton) parts.push(`${t('patient.canton.label')}: ${p.canton}`);
  if (p.age_years != null) parts.push(`${t('patient.ageYears.label')}: ${p.age_years}`);
  if (p.pregnant === true) parts.push(`${t('safety.questions.pregnancy.title')}: ${t('common.yes')}`);
  else if (p.pregnant === false) parts.push(`${t('safety.questions.pregnancy.title')}: ${t('common.no')}`);
  if (p.immunodeficiency) {
    parts.push(`${t('safety.questions.immunodeficiency.title')}: ${p.immunodeficiency}`);
  } else if (p.immunodeficiency_present === true) {
    parts.push(`${t('safety.questions.immunodeficiency.title')}: ${t('common.yes')}`);
  } else if (p.immunodeficiency_present === false) {
    parts.push(`${t('safety.questions.immunodeficiency.title')}: ${t('common.no')}`);
  }
  return parts.length > 0 ? parts.join(' · ') : t('incomingCalls.noFactsYet');
}

export interface IncomingCallsPanelProps {
  /** Default: the voice desk opens the entry in the assessment. */
  onOpenCall?: (entry: IncomingCallEntry) => void;
  pollIntervalMs?: number;
}

/** "Caller · 13:10"; a name instead of "Caller" if an entry ever carries one (the agent asks none today). */
function callerLabel(entry: IncomingCallEntry, time: string, t: (k: string, o?: Record<string, unknown>) => string): string {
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

  async function handleDone(id: string) {
    setBusyId(id);
    const ok = desk ? await desk.markDone(id) : await markCallDone(id);
    setBusyId(null);
    if (ok && !desk) {
      setCalls((prev) => (prev ? prev.filter((c) => c.id !== id) : prev));
    }
  }

  if (!calls || calls.length === 0) return null;

  return (
    <Panel as="section" title={t('incomingCalls.title')}>
      <p className="mb-3 text-sm text-ink-muted">{t('incomingCalls.description')}</p>
      <ul className="space-y-3" aria-label={t('incomingCalls.title')}>
        {calls.map((entry) => {
          const vaccineText =
            entry.vaccines.length > 0
              ? entry.vaccines.map((v) => t(`vaccines.${v}`, { defaultValue: v })).join(', ')
              : t('incomingCalls.allVaccines');
          const statusText = entry.complete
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
                  <span>{callerLabel(entry, formatCallTime(entry.received_at, i18n.language), t)}</span>
                  <span className="rounded border border-line px-1.5 py-0.5 text-xs uppercase">
                    {entry.language}
                  </span>
                  <span>{vaccineText}</span>
                </div>
                <p className="text-sm text-ink-muted">{summarizeFacts(entry, t)}</p>
                <p className="text-sm font-medium text-ink">
                  {t('incomingCalls.statusLabel')}: {statusText}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {open ? (
                  <Button
                    variant="primary"
                    icon={<ArrowRight aria-hidden="true" className="size-4" />}
                    onClick={() => open(entry)}
                  >
                    {t('incomingCalls.open')}
                  </Button>
                ) : null}
                <Button
                  variant="secondary"
                  disabled={busyId === entry.id}
                  icon={<PhoneOff aria-hidden="true" className="size-4" />}
                  onClick={() => void handleDone(entry.id)}
                >
                  {t('incomingCalls.calledBack')}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
