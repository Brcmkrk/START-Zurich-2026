import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { REFERENCE_DATE } from '../../lib/config';
import { fmtDate, type Lang } from './format';
import { Crop } from './Crop';
import { noteParts, type CheckEntry, type RowKey } from './model';
import { ProductField } from './ProductField';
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
  images = {},
  lang,
  meta,
  busy,
  minDate = null,
  onResolve,
}: {
  entries: CheckEntry[];
  /** The page photos on this device, by page number, for the crop of the entry. */
  images?: Record<number, string>;
  lang: Lang;
  meta: MetaLists | undefined;
  busy: boolean;
  /** The earliest day a dose can have (the birth date): a typed date before it is not taken. */
  minDate?: string | null;
  onResolve: (id: string, date: string | null, vaccine?: string, product?: string | null) => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const e = entries[0];
  if (!e) return null;
  // keyed by entry: a typed date never carries over to the next entry
  return (
    <CheckCard
      key={e.id}
      e={e}
      image={images[e.page]}
      total={entries.length}
      lang={lang}
      meta={meta}
      busy={busy}
      minDate={minDate}
      t={t}
      onResolve={onResolve}
    />
  );
}

/** The reader's note in the pharmacist's language (its own "written in the X table"), else as written. */
export function noteText(note: string, t: (key: string, o?: Record<string, unknown>) => string, label: (v: string) => string) {
  const p = noteParts(note);
  return p ? t('noteOtherTable', { vaccine: label(p.table) }) : note;
}

function CheckCard({
  e,
  image,
  total,
  lang,
  meta,
  busy,
  minDate,
  t,
  onResolve,
}: {
  e: CheckEntry;
  image: string | undefined;
  total: number;
  lang: Lang;
  meta: MetaLists | undefined;
  busy: boolean;
  minDate: string | null;
  t: (key: string, o?: Record<string, unknown>) => string;
  onResolve: (id: string, date: string | null, vaccine?: string, product?: string | null) => void;
}) {
  const headId = useId();
  const otherId = useId();
  const vaccineId = useId();
  const [other, setOther] = useState('');
  const [typing, setTyping] = useState(false);
  /** The vaccine the entry counts for: the reader's, or the one the pharmacist sees in the booklet. */
  const [chosen, setChosen] = useState(e.vaccine);
  /** The product as written: the reader's, corrected by the pharmacist (for pneumococcal the type decides). */
  const [product, setProduct] = useState(e.product ?? '');
  const label = (v: string) => meta?.vaccineLabel(v, lang) ?? v;
  const vaccine = label(e.vaccine);
  const resolve = (date: string) => onResolve(e.id, date, chosen, product.trim() || null);
  const year = e.year ?? null;
  // only a year is written: no day is offered as a reading, the date is typed (inside that year) or the entry struck
  const span =
    year == null
      ? null
      : { min: `${String(year).padStart(4, '0')}-01-01`, max: `${String(year).padStart(4, '0')}-12-31` };
  const max = span && span.max < REFERENCE_DATE ? span.max : REFERENCE_DATE;
  // the typed day lies inside the written year and never before the birth date
  const min = span && minDate ? (minDate > span.min ? minDate : span.min) : (span?.min ?? minDate ?? undefined);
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
      <Crop src={image} crop={e.crop} label={t('cropLabel', { page: e.page, vaccine })} />
      <div className="cx-check-vaccine">
        <label htmlFor={vaccineId}>{t('checkVaccine')}</label>
        <select
          id={vaccineId}
          className="cx-select"
          value={chosen}
          disabled={busy}
          onChange={(ev) => {
            // the printed product belongs to the vaccine read; another vaccine starts without it
            setProduct(ev.target.value === e.vaccine ? (e.product ?? '') : '');
            setChosen(ev.target.value);
          }}
        >
          {meta?.vaccines.some((v) => v.id === e.vaccine) ? null : <option value={e.vaccine}>{vaccine}</option>}
          {(meta?.vaccines ?? []).map((v) => (
            <option key={v.id} value={v.id}>
              {label(v.id)}
            </option>
          ))}
        </select>
        <ProductField vaccine={chosen} value={product} disabled={busy} onChange={setProduct} />
      </div>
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
                    {label(v)}: {rows.map((r) => t(ROW_KEY[r])).join(', ')}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>{t('checkYearNoDay')}</p>
          )}
          {e.note ? <p>{t('bookletNote', { note: noteText(e.note, t, label) })}</p> : null}
        </div>
      ) : e.doubts.length || e.note ? (
        <div className="cx-check-why">
          {e.doubts.length ? (
            <p>
              {t('checkWhy')} {e.doubts.map((d) => t(`doubt.${d}`)).join(', ')}
            </p>
          ) : null}
          {e.note ? <p>{t('bookletNote', { note: noteText(e.note, t, label) })}</p> : null}
        </div>
      ) : null}
      {/* the page this entry was read from, next to the choices: the pharmacist decides looking at the booklet */}
      <CounterLensViewer
        target={{ key: `check:${e.id}`, page: e.page, crop: e.crop, half: e.half, outline: e.outline, label: `${vaccine} · ${e.dateRaw || '?'}` }}
        compact
      />
      <p className="cx-check-ask">
        {year != null ? t('checkYearAsk') : e.dates.length > 1 ? t('checkWhich') : t('checkOne')}
      </p>
      <ul className="cx-opts">
        {(year != null ? [] : e.dates).map((d) => (
          <li key={d}>
            <button type="button" className="cx-opt" disabled={busy} onClick={() => resolve(d)}>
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
                if (other && !(minDate && other < minDate)) resolve(other);
              }}
            >
              <label htmlFor={otherId} className="cx-visually-hidden">
                {t('checkOtherLabel')}
              </label>
              <input
                id={otherId}
                className="cx-input"
                type="date"
                min={min}
                max={max}
                value={other}
                onChange={(ev) => setOther(ev.target.value)}
                autoFocus
              />
              <button type="submit" className="cx-btn" disabled={!other || !!(minDate && other < minDate) || busy}>
                {t('checkOtherSave')}
              </button>
              {other && minDate && other < minDate ? (
                <p className="cx-q-date-err">{t('dateBeforeBirth', { date: fmtDate(minDate, lang) })}</p>
              ) : null}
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
