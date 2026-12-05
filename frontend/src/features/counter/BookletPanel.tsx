import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Dose } from '../../types/api';
import { ACCEPTED_IMAGE_TYPES } from '../../lib/config';
import { fmtDate, type Lang } from './format';
import { doseKey, type BookletState } from './model';
import type { MetaLists } from './useMeta';
import { COUNTER_NS } from './strings';
import { CounterLensViewer, ShowInBookletButton, type LensTarget } from '../evidence-lens/counter/CounterLens';
import { BookletReading } from './BookletReading';

/** The file control for booklet scans: one button, several images, read when chosen. */
export function BookletPick({
  busy,
  label,
  primary = false,
  onFiles,
}: {
  busy: boolean;
  label: string;
  primary?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  return (
    <>
      <input
        ref={input}
        id={id}
        type="file"
        name="counter-scans"
        accept={ACCEPTED_IMAGE_TYPES.join(',')}
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) onFiles(files);
        }}
      />
      <button
        type="button"
        className={primary ? 'cx-btn cx-btn--primary' : 'cx-btn'}
        disabled={busy}
        onClick={() => input.current?.click()}
      >
        {label}
      </button>
    </>
  );
}

/** The reading line: which page is being read, or what the pages gave (doses, entries to confirm, failed pages). */
export function BookletStatus({ booklet, counted }: { booklet: BookletState; counted: number }) {
  const { t } = useTranslation(COUNTER_NS);
  if (booklet.reading) {
    const p = booklet.progress;
    return (
      <>
        <p className="cx-booklet-note" role="status">
          {p ? t('bookletProgress', { page: Math.min(p.done + 1, p.total), total: p.total }) : t('bookletReading')}
        </p>
        <BookletReading booklet={booklet} />
      </>
    );
  }
  if (!booklet.pages) return null;
  // A page the reader failed on was not read: it is counted once, as failed, never in "pages read".
  const read = booklet.pages - booklet.failed;
  const parts = [
    // every entry listed (assessed doses, entries to confirm, unread and not-assessed ones), and how many count
    read > 0
      ? t('bookletSummary', {
          pages: read,
          count:
            counted +
            booklet.toCheck.length +
            booklet.unread.length +
            booklet.other.length +
            booklet.crossed.length +
            booklet.years.filter((y) => y.state === 'wait').length,
          assessed: counted,
        })
      : '',
    booklet.toCheck.length ? t('bookletPending', { count: booklet.toCheck.length }) : '',
    booklet.failed ? t('bookletFailed', { count: booklet.failed }) : '',
  ];
  return (
    <p className="cx-booklet-note" role="status">
      {parts.filter(Boolean).join(' ')}
    </p>
  );
}

/**
 * The case's doses from the booklet. A dose the reader was sure of counts at once ("read"); one the pharmacist kept
 * from the check list is "confirmed". Each can be struck. Entries still to confirm are asked in the question rail and
 * counted here; entries the reader could not turn into a dated vaccine are listed as read, for a look at the booklet.
 */
export function BookletPanel({
  history,
  booklet,
  lang,
  meta,
  busy,
  onFiles,
  onDose,
  onDrop,
  onCount,
}: {
  history: Dose[];
  booklet: BookletState;
  lang: Lang;
  meta: MetaLists | undefined;
  busy: boolean;
  onFiles: (files: File[]) => void;
  onDose: (index: number, keep: boolean) => void;
  onDrop: (key: string) => void;
  /** Counts a row the booklet shows crossed out (the pharmacist's choice). */
  onCount: (id: string) => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const doses = history.map((d, i) => ({ d, i })).filter(({ d }) => d.source === 'booklet');
  const checked = new Set(booklet.checked);
  const headingId = useId();
  // the entry whose booklet page the evidence lens shows under the list (one at a time)
  const [shown, setShown] = useState<LensTarget | null>(null);
  // a dose counted from a year written alone: shown as that year, never as the day it is sent with
  const yearOf = (key: string) =>
    booklet.years.find((y) => y.state === 'counted' && y.date && doseKey({ vaccine: y.vaccine, date: y.date }) === key);
  const dateOf = (d: Dose, key: string) => {
    const y = yearOf(key);
    return y ? t('yearOnlyDate', { year: y.year }) : fmtDate(d.date, lang);
  };
  const doseTarget = (d: Dose, key: string): LensTarget | null => {
    const y = yearOf(key);
    const src = booklet.sources[key] ?? (y ? { page: y.page, crop: y.crop ?? null } : null);
    if (!src) return null;
    const label = `${meta?.vaccineLabel(d.vaccine, lang) ?? d.vaccine} · ${dateOf(d, key)}`;
    return { key: `dose:${key}`, page: src.page, crop: src.crop, label };
  };
  const waiting = booklet.years.filter((y) => y.state === 'wait');
  return (
    <section className="cx-booklet" aria-labelledby={headingId}>
      <div className="cx-booklet-head">
        <h2 id={headingId} className="cx-booklet-h">
          {t('bookletHeading')}
        </h2>
        <BookletPick
          busy={busy || booklet.reading}
          label={booklet.pages ? t('bookletAddMore') : t('bookletAdd')}
          onFiles={onFiles}
        />
      </div>
      <BookletStatus booklet={booklet} counted={doses.length} />
      {doses.length ? (
        <ul className="cx-doses">
          {doses.map(({ d, i }) => {
            const key = doseKey(d);
            const note = booklet.notes[key] ?? yearOf(key)?.note;
            const target = doseTarget(d, key);
            return (
              <li key={key} className="cx-dose" data-confirmed={d.confirmed !== false}>
                <span className="cx-dose-what">
                  {meta?.vaccineLabel(d.vaccine, lang) ?? d.vaccine}
                  {d.product ? <span className="cx-dose-product"> · {d.product}</span> : null}
                </span>
                <span className="cx-dose-date">{dateOf(d, key)}</span>
                {d.confirmed === false ? (
                  <span className="cx-dose-act">
                    <span className="cx-dose-flag">{t('bookletToCheck')}</span>
                    <button type="button" className="cx-link" disabled={busy} onClick={() => onDose(i, true)}>
                      {t('bookletConfirm')}
                    </button>
                    <button type="button" className="cx-link" disabled={busy} onClick={() => onDose(i, false)}>
                      {t('bookletDrop')}
                    </button>
                  </span>
                ) : (
                  <span className="cx-dose-act">
                    <span className="cx-dose-flag cx-dose-flag--ok">
                      {checked.has(key) ? t('bookletChecked') : t('bookletCounted')}
                    </span>
                    <button type="button" className="cx-link" disabled={busy} onClick={() => onDrop(key)}>
                      {t('bookletDrop')}
                    </button>
                  </span>
                )}
                {note ? <span className="cx-dose-note">{t('bookletNote', { note })}</span> : null}
                {target ? (
                  <span className="cx-dose-lens">
                    <ShowInBookletButton target={target} onShow={setShown} />
                  </span>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {waiting.length ? (
        <div className="cx-years">
          <p className="cx-booklet-note">{t('bookletYears')}</p>
          <ul className="cx-doses">
            {waiting.map((y) => {
              const what = meta?.vaccineLabel(y.vaccine, lang) ?? y.vaccine;
              const date = t('yearOnlyDate', { year: y.year });
              return (
                <li key={y.id} className="cx-dose" data-waiting="true">
                  <span className="cx-dose-what">
                    {what}
                    {y.product ? <span className="cx-dose-product"> · {y.product}</span> : null}
                  </span>
                  <span className="cx-dose-date">{date}</span>
                  <span className="cx-dose-act">
                    <span className="cx-dose-flag">{t('bookletYearsFlag')}</span>
                  </span>
                  <span className="cx-dose-lens">
                    <ShowInBookletButton
                      target={{ key: `year:${y.id}`, page: y.page, crop: y.crop, label: `${what} · ${date}` }}
                      onShow={setShown}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {booklet.crossed.length ? (
        <div className="cx-crossed">
          <p className="cx-booklet-note">{t('bookletCrossed')}</p>
          <ul className="cx-doses">
            {booklet.crossed.map((c) => {
              const what = c.product || (c.vaccine ? (meta?.vaccineLabel(c.vaccine, lang) ?? c.vaccine) : '?');
              const date = c.dateRaw || '?';
              return (
                <li key={c.id} className="cx-dose" data-crossed="true">
                  <span className="cx-dose-what">{what}</span>
                  <span className="cx-dose-date">{date}</span>
                  <span className="cx-dose-act">
                    <span className="cx-dose-flag">{t('bookletCrossedFlag')}</span>
                    {c.vaccine && c.dates.length ? (
                      <button type="button" className="cx-link" disabled={busy} onClick={() => onCount(c.id)}>
                        {t('bookletCountAnyway')}
                      </button>
                    ) : null}
                  </span>
                  {c.remark ? <span className="cx-dose-note">{t('bookletNote', { note: c.remark })}</span> : null}
                  <span className="cx-dose-lens">
                    <ShowInBookletButton
                      target={{ key: `crossed:${c.id}`, page: c.page, crop: c.crop, label: `${what} · ${date}` }}
                      onShow={setShown}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {booklet.other.length ? (
        <div className="cx-other">
          <p className="cx-booklet-note">{t('bookletOther')}</p>
          <ul className="cx-doses">
            {booklet.other.map((o, k) => {
              const date = o.date ? fmtDate(o.date, lang) : o.dateRaw;
              const what = o.product || o.heading || '?';
              return (
                <li key={k} className="cx-dose" data-other="true">
                  <span className="cx-dose-what">{what}</span>
                  <span className="cx-dose-date">{date}</span>
                  <span className="cx-dose-act">
                    <span className="cx-dose-flag">{t('bookletOtherFlag')}</span>
                  </span>
                  <span className="cx-dose-lens">
                    <ShowInBookletButton
                      target={{ key: `other:${k}`, page: o.page, crop: o.crop, label: `${what} · ${date}` }}
                      onShow={setShown}
                    />
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {booklet.unread.length ? (
        <div className="cx-unread">
          <p className="cx-booklet-note">{t('bookletUnread')}</p>
          <ul>
            {booklet.unread.map((u, k) => (
              <li key={k}>
                {t('bookletPage', { page: u.page })}: {u.text}{' '}
                <ShowInBookletButton
                  target={{ key: `unread:${k}`, page: u.page, crop: u.crop, label: u.text }}
                  onShow={setShown}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {shown ? <CounterLensViewer target={shown} onClose={() => setShown(null)} scrollIntoView /> : null}
    </section>
  );
}
