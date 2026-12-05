import { useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Dose } from '../../types/api';
import { ACCEPTED_IMAGE_TYPES, REFERENCE_DATE } from '../../lib/config';
import { fmtDate, type Lang } from './format';
import { Crop } from './Crop';
import { noteText } from './BookletCheck';
import { doseKey, type BookletState, type UnreadEntry } from './model';
import type { MetaLists } from './useMeta';
import { COUNTER_NS } from './strings';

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
      <p className="cx-booklet-note" role={quiet ? undefined : 'status'}>
        {p ? t('bookletProgress', { page: Math.min(p.done + 1, p.total), total: p.total }) : t('bookletReading')}
      </p>
    );
  }
  if (!booklet.pages) return null;
  // A page the reader failed on was not read: it is counted once, as failed, never in "pages read".
  const read = booklet.pages - booklet.failed;
  const parts = [
    read > 0 ? t('bookletSummary', { pages: read, count: counted }) : '',
    booklet.toCheck.length ? t('bookletPending', { count: booklet.toCheck.length }) : '',
    booklet.failed ? t('bookletFailed', { count: booklet.failed }) : '',
  ];
  return (
    <p className="cx-booklet-note" role={quiet ? undefined : 'status'}>
      {parts.filter(Boolean).join(' ')}
    </p>
  );
}

/**
 * A vaccine and a date as they stand in the booklet, typed by the pharmacist: to place an entry the reader could not
 * place, to add a dose it missed, or to correct one it misread. Nothing is sent before both are given.
 */
function DoseForm({
  meta,
  lang,
  busy,
  vaccine: v0,
  date: d0,
  submit,
  onSave,
  onCancel,
}: {
  meta: MetaLists | undefined;
  lang: Lang;
  busy: boolean;
  vaccine: string | null;
  date: string | null;
  submit: string;
  onSave: (vaccine: string, date: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const vId = useId();
  const dId = useId();
  const [vaccine, setVaccine] = useState(v0 ?? '');
  const [date, setDate] = useState(d0 ?? '');
  return (
    <form
      className="cx-doseform"
      onSubmit={(e) => {
        e.preventDefault();
        if (vaccine && date) onSave(vaccine, date);
      }}
    >
      <label htmlFor={vId}>{t('formVaccine')}</label>
      <select id={vId} className="cx-select" value={vaccine} onChange={(e) => setVaccine(e.target.value)} autoFocus>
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
      <input id={dId} className="cx-input" type="date" max={REFERENCE_DATE} value={date} onChange={(e) => setDate(e.target.value)} />
      <span className="cx-doseform-acts">
        <button type="submit" className="cx-btn" disabled={!vaccine || !date || busy}>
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
  onAssign,
  onDismiss,
}: {
  u: UnreadEntry;
  image: string | undefined;
  meta: MetaLists | undefined;
  lang: Lang;
  busy: boolean;
  onAssign: (id: string, vaccine: string, date: string) => void;
  onDismiss: (id: string) => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  const [open, setOpen] = useState(false);
  return (
    <li className="cx-unread-row">
      <span className="cx-unread-what">
        {t('bookletPage', { page: u.page })}: {u.text}
      </span>
      {open ? (
        <>
          <Crop src={image} crop={u.crop} label={t('cropLabel', { page: u.page, vaccine: u.text })} />
          <DoseForm
            meta={meta}
            lang={lang}
            busy={busy}
            vaccine={u.vaccine}
            date={u.date}
            submit={t('assignSave')}
            onSave={(v, d) => onAssign(u.id, v, d)}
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
}: {
  history: Dose[];
  booklet: BookletState;
  lang: Lang;
  meta: MetaLists | undefined;
  busy: boolean;
  onFiles: (files: File[]) => void;
  onDose: (index: number, keep: boolean) => void;
  onDrop: (key: string) => void;
  onAssign?: (id: string, vaccine: string, date: string) => void;
  onDismiss?: (id: string) => void;
  onAdd?: (vaccine: string, date: string) => void;
  onEdit?: (key: string, vaccine: string, date: string) => void;
}) {
  const { t } = useTranslation(COUNTER_NS);
  // doses from the booklet, and doses the person stated (the last-dose question): each can be changed or struck
  const doses = history.map((d, i) => ({ d, i })).filter(({ d }) => d.source === 'booklet' || d.source === 'patient');
  const fromBooklet = doses.filter(({ d }) => d.source === 'booklet').length;
  const checked = new Set(booklet.checked);
  const headingId = useId();
  /** The dose being corrected (its key), or "add" for a dose the reader missed. */
  const [editing, setEditing] = useState<string | null>(null);
  const label = (v: string) => meta?.vaccineLabel(v, lang) ?? v;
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
            const note = booklet.notes[key];
            if (editing === key)
              return (
                <li key={key} className="cx-dose cx-dose--edit">
                  <DoseForm
                    meta={meta}
                    lang={lang}
                    busy={busy}
                    vaccine={d.vaccine}
                    date={d.date}
                    submit={t('editSave')}
                    onSave={(v, date) => {
                      setEditing(null);
                      onEdit(key, v, date);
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
                      aria-label={t('editAria', { vaccine: label(d.vaccine), date: fmtDate(d.date, lang) })}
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
              </li>
            );
          })}
        </ul>
      ) : null}
      {booklet.unread.length ? (
        <div className="cx-unread">
          <p className="cx-booklet-note">{t('bookletUnread')}</p>
          <ul>
            {booklet.unread.map((u) => (
              <UnreadRow
                key={u.id}
                u={u}
                image={booklet.images[u.page]}
                meta={meta}
                lang={lang}
                busy={busy}
                onAssign={onAssign}
                onDismiss={onDismiss}
              />
            ))}
          </ul>
        </div>
      ) : null}
      {!booklet.reading ? (
        editing === 'add' ? (
          <DoseForm
            meta={meta}
            lang={lang}
            busy={busy}
            vaccine={null}
            date={null}
            submit={t('addSave')}
            onSave={(v, date) => {
              setEditing(null);
              onAdd(v, date);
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
