import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { REFERENCE_DATE } from '../../lib/config';
import { fmtDate, type Lang } from './format';
import type { CheckEntry } from './model';
import type { MetaLists } from './useMeta';
import { COUNTER_NS } from './strings';
import { CounterLensViewer } from '../evidence-lens/counter/CounterLens';

/**
 * The booklet entries the reader is not sure of, asked one at a time in the place of the engine's question: the
 * pharmacist keeps the date that stands in the booklet (one of the readings, or another typed in) or strikes the
 * entry. Until then the entry is not sent, so no answer rests on it.
 */
export function BookletCheck({
  entries,
  lang,
  meta,
  busy,
  onResolve,
}: {
  entries: CheckEntry[];
  lang: Lang;
  meta: MetaLists | undefined;
  busy: boolean;
  onResolve: (id: string, date: string | null) => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const e = entries[0];
  if (!e) return null;
  // keyed by entry: a typed date never carries over to the next entry
  return <CheckCard key={e.id} e={e} total={entries.length} lang={lang} meta={meta} busy={busy} t={t} onResolve={onResolve} />;
}

function CheckCard({
  e,
  total,
  lang,
  meta,
  busy,
  t,
  onResolve,
}: {
  e: CheckEntry;
  total: number;
  lang: Lang;
  meta: MetaLists | undefined;
  busy: boolean;
  t: (key: string, o?: Record<string, unknown>) => string;
  onResolve: (id: string, date: string | null) => void;
}) {
  const headId = useId();
  const otherId = useId();
  const [other, setOther] = useState('');
  const [typing, setTyping] = useState(false);
  const vaccine = meta?.vaccineLabel(e.vaccine, lang) ?? e.vaccine;
  return (
    <section className="cx-q cx-check" data-tone="open" aria-labelledby={headId} aria-busy={busy || undefined}>
      <p className="cx-q-kicker">
        {t('checkHeading')}
        {total > 1 ? ` · ${t('checkCount', { n: 1, total })}` : ''}
      </p>
      <h2 id={headId} className="cx-q-text" tabIndex={-1}>
        {vaccine}
        {e.product ? <span className="cx-check-product"> · {e.product}</span> : null}
      </h2>
      <p className="cx-q-sub">
        {t('bookletPage', { page: e.page })} · {t('checkWritten', { raw: e.dateRaw || '?' })}
      </p>
      {e.doubts.length || e.note ? (
        <div className="cx-check-why">
          {e.doubts.length ? (
            <p>
              {t('checkWhy')} {e.doubts.map((d) => t(`doubt.${d}`)).join(', ')}
            </p>
          ) : null}
          {e.note ? <p>{t('bookletNote', { note: e.note })}</p> : null}
        </div>
      ) : null}
      {/* the page this entry was read from, next to the choices: the pharmacist decides looking at the booklet */}
      <CounterLensViewer
        target={{ key: `check:${e.id}`, page: e.page, crop: e.crop, half: e.half, label: `${vaccine} · ${e.dateRaw || '?'}` }}
        compact
      />
      <p className="cx-check-ask">{e.dates.length > 1 ? t('checkWhich') : t('checkOne')}</p>
      <ul className="cx-opts">
        {e.dates.map((d) => (
          <li key={d}>
            <button type="button" className="cx-opt" disabled={busy} onClick={() => onResolve(e.id, d)}>
              <span className="cx-opt-label">
                <span className="cx-opt-main">{fmtDate(d, lang)}</span>
              </span>
            </button>
          </li>
        ))}
        <li>
          {typing ? (
            <form
              className="cx-inline cx-check-other"
              onSubmit={(ev) => {
                ev.preventDefault();
                if (other) onResolve(e.id, other);
              }}
            >
              <label htmlFor={otherId} className="cx-visually-hidden">
                {t('checkOtherLabel')}
              </label>
              <input
                id={otherId}
                className="cx-input"
                type="date"
                max={REFERENCE_DATE}
                value={other}
                onChange={(ev) => setOther(ev.target.value)}
                autoFocus
              />
              <button type="submit" className="cx-btn" disabled={!other || busy}>
                {t('checkOtherSave')}
              </button>
            </form>
          ) : (
            <button type="button" className="cx-link" onClick={() => setTyping(true)}>
              {t('checkOther')}
            </button>
          )}
        </li>
        <li>
          <button type="button" className="cx-link cx-check-strike" disabled={busy} onClick={() => onResolve(e.id, null)}>
            {t('checkStrike')}
          </button>
        </li>
      </ul>
    </section>
  );
}
