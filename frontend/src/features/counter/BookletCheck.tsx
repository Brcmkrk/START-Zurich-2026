import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { REFERENCE_DATE } from '../../lib/config';
import { fmtDate, type Lang } from './format';
import type { CheckEntry, RowKey } from './model';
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
  const year = e.year ?? null;
  // only a year is written: no day is offered as a reading, the date is typed (inside that year) or the entry struck
  const span =
    year == null
      ? null
      : { min: `${String(year).padStart(4, '0')}-01-01`, max: `${String(year).padStart(4, '0')}-12-31` };
  const max = span && span.max < REFERENCE_DATE ? span.max : REFERENCE_DATE;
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
      {year != null ? (
        <div className="cx-check-why cx-check-year">
          <p>{t('checkYear', { year })}</p>
          {e.sameYear ? (
            <p>{t('checkYearTwice')}</p>
          ) : e.depends?.length ? (
            <>
              <p>{t('checkYearDepends')}</p>
              <ul className="cx-check-depends">
                {dependsByVaccine(e.depends).map(([v, rows]) => (
                  <li key={v}>
                    {meta?.vaccineLabel(v, lang) ?? v}: {rows.map((r) => t(ROW_KEY[r])).join(', ')}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>{t('checkYearNoDay')}</p>
          )}
          {e.note ? <p>{t('bookletNote', { note: e.note })}</p> : null}
        </div>
      ) : e.doubts.length || e.note ? (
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
        target={{ key: `check:${e.id}`, page: e.page, crop: e.crop, label: `${vaccine} · ${e.dateRaw || '?'}` }}
        compact
      />
      <p className="cx-check-ask">
        {year != null ? t('checkYearAsk') : e.dates.length > 1 ? t('checkWhich') : t('checkOne')}
      </p>
      <ul className="cx-opts">
        {(year != null ? [] : e.dates).map((d) => (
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
                min={span?.min}
                max={max}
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
              {year != null ? t('checkType') : t('checkOther')}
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

const ROW_KEY: Record<RowKey, string> = {
  recommended: 'rowRec',
  pharmacy: 'rowPh',
  'coverage.today': 'rowToday',
  'coverage.from_2027_01_01': 'row27',
};

/** Cell keys ("dtp_booster.coverage.today") grouped by vaccine, in order. */
function dependsByVaccine(keys: string[]): [string, RowKey[]][] {
  const out = new Map<string, RowKey[]>();
  for (const k of keys) {
    const at = k.indexOf('.');
    const row = k.slice(at + 1) as RowKey;
    if (at < 0 || !(row in ROW_KEY)) continue;
    const v = k.slice(0, at);
    out.set(v, [...(out.get(v) ?? []), row]);
  }
  return [...out];
}
