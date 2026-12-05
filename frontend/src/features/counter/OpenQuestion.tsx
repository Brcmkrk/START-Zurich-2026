import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Question } from '../../types/api';
import { REFERENCE_DATE } from '../../lib/config';
import { keepPunct } from './format';
import { loadPharmacyCanton, savePharmacyCanton } from './pharmacy';
import { COUNTER_NS } from './strings';
import type { Preview } from './useCounter';
import type { MetaLists } from './useMeta';

interface Props {
  question: Question | null | undefined;
  /** Answers still open (needs_info) when no question is left. */
  openCount: number;
  missing: ('canton' | 'age')[];
  previews: (Preview | null)[] | null;
  meta: MetaLists | undefined;
  busy: boolean;
  onAnswer: (field: string, value: unknown) => void;
  onSetFact: (field: string, value: unknown) => void;
  onPreview: (index: number | null) => void;
}

/**
 * The one decisive question. Each answer shows how many answers it changes before it is chosen; pointing at it
 * previews the change in the sheet. With canton or age missing, those come first (nothing can be decided without them).
 */
export function OpenQuestion({
  question,
  openCount,
  missing,
  previews,
  meta,
  busy,
  onAnswer,
  onSetFact,
  onPreview,
}: Props) {
  const { t } = useTranslation(COUNTER_NS);
  const headId = useId();
  // What the card asks. When it changes and the control that answered went away with the old card (focus on
  // <body>), the new card's heading takes focus, so a keyboard or screen-reader user stays at the question.
  const asks = missing.length ? `missing:${missing[0]}` : question ? `q:${question.field}` : 'done';
  // the value asked before: compared, not counted, so React's double run of effects in development changes nothing
  const before = useRef(asks);
  useEffect(() => {
    if (before.current === asks) return;
    before.current = asks;
    const a = document.activeElement;
    if (a && a !== document.body) return;
    document.getElementById(headId)?.focus();
  }, [asks, headId]);

  if (missing.length) {
    return (
      <section className="cx-q" aria-labelledby={headId} data-tone="open">
        <p className="cx-q-kicker">{t('oneQuestion')}</p>
        {missing.includes('canton') ? (
          <CantonPicker headId={headId} meta={meta} onPick={(c) => onSetFact('canton', c)} />
        ) : (
          <AgeInput headId={headId} onSet={(n) => onSetFact('age_years', n)} />
        )}
      </section>
    );
  }

  if (!question) {
    return (
      <section className="cx-q" data-tone="done" aria-labelledby={headId}>
        <h2 id={headId} className="cx-q-text" tabIndex={-1}>
          {openCount ? t('restOpen', { count: openCount }) : t('allAnswered')}
        </h2>
        <p className="cx-q-sub">{openCount ? t('restOpenSub') : t('allAnsweredSub')}</p>
      </section>
    );
  }

  const isDate = !question.options?.length && /date$|\.date$/.test(question.field);
  return (
    <section className="cx-q" data-tone="open" aria-labelledby={headId} aria-busy={busy || undefined}>
      <p className="cx-q-kicker">{t('oneQuestion')}</p>
      <h2 id={headId} className="cx-q-text" tabIndex={-1}>
        {keepPunct(question.text)}
      </h2>
      <p className="cx-q-sub">{t('oneQuestionSub')}</p>
      {question.options?.length ? (
        <ul className="cx-opts" onMouseLeave={() => onPreview(null)}>
          {question.options.map((o, i) => {
            const p = previews?.[i];
            const n = p?.keys.size;
            return (
              <li key={String(o.value) + i}>
                <button
                  type="button"
                  className="cx-opt"
                  disabled={busy}
                  onClick={() => onAnswer(question.field, o.value)}
                  onMouseEnter={() => onPreview(i)}
                  onFocus={() => onPreview(i)}
                  onBlur={() => onPreview(null)}
                >
                  <OptionLabel label={o.label} />
                  <span className="cx-opt-n" data-zero={n === 0 || undefined}>
                    {n == null ? '' : n === 0 ? t('changesNone') : t('changes', { count: n })}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : isDate ? (
        <DateAnswer field={question.field} label={question.text} onSet={(v) => onAnswer(question.field, v)} />
      ) : null}
    </section>
  );
}

function CantonPicker({
  headId,
  meta,
  onPick,
}: {
  headId: string;
  meta: MetaLists | undefined;
  onPick: (c: string) => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const id = useId();
  const [stored, setStored] = useState(loadPharmacyCanton);
  const [remember, setRemember] = useState(false);
  const select = useRef<HTMLSelectElement>(null);
  // only a canton the engine knows is offered; a stale or edited value shows no button
  const home = meta?.cantons.find((c) => c.code === stored);
  return (
    <>
      <h2 id={headId} className="cx-q-text" tabIndex={-1}>
        <label htmlFor={id}>{t('needCanton')}</label>
      </h2>
      {home ? (
        <div className="cx-inline cx-home">
          <button type="button" className="cx-btn" onClick={() => onPick(home.code)}>
            {t('pharmacyCanton', { name: home.name })}
          </button>
          <button
            type="button"
            className="cx-link"
            onClick={() => {
              savePharmacyCanton(null);
              setStored(null);
              setRemember(false);
              // the link goes away with the button: the canton list keeps the focus
              select.current?.focus();
            }}
          >
            {t('pharmacyCantonChange')}
          </button>
        </div>
      ) : null}
      <select
        id={id}
        ref={select}
        className="cx-select"
        defaultValue=""
        onChange={(e) => {
          const c = e.target.value;
          if (!c) return;
          // only a tick the pharmacist can see counts: with the button shown there is no box
          if (remember && !home) savePharmacyCanton(c);
          onPick(c);
        }}
      >
        <option value="" disabled>
          {t('chooseCanton')}
        </option>
        {(meta?.cantons ?? []).map((c) => (
          <option key={c.code} value={c.code}>
            {c.name} ({c.code})
          </option>
        ))}
      </select>
      {home ? null : (
        <label className="cx-remember">
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
          {t('rememberCanton')}
        </label>
      )}
    </>
  );
}

function AgeInput({ headId, onSet }: { headId: string; onSet: (n: number) => void }) {
  const { t } = useTranslation(COUNTER_NS);
  const id = useId();
  const [v, setV] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(v);
        if (Number.isInteger(n) && n >= 0 && n <= 120) onSet(n);
      }}
    >
      <h2 id={headId} className="cx-q-text" tabIndex={-1}>
        <label htmlFor={id}>{t('needAge')}</label>
      </h2>
      <div className="cx-inline">
        <input
          id={id}
          className="cx-input"
          inputMode="numeric"
          type="number"
          min={0}
          max={120}
          value={v}
          onChange={(e) => setV(e.target.value)}
        />
        <button type="submit" className="cx-btn">
          {t('save')}
        </button>
      </div>
      <p className="cx-q-sub">{t('ageInput')}</p>
    </form>
  );
}

function DateAnswer({ field, label, onSet }: { field: string; label: string; onSet: (v: string) => void }) {
  const { t } = useTranslation(COUNTER_NS);
  const [v, setV] = useState('');
  const future = field === 'due_date';
  return (
    <form
      className="cx-inline"
      onSubmit={(e) => {
        e.preventDefault();
        if (v) onSet(v);
      }}
    >
      <input
        className="cx-input"
        type="date"
        aria-label={label}
        value={v}
        min={future ? REFERENCE_DATE : undefined}
        max={future ? undefined : REFERENCE_DATE}
        onChange={(e) => setV(e.target.value)}
      />
      <button type="submit" className="cx-btn">
        {t('save')}
      </button>
    </form>
  );
}

/** "Ja (z. B. Methotrexat, HIV)" -> the answer in bold and its examples underneath. */
function OptionLabel({ label }: { label: string }) {
  const m = /^(.*?)\s*\((.+)\)\s*$/.exec(label);
  return (
    <span className="cx-opt-label">
      <span className="cx-opt-main">{m ? m[1] : label}</span>
      {m ? <span className="cx-opt-detail">{m[2]}</span> : null}
    </span>
  );
}
