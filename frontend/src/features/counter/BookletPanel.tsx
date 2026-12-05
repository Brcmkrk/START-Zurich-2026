import { useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { Dose } from '../../types/api';
import { ACCEPTED_IMAGE_TYPES, READER_CONTEXT, REFERENCE_DATE } from '../../lib/config';
import { fmtDate, type Lang } from './format';
import { Crop } from './Crop';
import { noteText } from './BookletCheck';
import { doseKey, startProduct, type BookletState, type UnreadEntry } from './model';
import type { MetaLists } from './useMeta';
import { COUNTER_NS } from './strings';
import { CounterLensViewer, ShowInBookletButton, type LensTarget } from '../evidence-lens/counter/CounterLens';
import { BookletReading } from './BookletReading';
import { ProductField } from './ProductField';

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
export function BookletStatus({
  booklet,
  counted,
  quiet = false,
}: {
  booklet: BookletState;
  counted: number;
  /** Not a live region: the case screen announces the read once, in its banner above the answers. */
  quiet?: boolean;
}) {
  const { t } = useTranslation(COUNTER_NS);
  if (booklet.reading) {
    const p = booklet.progress;
    return (
      <>
        <p className="cx-booklet-note" role={quiet ? undefined : 'status'}>
          {p
            ? t('bookletProgress', { page: Math.min(p.done + 1, p.total), total: p.total, ...READER_CONTEXT })
            : t('bookletReading', READER_CONTEXT)}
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
    <p className="cx-booklet-note" role={quiet ? undefined : 'status'}>
      {parts.filter(Boolean).join(' ')}
    </p>
  );
}

/** A typed product, or null for an empty field. */
const productOf = (p: string) => p.trim() || null;

/**
 * A vaccine, a date and the product as they stand in the booklet, typed by the pharmacist: to place an entry the
 * reader could not place, to add a dose it missed, or to correct one it misread. Nothing is sent before vaccine and
 * date are given. A vaccine changed away from the one read clears the printed product: the engine would otherwise
 * count it for the product's own vaccine too (a Boostrix line counts for pertussis).
 */
function DoseForm({
  meta,
  lang,
  busy,
  vaccine: v0,
  date: d0,
  product: p0 = null,
  fromSecondRead = false,
  minDate = null,
  submit,
  onSave,
  onCancel,
}: {
  meta: MetaLists | undefined;
  lang: Lang;
  busy: boolean;
  vaccine: string | null;
  date: string | null;
  product?: string | null;
  fromSecondRead?: boolean;
  /** The earliest day a dose can have (the birth date): the engine refuses one before it. */
  minDate?: string | null;
  submit: string;
  onSave: (vaccine: string, date: string, product: string | null) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const vId = useId();
  const dId = useId();
  const errId = useId();
  const [vaccine, setVaccine] = useState(v0 ?? '');
  const [date, setDate] = useState(d0 ?? '');
  const [product, setProduct] = useState(p0 ?? '');
  const tooEarly = !!(date && minDate && date < minDate);
  const tooLate = !!(date && date > REFERENCE_DATE);
  return (
    <form
      className="cx-doseform"
      onSubmit={(e) => {
        e.preventDefault();
        if (vaccine && date && !tooEarly && !tooLate) onSave(vaccine, date, productOf(product));
      }}
    >
      <label htmlFor={vId}>{t('formVaccine')}</label>
      <select
        id={vId}
        className="cx-select"
        value={vaccine}
        onChange={(e) => {
          const next = e.target.value;
          // the product read with another vaccine does not belong to the one chosen now
          if (v0) setProduct(next === v0 ? (p0 ?? '') : '');
          setVaccine(next);
        }}
        autoFocus
      >
        <option value="" disabled>
          {t('formChooseVaccine')}
        </option>
        {(meta?.vaccines ?? []).map((m) => (
          <option key={m.id} value={m.id}>
            {meta?.vaccineLabel(m.id, lang) ?? m.id}
          </option>
        ))}
      </select>
      <label htmlFor={dId}>{t('formDate')}</label>
      <input
        id={dId}
        className="cx-input"
        type="date"
        min={minDate ?? undefined}
        max={REFERENCE_DATE}
        value={date}
        aria-invalid={tooEarly || tooLate || undefined}
        aria-describedby={tooEarly || tooLate ? errId : undefined}
        onChange={(e) => setDate(e.target.value)}
      />
      {tooEarly || tooLate ? (
        <p id={errId} className="cx-doseform-hint" data-tone="stop">
          {tooEarly ? t('dateBeforeBirth', { date: fmtDate(minDate!, lang) }) : t('dateAfterToday')}
        </p>
      ) : null}
      <ProductField vaccine={vaccine} value={product} fromSecondRead={fromSecondRead && product === (p0 ?? '')} onChange={setProduct} />
      <span className="cx-doseform-acts">
        <button type="submit" className="cx-btn" disabled={!vaccine || !date || tooEarly || tooLate || busy}>
          {submit}
        </button>
        <button type="button" className="cx-link" onClick={onCancel}>
          {t('cancel')}
        </button>
      </span>
    </form>
  );
}

/** One entry the reader could not place: what it read, the photo crop, and the pharmacist's two ways out. */
function UnreadRow({
  u,
  image,
  meta,
  lang,
  busy,
  minDate,
  onAssign,
  onDismiss,
  lens = null,
}: {
  u: UnreadEntry;
  image: string | undefined;
  meta: MetaLists | undefined;
  lang: Lang;
  busy: boolean;
  minDate: string | null;
  onAssign: (id: string, vaccine: string, date: string, product: string | null) => void;
  onDismiss: (id: string) => void;
  /** The evidence lens button that opens the page this entry stands on. */
  lens?: ReactNode;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const [open, setOpen] = useState(false);
  // a first read that named no known vaccine, read again as the same word: the second read is the better start
  const start = startProduct(u);
  return (
    <li className="cx-unread-row">
      <span className="cx-unread-what">
        {t('bookletPage', { page: u.page })}: {u.text}
      </span>
      {u.secondRead ? <span className="cx-unread-second">{t('secondRead', { name: u.secondRead })}</span> : null}
      {lens}
      {open ? (
        <>
          <Crop src={image} crop={u.crop} label={t('cropLabel', { page: u.page, vaccine: u.text })} />
          <DoseForm
            meta={meta}
            lang={lang}
            busy={busy}
            vaccine={u.vaccine}
            date={u.date}
            product={start.product}
            fromSecondRead={start.fromSecondRead}
            minDate={minDate}
            submit={t('assignSave')}
            onSave={(v, d, p) => onAssign(u.id, v, d, p)}
            onCancel={() => setOpen(false)}
          />
        </>
      ) : (
        <span className="cx-dose-act">
          <button type="button" className="cx-link" disabled={busy} onClick={() => setOpen(true)}>
            {t('assign')}
          </button>
          <button type="button" className="cx-link" disabled={busy} onClick={() => onDismiss(u.id)}>
            {t('unreadDismiss')}
          </button>
        </span>
      )}
    </li>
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
  onAssign = () => undefined,
  onDismiss = () => undefined,
  onAdd = () => undefined,
  onEdit = () => undefined,
  minDate = null,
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
  onAssign?: (id: string, vaccine: string, date: string, product: string | null) => void;
  onDismiss?: (id: string) => void;
  onAdd?: (vaccine: string, date: string, product: string | null) => void;
  onEdit?: (key: string, vaccine: string, date: string, product: string | null) => void;
  /** The earliest day a dose can have (birth date, or the earliest the age allows). */
  minDate?: string | null;
  /** Counts a row the booklet shows crossed out (the pharmacist's choice). */
  onCount: (id: string) => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  // doses from the booklet, and doses the person stated (the last-dose question): each can be changed or struck
  const doses = history.map((d, i) => ({ d, i })).filter(({ d }) => d.source === 'booklet' || d.source === 'patient');
  const fromBooklet = doses.filter(({ d }) => d.source === 'booklet').length;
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
    const src = booklet.sources[key] ?? (y ? { page: y.page, crop: y.crop ?? null, half: y.half, outline: y.outline } : null);
    if (!src) return null;
    const label = `${meta?.vaccineLabel(d.vaccine, lang) ?? d.vaccine} · ${dateOf(d, key)}`;
    return { key: `dose:${key}`, page: src.page, crop: src.crop, half: src.half, outline: src.outline, label };
  };
  /** The dose being corrected (its key), or "add" for a dose the reader missed. */
  const [editing, setEditing] = useState<string | null>(null);
  const label = (v: string) => meta?.vaccineLabel(v, lang) ?? v;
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
      <BookletStatus booklet={booklet} counted={fromBooklet} quiet />
      {doses.length ? (
        <ul className="cx-doses">
          {doses.map(({ d, i }) => {
            const key = doseKey(d);
            const note = booklet.notes[key] ?? yearOf(key)?.note;
            const target = doseTarget(d, key);
            if (editing === key)
              return (
                <li key={key} className="cx-dose cx-dose--edit">
                  <DoseForm
                    meta={meta}
                    lang={lang}
                    busy={busy}
                    vaccine={d.vaccine}
                    date={yearOf(key) ? null : d.date}
                    product={d.product ?? null}
                    minDate={minDate}
                    submit={t('editSave')}
                    onSave={(v, date, p) => {
                      setEditing(null);
                      onEdit(key, v, date, p);
                    }}
                    onCancel={() => setEditing(null)}
                  />
                </li>
              );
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
                      {d.source === 'patient'
                        ? t('bookletStated')
                        : checked.has(key)
                          ? t('bookletChecked')
                          : t('bookletCounted')}
                    </span>
                    <button
                      type="button"
                      className="cx-link"
                      disabled={busy}
                      aria-label={t('editAria', { vaccine: label(d.vaccine), date: dateOf(d, key) })}
                      onClick={() => setEditing(key)}
                    >
                      {t('edit')}
                    </button>
                    <button type="button" className="cx-link" disabled={busy} onClick={() => onDrop(key)}>
                      {t('bookletDrop')}
                    </button>
                  </span>
                )}
                {note ? <span className="cx-dose-note">{t('bookletNote', { note: noteText(note, t, label) })}</span> : null}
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
                      target={{ key: `year:${y.id}`, page: y.page, crop: y.crop, half: y.half, outline: y.outline, label: `${what} · ${date}` }}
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
                      target={{ key: `crossed:${c.id}`, page: c.page, crop: c.crop, half: c.half, outline: c.outline, label: `${what} · ${date}` }}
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
                      target={{ key: `other:${k}`, page: o.page, crop: o.crop, half: o.half, outline: o.outline, label: `${what} · ${date}` }}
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
            {booklet.unread.map((u) => (
              <UnreadRow
                key={u.id}
                u={u}
                image={booklet.pageUrls[u.page]}
                meta={meta}
                lang={lang}
                busy={busy}
                minDate={minDate}
                onAssign={onAssign}
                onDismiss={onDismiss}
                lens={
                  <ShowInBookletButton
                    target={{ key: `unread:${u.id}`, page: u.page, crop: u.crop, half: u.half, outline: u.outline, label: u.text }}
                    onShow={setShown}
                  />
                }
              />
            ))}
          </ul>
        </div>
      ) : null}
      {shown ? <CounterLensViewer target={shown} onClose={() => setShown(null)} scrollIntoView /> : null}
      {!booklet.reading ? (
        editing === 'add' ? (
          <DoseForm
            meta={meta}
            lang={lang}
            busy={busy}
            vaccine={null}
            date={null}
            minDate={minDate}
            submit={t('addSave')}
            onSave={(v, date, p) => {
              setEditing(null);
              onAdd(v, date, p);
            }}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <button type="button" className="cx-link cx-dose-add" disabled={busy} onClick={() => setEditing('add')}>
            + {t('addDose')}
          </button>
        )
      ) : null}
    </section>
  );
}
