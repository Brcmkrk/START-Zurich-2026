import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Question } from '../../types/api';
import { REFERENCE_DATE } from '../../lib/config';
import { fmtDate, keepPunct, type Lang } from './format';
import { COUNTER_NS } from './strings';
import type { Preview } from './useCounter';
import type { MetaLists } from './useMeta';

interface Props {
  question: Question | null | undefined;
  /** The engine gave a decision. Without one nothing was assessed, so nothing is called known or answered. */
  decided?: boolean;
  /** The question named only vaccines this tool does not assess. */
  scopeOnly?: boolean;
  /** No decision, and the engine said why in words beside the rail (Liechtenstein, a medicine question, after-care). */
  answered?: boolean;
  /** Booklet entries no vaccine or date was assigned to yet: the answers are provisional until then. */
  unread?: number;
  /** Booklet pages still being read: answers may still change. */
  reading?: boolean;
  /** Answers still open (needs_info) when no question is left. */
  openCount: number;
  missing: ('canton' | 'age')[];
  previews: (Preview | null)[] | null;
  meta: MetaLists | undefined;
  busy: boolean;
  /** The earliest day a past date can be (the birth date): the engine refuses a dose dated before it. */
  minDate?: string | null;
  lang?: Lang;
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
  decided = true,
  scopeOnly = false,
  answered = false,
  unread = 0,
  reading = false,
  openCount,
  missing,
  previews,
  meta,
  busy,
  minDate = null,
  lang = 'de',
  onAnswer,
  onSetFact,
  onPreview,
}: Props) {
  const { t } = useTranslation(COUNTER_NS);
  const headId = useId();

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

  if (!question && !decided) {
    return (
      <section className="cx-q" data-tone="none" aria-labelledby={headId}>
        <h2 id={headId} className="cx-q-text">
          {t('noVerdict')}
        </h2>
        <p className="cx-q-sub">
          {scopeOnly ? t('noVerdictScope') : answered ? t('noVerdictAnswered') : t('noVerdictSub')}
        </p>
      </section>
    );
  }

  if (!question && (unread || reading)) {
    // answers that can still move are never called settled
    return (
      <section className="cx-q" data-tone="open" aria-labelledby={headId}>
        <h2 id={headId} className="cx-q-text">
          {unread ? t('unreadRail', { count: unread }) : t('readingRail')}
        </h2>
        <p className="cx-q-sub">{unread ? t('unreadRailSub') : t('readingRailSub')}</p>
      </section>
    );
  }

  if (!question) {
    return (
      <section className="cx-q" data-tone="done" aria-labelledby={headId}>
        <h2 id={headId} className="cx-q-text">
          {openCount ? t('restOpen', { count: openCount }) : t('allAnswered')}
        </h2>
        <p className="cx-q-sub">{openCount ? t('restOpenSub') : t('allAnsweredSub')}</p>
      </section>
    );
  }

  // I1: input "date" asks for a date and still offers its options ("unknown"); older fields ending in date have none
  const isDate = question.input === 'date' || (!question.options?.length && /date$|\.date$/.test(question.field));
  return (
    <section className="cx-q" data-tone="open" aria-labelledby={headId} aria-busy={busy || undefined}>
      <p className="cx-q-kicker">{t('oneQuestion')}</p>
      <h2 id={headId} className="cx-q-text" tabIndex={-1}>
        {keepPunct(question.text)}
      </h2>
      <p className="cx-q-sub">{t('oneQuestionSub')}</p>
      {isDate ? (
        <DateAnswer
          // a new question starts with an empty field
          key={question.field}
          field={question.field}
          label={question.text}
          busy={busy}
          minDate={minDate}
          lang={lang}
          onSet={(v) => onAnswer(question.field, v)}
        />
      ) : null}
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
  return (
    <>
      <h2 id={headId} className="cx-q-text">
        <label htmlFor={id}>{t('needCanton')}</label>
      </h2>
      <select id={id} className="cx-select" defaultValue="" onChange={(e) => e.target.value && onPick(e.target.value)}>
        <option value="" disabled>
          {t('chooseCanton')}
        </option>
        {(meta?.cantons ?? []).map((c) => (
          <option key={c.code} value={c.code}>
            {c.name} ({c.code})
          </option>
        ))}
      </select>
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
      <h2 id={headId} className="cx-q-text">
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

function DateAnswer({
  field,
  label,
  busy = false,
  minDate = null,
  lang,
  onSet,
}: {
  field: string;
  label: string;
  busy?: boolean;
  minDate?: string | null;
  lang: Lang;
  onSet: (v: string) => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const [v, setV] = useState('');
  const errId = useId();
  const future = field === 'due_date';
  const min = future ? REFERENCE_DATE : (minDate ?? undefined);
  const max = future ? undefined : REFERENCE_DATE;
  // a typed date outside the range is named and not sent (the picker alone does not stop typing)
  const tooEarly = !!(v && min && v < min);
  const tooLate = !!(v && max && v > max);

  return (
    <form
      className="cx-inline cx-q-date"
      onSubmit={(e) => {
        e.preventDefault();
        if (v && !tooEarly && !tooLate) onSet(v);
      }}
    >
      <input
        className="cx-input"
        type="date"
        aria-label={label}
        value={v}
        min={min}
        max={max}
        aria-invalid={tooEarly || tooLate || undefined}
        aria-describedby={tooEarly || tooLate ? errId : undefined}
        onChange={(e) => setV(e.target.value)}
      />
      <button type="submit" className="cx-btn" disabled={!v || tooEarly || tooLate || busy}>
        {t('save')}
      </button>
      {tooEarly || tooLate ? (
        <p id={errId} className="cx-q-date-err">
          {future
            ? t(tooEarly ? 'dateBeforeToday' : 'dateAfterToday')
            : tooEarly
              ? t('dateBeforeBirth', { date: fmtDate(min!, lang) })
              : t('dateAfterToday')}
        </p>
      ) : null}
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
