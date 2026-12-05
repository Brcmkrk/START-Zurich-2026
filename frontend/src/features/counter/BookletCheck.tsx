import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { REFERENCE_DATE } from '../../lib/config';
import { fmtDate, type Lang } from './format';
import { Crop } from './Crop';
import { noteParts, type CheckEntry } from './model';
import type { MetaLists } from './useMeta';
import { COUNTER_NS } from './strings';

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
  onResolve,
}: {
  entries: CheckEntry[];
  /** The page photos on this device, by page number, for the crop of the entry. */
  images?: Record<number, string>;
  lang: Lang;
  meta: MetaLists | undefined;
  busy: boolean;
  onResolve: (id: string, date: string | null, vaccine?: string) => void;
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
  t,
  onResolve,
}: {
  e: CheckEntry;
  image: string | undefined;
  total: number;
  lang: Lang;
  meta: MetaLists | undefined;
  busy: boolean;
  t: (key: string, o?: Record<string, unknown>) => string;
  onResolve: (id: string, date: string | null, vaccine?: string) => void;
}) {
  const headId = useId();
  const otherId = useId();
  const vaccineId = useId();
  const [other, setOther] = useState('');
  const [typing, setTyping] = useState(false);
  /** The vaccine the entry counts for: the reader's, or the one the pharmacist sees in the booklet. */
  const [chosen, setChosen] = useState(e.vaccine);
  const label = (v: string) => meta?.vaccineLabel(v, lang) ?? v;
  const vaccine = label(e.vaccine);
  const resolve = (date: string) => onResolve(e.id, date, chosen);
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
        <select id={vaccineId} className="cx-select" value={chosen} disabled={busy} onChange={(ev) => setChosen(ev.target.value)}>
          {meta?.vaccines.some((v) => v.id === e.vaccine) ? null : <option value={e.vaccine}>{vaccine}</option>}
          {(meta?.vaccines ?? []).map((v) => (
            <option key={v.id} value={v.id}>
              {label(v.id)}
            </option>
          ))}
        </select>
      </div>
      {e.doubts.length || e.note ? (
        <div className="cx-check-why">
          {e.doubts.length ? (
            <p>
              {t('checkWhy')} {e.doubts.map((d) => t(`doubt.${d}`)).join(', ')}
            </p>
          ) : null}
          {e.note ? <p>{t('bookletNote', { note: noteText(e.note, t, label) })}</p> : null}
        </div>
      ) : null}
      <p className="cx-check-ask">{e.dates.length > 1 ? t('checkWhich') : t('checkOne')}</p>
      <ul className="cx-opts">
        {e.dates.map((d) => (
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
                if (other) resolve(other);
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
