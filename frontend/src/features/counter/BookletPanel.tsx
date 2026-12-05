import { useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Dose } from '../../types/api';
import { ACCEPTED_IMAGE_TYPES } from '../../lib/config';
import { fmtDate, type Lang } from './format';
import type { BookletState } from './model';
import type { MetaLists } from './useMeta';
import { COUNTER_NS } from './strings';

/** The file control for booklet scans: one button, several images, read when chosen. */
export function BookletPick({
  busy,
  label,
  onFiles,
}: {
  busy: boolean;
  label: string;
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
      <button type="button" className="cx-btn" disabled={busy} onClick={() => input.current?.click()}>
        {label}
      </button>
    </>
  );
}

/**
 * The case's doses from the booklet: each one read from a scan is marked "to check" until the pharmacist confirms it
 * or strikes it (the engine already asks about the one that changes an answer). Entries the reader could not turn into
 * a dated vaccine are listed as read, for a look at the booklet.
 */
export function BookletPanel({
  history,
  booklet,
  lang,
  meta,
  busy,
  onFiles,
  onDose,
}: {
  history: Dose[];
  booklet: BookletState;
  lang: Lang;
  meta: MetaLists | undefined;
  busy: boolean;
  onFiles: (files: File[]) => void;
  onDose: (index: number, keep: boolean) => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const doses = history.map((d, i) => ({ d, i })).filter(({ d }) => d.source === 'booklet');
  const headingId = useId();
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
      {booklet.reading ? (
        <p className="cx-booklet-note" role="status">
          {t('bookletReading')}
        </p>
      ) : null}
      {booklet.pages && !booklet.reading ? (
        <p className="cx-booklet-note" role="status">
          {t('bookletSummary', { pages: booklet.pages, count: doses.length })}
          {booklet.failed ? ` ${t('bookletFailed', { count: booklet.failed })}` : ''}
        </p>
      ) : null}
      {doses.length ? (
        <ul className="cx-doses">
          {doses.map(({ d, i }) => (
            <li key={`${d.vaccine}|${d.date}`} className="cx-dose" data-confirmed={d.confirmed !== false}>
              <span className="cx-dose-what">
                {meta?.vaccineLabel(d.vaccine, lang) ?? d.vaccine}
                {d.product ? <span className="cx-dose-product"> · {d.product}</span> : null}
              </span>
              <span className="cx-dose-date">{fmtDate(d.date, lang)}</span>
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
                <span className="cx-dose-flag cx-dose-flag--ok">{t('bookletChecked')}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {booklet.unread.length ? (
        <div className="cx-unread">
          <p className="cx-booklet-note">{t('bookletUnread')}</p>
          <ul>
            {booklet.unread.map((u, k) => (
              <li key={k}>
                {t('bookletPage', { page: u.page })}: {u.text}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
