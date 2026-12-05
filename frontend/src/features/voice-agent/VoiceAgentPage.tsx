import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { PhoneCall, PhoneOff } from 'lucide-react';
import { viewHeadingId } from '../../app/views';
import { Button, Panel, TextInput } from '../../components/ui';
import { IncomingCallsPanel } from '../calls/IncomingCallsPanel';
import {
  CELL_KEYS,
  TIMING_KEYS,
  showValue,
  toneOfValue,
  type DeskState,
  type Line,
  type SentFact,
  type VerdictCard,
} from './model';
import { useVoiceDesk } from './VoiceDeskProvider';
import './voice-agent.css';

type T = (key: string, options?: Record<string, unknown>) => string;

const LANG_NAMES: Record<string, string> = { en: 'language.en', de: 'language.de', fr: 'language.fr' };

function sourceKey(source: string): string {
  if (source.includes('operator')) return 'operator';
  if (source === 'reader+llm') return 'reader_llm';
  return source;
}

function msText(v: number | null | undefined): string {
  if (v === null || v === undefined) return '–';
  return v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`;
}

function useValue(t: T) {
  const labels = { unknown: t('common.unknown'), yes: t('common.yes'), no: t('common.no') };
  return (field: string, v: unknown): string => {
    if (field === 'vaccines' && Array.isArray(v) && v.length > 0) {
      return v.map((id) => t(`vaccines.${String(id)}`, { defaultValue: String(id).replaceAll('_', ' ') })).join(', ');
    }
    return showValue(v, labels);
  };
}

/**
 * The phone agent's desk inside the app (#95): the same live view as voice/monitor/index.html, from the same event
 * stream. Status and the two buttons, the conversation, the facts and who said them, the Operator's check, the
 * engine's open question and verdicts, and the callback queue. All of it comes from the voice loop; this view keeps
 * nothing.
 */
export function VoiceAgentPage({ active = true }: { active?: boolean }) {
  const { t } = useTranslation();
  const desk = useVoiceDesk();
  const s = desk.state;
  const [notTaken, setNotTaken] = useState(false);

  useEffect(() => setNotTaken(false), [s.status]);

  async function press(action: () => Promise<boolean>) {
    setNotTaken(!(await action()));
  }

  return (
    <div className="space-y-6">
      <div>
        <h1
          id={viewHeadingId('voice')}
          tabIndex={-1}
          className="text-3xl font-bold leading-tight text-ink focus:outline-none"
        >
          {t('voiceAgent.title')}
        </h1>
        <p className="mt-2 text-ink-muted">{t('voiceAgent.intro')}</p>
        <p className="mt-1 text-[15px] text-ink-muted">{t('voiceAgent.privacy')}</p>
      </div>

      <DeskStatusPanel
        state={s}
        notTaken={notTaken}
        onAnswer={() => void press(desk.answer)}
        onHangup={() => void press(desk.hangup)}
      />

      {s.connected ? (
        <>
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <Conversation state={s} />
            <div className="space-y-6">
              {s.operator ? (
                <OperatorBox state={s} active={active} onConfirm={(line) => desk.confirm(line)} />
              ) : null}
              {s.question ? <QuestionPanel state={s} /> : null}
              <FactsPanel state={s} />
              <VerdictsPanel verdicts={s.verdicts} />
            </div>
          </div>
          {s.timings.length > 0 ? <TimingsPanel state={s} /> : null}
          <IncomingCallsPanel />
        </>
      ) : null}
    </div>
  );
}

function DeskStatusPanel({
  state: s,
  notTaken,
  onAnswer,
  onHangup,
}: {
  state: DeskState;
  notTaken: boolean;
  onAnswer: () => void;
  onHangup: () => void;
}) {
  const { t } = useTranslation();
  const call = s.call;
  const title =
    s.status === 'off'
      ? t('voiceAgent.offTitle')
      : s.status === 'idle'
        ? t('voiceAgent.idleTitle')
        : s.status === 'standby'
          ? t('voiceAgent.standbyTitle')
          : s.status === 'ringing'
            ? t('voiceAgent.ringingTitle')
            : t('voiceAgent.status.call');
  const text =
    s.status === 'off'
      ? t('voiceAgent.offText')
      : s.status === 'idle'
        ? s.ended
          ? t(s.queued ? 'voiceAgent.endedQueued' : 'voiceAgent.ended')
          : t('voiceAgent.idleText')
        : s.status === 'standby'
          ? t('voiceAgent.standbyText')
          : s.status === 'ringing'
            ? t('voiceAgent.ringingText')
            : call
              ? t('voiceAgent.callLine', {
                  lang: call.lang.toUpperCase(),
                  canton: call.canton,
                  brain: t(`voiceAgent.brain.${call.brain}`, { defaultValue: call.brain }),
                  mode: t(`voiceAgent.mode.${call.mode}`, { defaultValue: call.mode }),
                })
              : '';
  return (
    <section
      className="va-desk border border-ink p-4 sm:p-5"
      data-status={s.status}
      aria-labelledby="voice-desk-status"
    >
      <p className="text-sm font-semibold uppercase tracking-wider text-ink-muted">
        {t('voiceAgent.statusLabel')}
      </p>
      <h2 id="voice-desk-status" className="mt-1 flex items-center text-2xl font-bold text-ink" aria-live="polite">
        <span className="va-status-dot" data-status={s.status} aria-hidden="true" />
        {title}
      </h2>
      {text ? <p className="mt-2 max-w-prose text-ink-muted">{text}</p> : null}
      {s.status === 'standby' || s.status === 'ringing' ? (
        <div className="mt-4">
          <Button
            variant="primary"
            icon={<PhoneCall aria-hidden="true" className="size-5" />}
            loading={s.answering}
            onClick={onAnswer}
          >
            {s.answering ? t('voiceAgent.answering') : t('voiceAgent.answer')}
          </Button>
        </div>
      ) : null}
      {s.status === 'call' ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button variant="danger" icon={<PhoneOff aria-hidden="true" className="size-5" />} onClick={onHangup}>
            {t('voiceAgent.hangup')}
          </Button>
          <span className="text-[15px] text-ink-muted">{t('voiceAgent.hangupHint')}</span>
        </div>
      ) : null}
      {notTaken && s.connected ? (
        <p className="mt-3 text-[15px] text-error" role="status">
          {t('voiceAgent.notTaken')}
        </p>
      ) : null}
    </section>
  );
}

function Conversation({ state: s }: { state: DeskState }) {
  const { t } = useTranslation();
  const log = useRef<HTMLDivElement>(null);
  const headingId = useId();
  useEffect(() => {
    const el = log.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [s.lines.length]);
  const empty =
    s.status === 'call'
      ? t('voiceAgent.waitingGreeting')
      : s.ended
        ? t(s.queued ? 'voiceAgent.endedQueued' : 'voiceAgent.ended')
        : t('voiceAgent.noCall');
  return (
    <section aria-labelledby={headingId} className="min-w-0">
      <h2 id={headingId} className="mb-3 text-xl font-semibold text-ink">
        {t('voiceAgent.conversation')}
      </h2>
      <div ref={log} className="va-log" role="log" aria-live="polite" aria-labelledby={headingId}>
        {s.lines.length === 0 ? <p className="text-ink-muted">{empty}</p> : null}
        {s.lines.map((line, i) => (
          <LineView key={i} line={line} />
        ))}
      </div>
    </section>
  );
}

function LineView({ line }: { line: Line }) {
  const { t } = useTranslation();
  if (line.kind === 'note') {
    const params = { ...line.params };
    const langKey = line.note === 'language' && params.lang ? LANG_NAMES[params.lang] : undefined;
    if (langKey) params.lang = t(langKey);
    return <p className="va-aside">{t(`voiceAgent.note.${line.note}`, params)}</p>;
  }
  const agent = line.kind === 'agent';
  return (
    <div className={agent ? 'va-bubble va-bubble--agent' : 'va-bubble va-bubble--caller'}>
      <span className="va-who">{agent ? t('voiceAgent.who.agent') : t('voiceAgent.who.caller')}</span>
      <span>{line.text || (agent ? '' : t('voiceAgent.silence'))}</span>
      {line.kind === 'caller' && line.removed ? (
        <span className="mt-1 block text-[13px] text-warning">{t('voiceAgent.removed')}</span>
      ) : null}
    </div>
  );
}

function FactsPanel({ state: s }: { state: DeskState }) {
  const { t } = useTranslation();
  const value = useValue(t);
  const fieldName = (f: string) => t(`voiceAgent.fields.${f}`, { defaultValue: f });
  const heard = Object.entries(s.heard).map(([src, fields]) => {
    const said = Object.entries(fields)
      .map(([k, v]) => `${fieldName(k)} = ${value(k, v)}`)
      .join(', ');
    return `${t(`voiceAgent.source.${sourceKey(src)}`, { defaultValue: src })}: ${said || t('voiceAgent.facts.nothingNew')}`;
  });
  return (
    <Panel as="section" title={t('voiceAgent.facts.title')}>
      {s.facts.length === 0 ? (
        <p className="text-ink-muted">{t('voiceAgent.facts.none')}</p>
      ) : (
        <table className="w-full border-collapse text-left">
          <caption className="sr-only">{t('voiceAgent.facts.caption')}</caption>
          <thead>
            <tr className="border-b border-line text-sm text-ink-muted">
              <th scope="col" className="py-1 pr-3 font-semibold">
                {t('voiceAgent.facts.field')}
              </th>
              <th scope="col" className="py-1 pr-3 font-semibold">
                {t('voiceAgent.facts.value')}
              </th>
              <th scope="col" className="py-1 font-semibold">
                {t('voiceAgent.facts.source')}
              </th>
            </tr>
          </thead>
          <tbody>
            {s.facts.map((f) => (
              <FactRow key={f.field} fact={f} name={fieldName(f.field)} value={value(f.field, f.value)} />
            ))}
          </tbody>
        </table>
      )}
      {s.unknown.length > 0 ? (
        <p className="mt-2 text-sm text-ink-muted">
          {t('voiceAgent.facts.unknown', { fields: s.unknown.map(fieldName).join(', ') })}
        </p>
      ) : null}
      {heard.length > 0 ? (
        <p className="mt-2 text-sm text-ink-muted">{t('voiceAgent.facts.heard', { parts: heard.join(' · ') })}</p>
      ) : null}
    </Panel>
  );
}

function FactRow({ fact, name, value }: { fact: SentFact; name: string; value: string }) {
  const { t } = useTranslation();
  const src = fact.source;
  const tag = src ? (src.includes('operator') ? 'va-tag va-tag--operator' : src === 'llm' ? 'va-tag va-tag--llm' : 'va-tag') : '';
  return (
    <tr className={fact.fresh ? 'va-fresh border-b border-line' : 'border-b border-line'}>
      <td className="py-1.5 pr-3 align-top">{name}</td>
      <td className={src ? 'py-1.5 pr-3 align-top font-semibold' : 'py-1.5 pr-3 align-top text-ink-muted'}>
        {value}
        {fact.fresh ? <span className="sr-only"> ({t('voiceAgent.facts.changed')})</span> : null}
      </td>
      <td className="py-1.5 align-top">
        {src ? <span className={tag}>{t(`voiceAgent.source.${sourceKey(src)}`, { defaultValue: src })}</span> : null}
      </td>
    </tr>
  );
}

function OperatorBox({
  state: s,
  active,
  onConfirm,
}: {
  state: DeskState;
  active: boolean;
  onConfirm: (line: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const value = useValue(t);
  const inputId = useId();
  const hintId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [line, setLine] = useState('');
  const [busy, setBusy] = useState(false);
  const op = s.operator!;

  // A new request (or the same one again, with an error): clear the line and put the cursor there.
  useEffect(() => {
    setLine('');
    if (active) input.current?.focus();
  }, [op, active]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    await onConfirm(line);
    setBusy(false);
  }

  const proposed = Object.entries(op.fields)
    .map(([k, v]) => `${t(`voiceAgent.fields.${k}`, { defaultValue: k })} = ${value(k, v)}`)
    .join(' · ');
  return (
    <section className="border border-ink bg-warning-soft p-4" aria-labelledby={`${inputId}-title`}>
      <h2 id={`${inputId}-title`} className="mb-2 text-lg font-semibold text-ink">
        {t('voiceAgent.operator.title')}
      </h2>
      {op.notes.length > 0 ? (
        <ul className="mb-2 list-disc pl-5 text-[15px]">
          {op.notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      ) : null}
      {proposed ? <p className="text-sm text-ink-muted">{t('voiceAgent.operator.proposed', { fields: proposed })}</p> : null}
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => void submit(e)}>
        <div className="min-w-0 flex-1">
          <label htmlFor={inputId} className="mb-1 block font-semibold text-ink">
            {t('voiceAgent.operator.label')}
          </label>
          <TextInput
            id={inputId}
            ref={input}
            value={line}
            onChange={(e) => setLine(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            aria-describedby={hintId}
            placeholder="immunodeficiency=moderate age_years=55"
          />
        </div>
        <Button type="submit" variant="primary" loading={busy}>
          {t('voiceAgent.operator.confirm')}
        </Button>
      </form>
      <p id={hintId} className="mt-2 text-sm text-ink-muted">
        {t('voiceAgent.operator.hint')}
      </p>
      {op.error ? (
        <p className="mt-2 text-sm font-semibold text-error" role="alert">
          {op.error}
        </p>
      ) : null}
    </section>
  );
}

function QuestionPanel({ state: s }: { state: DeskState }) {
  const { t } = useTranslation();
  const q = s.question!;
  return (
    <section className="border border-ink p-4" aria-labelledby="voice-engine-question">
      <h2 id="voice-engine-question" className="mb-1 text-lg font-semibold text-ink">
        {t('voiceAgent.question.title')}
      </h2>
      {q.id ? <p className="text-sm text-ink-muted">{t(`voiceAgent.fields.${q.id}`, { defaultValue: q.id })}</p> : null}
      <p className="font-semibold text-ink">{q.text}</p>
      {q.options.length > 0 ? (
        <ul className="mt-1 list-disc pl-5 text-[15px] text-ink-muted" aria-label={t('voiceAgent.question.options')}>
          {q.options.map((o, i) => (
            <li key={i}>{o}</li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function VerdictsPanel({ verdicts }: { verdicts: VerdictCard[] }) {
  const { t } = useTranslation();
  return (
    <Panel as="section" title={t('voiceAgent.verdicts.title')}>
      {verdicts.length === 0 ? <p className="text-ink-muted">{t('voiceAgent.verdicts.none')}</p> : null}
      <div className="space-y-3">
        {verdicts.map((v, i) => {
          const flipped = Object.keys(v.changed).length > 0;
          const vaccine = v.label || (v.vaccine ? t(`vaccines.${v.vaccine}`, { defaultValue: v.vaccine }) : '');
          return (
            <article key={`${v.vaccine}-${i}`} className={flipped ? 'va-card va-card--flipped' : 'va-card'}>
              <header className="flex flex-wrap items-baseline gap-3 px-3.5 py-2.5">
                <h3 className="font-bold text-ink">{vaccine}</h3>
                <span className={`va-tone-${toneOfValue(v.status, 'later')} font-semibold`}>{showValue(v.status)}</span>
                {flipped ? <span className="ml-auto bg-[var(--flash)] px-2 text-[13px] font-semibold">{t('voiceAgent.verdicts.changed')}</span> : null}
              </header>
              <div className="va-cells">
                {CELL_KEYS.map((key) => {
                  const c = v.cells[key];
                  const was = key in v.changed;
                  return (
                    <div key={key} className={was ? 'va-cell va-cell--changed' : 'va-cell'}>
                      <div className="text-xs uppercase tracking-wider text-ink-muted">{t(`voiceAgent.cells.${key}`)}</div>
                      <div className="font-bold">
                        {was ? (
                          <span className="va-was">
                            <span className="sr-only">{t('voiceAgent.verdicts.was', { value: showValue(v.changed[key]) })} </span>
                            <span aria-hidden="true">{showValue(v.changed[key])}</span>
                          </span>
                        ) : null}
                        <span className={`va-tone-${toneOfValue(c?.value)}`}>{showValue(c?.value ?? null)}</span>
                      </div>
                      {c?.rule_id ? <div className="break-all text-[13px] text-ink-muted">{c.rule_id}</div> : null}
                    </div>
                  );
                })}
              </div>
            </article>
          );
        })}
      </div>
    </Panel>
  );
}

function TimingsPanel({ state: s }: { state: DeskState }) {
  const { t } = useTranslation();
  return (
    <Panel as="section" title={t('voiceAgent.timings.title')}>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-[15px]">
          <thead>
            <tr className="border-b border-line text-sm text-ink-muted">
              <th scope="col" className="py-1 pr-3 font-semibold">
                {t('voiceAgent.timings.turn')}
              </th>
              {TIMING_KEYS.map((k) => (
                <th key={k} scope="col" className="va-num py-1 pr-3 font-semibold">
                  {t(`voiceAgent.timings.${k}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s.timings.map((row, i) => (
              <tr key={i} className="border-b border-line">
                <td className="py-1 pr-3">{row.turn}</td>
                {TIMING_KEYS.map((k) => (
                  <td key={k} className="va-num py-1 pr-3">
                    {msText(row[k])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
