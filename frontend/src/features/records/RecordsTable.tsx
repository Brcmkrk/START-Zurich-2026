import { useRef, useState, type ReactNode } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Ban, Check, CheckCheck, ChevronDown, MapPin, Pencil, Plus, Trash2, Undo2, UserCheck } from 'lucide-react';
import { Alert, Button, cx, DemoBadge, VisuallyHidden } from '../../components/ui';
import { formatPartialDate, isValidPartialDate } from '../../lib/datePrecision';
import { UNCLEAR_REASON_KEYS } from '../../lib/api/bookletReader';
import { newId } from '../../lib/ids';
import type { BookletNote, RecordDraft, VerificationStatus } from '../assessment/model';
import type { AssessmentFormValues } from '../assessment/schema';
import { EvidenceLens } from '../evidence-lens/EvidenceLens';
import { EvidenceLensScope, useEvidenceLensOptional } from '../evidence-lens/EvidenceStore';
import { RecordEditor } from './RecordEditor';
import { RecordImageViewer } from './RecordImageViewer';
import { useRecords, type RemovedRecord } from './useRecords';
import { VerificationBadge } from './VerificationBadge';

export interface RecordsTableProps {
  /** manual = the pharmacist's own records (section 1); review = every record, read ones first (section 2). */
  variant: 'manual' | 'review';
}

/** A new, empty record typed by the pharmacist. Nothing is filled in on their behalf. */
export function newManualRecord(): RecordDraft {
  return {
    temporary_record_id: newId('rec'),
    vaccine_id: null,
    original_vaccine_name: null,
    antigen_components: [],
    administration_date: null,
    date_precision: 'exact',
    original_date_text: null,
    dose_annotation: null,
    source_page: null,
    verification_status: 'information_missing',
    meta: {
      origin: 'manual',
      extraction_source: null,
      human_confirmed: false,
      image_id: null,
      expiry_date_text: null,
      note: null,
      lot: null,
      confidence: null,
      extracted_text: null,
      region: null,
      section_heading: null,
      unclear: false,
      unclear_reason: null,
      alternatives: [],
      possible_duplicate_of: null,
    },
  };
}

function dateIsComplete(r: RecordDraft): boolean {
  return isValidPartialDate(r.administration_date, r.date_precision);
}

/**
 * "Clearly readable" for bulk confirmation: waiting for review, not flagged as unclear by the reader, vaccine and
 * date present, and not a possible duplicate. Everything else stays open for one-by-one review.
 */
export function isClearlyReadable(r: RecordDraft): boolean {
  return (
    r.verification_status === 'needs_review' &&
    !r.meta.unclear &&
    r.vaccine_id !== null &&
    r.date_precision !== 'unknown' &&
    dateIsComplete(r) &&
    r.meta.possible_duplicate_of === null
  );
}

function canConfirm(r: RecordDraft): boolean {
  return (
    r.verification_status !== 'verified' &&
    r.verification_status !== 'excluded' &&
    r.vaccine_id !== null &&
    dateIsComplete(r)
  );
}

/** Status after "Include again" when the previous one is not known any more. */
function statusAfterInclude(r: RecordDraft): VerificationStatus {
  if (r.meta.human_confirmed && r.vaccine_id !== null && dateIsComplete(r)) return 'verified';
  if (r.vaccine_id === null || !dateIsComplete(r)) return 'information_missing';
  return 'needs_review';
}

function formatDate(t: TFunction, r: RecordDraft, lang: string): string {
  return formatPartialDate(r.administration_date, r.date_precision, lang) || t('datePrecision.unknownDate');
}

function describe(t: TFunction, r: RecordDraft, lang: string): string {
  const what = r.original_vaccine_name?.trim() || (r.vaccine_id ? t(`catalogue.${r.vaccine_id}`) : t('records.notIdentified'));
  return `${what}, ${formatDate(t, r, lang)}`;
}

function CellLabel({ children }: { children: ReactNode }) {
  // Visible label for the stacked layout on small screens; screen readers use the column headers instead.
  return (
    <span aria-hidden="true" className="block text-[15px] font-semibold leading-snug text-ink-muted @4xl:hidden">
      {children}
    </span>
  );
}

// Stacked (narrow container): a two-column grid, each label above its value. Table from a 56rem wide container.
const CELL = 'block min-w-0 py-0.5 align-top @4xl:table-cell @4xl:px-2 @4xl:py-2';
const WIDE = 'col-span-2 @4xl:col-span-1';
const DASH = (label: string) => (
  <>
    <span aria-hidden="true" className="text-ink-muted">
      –
    </span>
    <VisuallyHidden>{label}</VisuallyHidden>
  </>
);

/**
 * The vaccination records as a compact editable table (stacked rows on small screens, no horizontal scrolling).
 * Read values stay visibly "read automatically" until the pharmacist confirms or corrects them. Records are never
 * deleted behind the pharmacist's back: possible duplicates are flagged, removal has an Undo.
 */
/**
 * The records list. The review variant sits inside the evidence lens: the original booklet image with the selected
 * entry's region, next to the table (left on wide screens, on top on narrow ones).
 */
export function RecordsTable(props: RecordsTableProps) {
  return props.variant === 'review' ? (
    <EvidenceLensScope>
      <RecordsTableBody {...props} />
    </EvidenceLensScope>
  ) : (
    <RecordsTableBody {...props} />
  );
}

function RecordsTableBody({ variant }: RecordsTableProps) {
  const { t, i18n } = useTranslation();
  const lens = useEvidenceLensOptional();
  const lang = i18n.language;
  const { control } = useFormContext<AssessmentFormValues>();
  const api = useRecords();
  const notes = (useWatch({ control, name: 'notes' }) as BookletNote[] | undefined) ?? [];
  const assessmentDate = (useWatch({ control, name: 'assessmentDate' }) as string | undefined) ?? '';

  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<RecordDraft | null>(null);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [removed, setRemoved] = useState<RemovedRecord | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const preExclusion = useRef(new Map<string, VerificationStatus>());

  const prefix = `records-${variant}`;
  const editButtonId = (id: string) => `${prefix}-edit-${id}`;
  const addButtonId = `${prefix}-add`;

  // Rows are keyed and found by record id, never by position: other tables may change the same list.
  const all: { key: string; index: number; record: RecordDraft }[] = api.records.map((record, index) => ({
    key: record.temporary_record_id,
    index,
    record,
  }));
  const byId = new Map(all.map((r) => [r.record.temporary_record_id, r.record]));

  const rows =
    variant === 'manual'
      ? all.filter((r) => r.record.meta.origin === 'manual')
      : [
          ...all
            .filter((r) => r.record.meta.origin === 'extracted')
            .sort((a, b) => (a.record.source_page ?? Infinity) - (b.record.source_page ?? Infinity) || a.index - b.index),
          ...all.filter((r) => r.record.meta.origin === 'manual'),
        ];

  const readable = variant === 'review' ? all.filter((r) => isClearlyReadable(r.record)) : [];
  const otherNotes = variant === 'review' ? notes.filter((n) => n.kind === 'other') : [];
  const counts = {
    verified: rows.filter((r) => r.record.verification_status === 'verified').length,
    open: rows.filter((r) => !['verified', 'excluded'].includes(r.record.verification_status)).length,
  };

  function focusLater(id: string) {
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  }

  function confirm(r: RecordDraft) {
    api.confirm([r.temporary_record_id]);
    setAnnouncement(t('records.announce.confirmed', { record: describe(t, r, lang) }));
  }

  function confirmReadable() {
    api.confirm(readable.map((r) => r.record.temporary_record_id));
    setAnnouncement(t('records.announce.bulkConfirmed', { count: readable.length }));
  }

  function toggleExcluded(r: RecordDraft) {
    if (r.verification_status === 'excluded') {
      const previous = preExclusion.current.get(r.temporary_record_id) ?? statusAfterInclude(r);
      preExclusion.current.delete(r.temporary_record_id);
      api.setStatus(r.temporary_record_id, previous);
      setAnnouncement(t('records.announce.included', { record: describe(t, r, lang) }));
    } else {
      preExclusion.current.set(r.temporary_record_id, r.verification_status);
      api.setStatus(r.temporary_record_id, 'excluded');
      setAnnouncement(t('records.announce.excluded', { record: describe(t, r, lang) }));
    }
  }

  function removeRecord(r: RecordDraft) {
    const result = api.remove(r.temporary_record_id);
    if (!result) return;
    setRemoved(result);
    if (editing === r.temporary_record_id) setEditing(null);
    setAnnouncement('');
    focusLater(`${prefix}-undo`);
  }

  function undoRemove() {
    if (!removed) return;
    api.restore(removed);
    setAnnouncement(t('records.announce.restored', { record: describe(t, removed.record, lang) }));
    setRemoved(null);
  }

  function toggleDetails(id: string) {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function originNote(r: RecordDraft) {
    if (r.meta.origin === 'manual') return t('records.origin.manual');
    return r.meta.human_confirmed ? t('records.origin.confirmed') : t('records.origin.automatic');
  }

  const showInBooklet = (r: RecordDraft) =>
    variant === 'review' && lens && r.meta.origin === 'extracted' && r.meta.image_id
      ? () => lens.select(r.temporary_record_id, null)
      : null;

  const content = (
    <div className="@container space-y-3">
      <p role="status" className="sr-only">
        {announcement}
      </p>

      {variant === 'review' && rows.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-ink">{t('records.summary', { total: rows.length, verified: counts.verified, open: counts.open })}</p>
          {readable.length > 0 && (
            <Button
              variant="secondary"
              icon={<CheckCheck aria-hidden="true" className="size-5" />}
              onClick={confirmReadable}
              aria-describedby={`${prefix}-bulk-hint`}
            >
              {t('records.bulkConfirm', { count: readable.length })}
            </Button>
          )}
        </div>
      )}
      {variant === 'review' && readable.length > 0 && (
        <p id={`${prefix}-bulk-hint`} className="text-[15px] leading-snug text-ink-muted">
          {t('records.bulkConfirmHint')}
        </p>
      )}

      {removed && (
        <Alert
          tone="info"
          actions={
            <Button id={`${prefix}-undo`} icon={<Undo2 aria-hidden="true" className="size-5" />} onClick={undoRemove}>
              {t('records.undo')}
            </Button>
          }
        >
          {t('records.removed', { record: describe(t, removed.record, lang) })}
        </Alert>
      )}

      {rows.length === 0 ? (
        <p className="rounded-sm border border-dashed border-line-strong bg-page px-3 py-3 text-ink">{t('records.empty')}</p>
      ) : (
        <table role="table" className="block w-full text-left @4xl:table @4xl:border-collapse">
          <caption className="sr-only">{variant === 'manual' ? t('records.captionManual') : t('records.captionReview')}</caption>
          <thead className="sr-only @4xl:not-sr-only">
            <tr role="row" className="border-b border-line-strong text-[15px] text-ink-muted">
              <th role="columnheader" scope="col" className="px-2 py-2 font-semibold">
                {t('records.col.date')}
              </th>
              <th role="columnheader" scope="col" className="px-2 py-2 font-semibold">
                {t('records.col.recorded')}
              </th>
              <th role="columnheader" scope="col" className="px-2 py-2 font-semibold">
                {t('records.col.category')}
              </th>
              <th role="columnheader" scope="col" className="px-2 py-2 font-semibold">
                {t('records.col.dose')}
              </th>
              <th role="columnheader" scope="col" className="px-2 py-2 font-semibold">
                {t('records.col.page')}
              </th>
              <th role="columnheader" scope="col" className="px-2 py-2 font-semibold">
                {t('records.col.status')}
              </th>
              <th role="columnheader" scope="col" className="px-2 py-2 font-semibold">
                <VisuallyHidden>{t('records.col.actions')}</VisuallyHidden>
              </th>
            </tr>
          </thead>
          <tbody className="block @4xl:table-row-group">
            {rows.map(({ key, record: r }) => {
              const id = r.temporary_record_id;
              const isEditing = editing === id;
              const isOpen = expanded.has(id) && !isEditing;
              const detailsId = `${prefix}-details-${id}`;
              const label = describe(t, r, lang);
              const duplicateOf = r.meta.possible_duplicate_of ? byId.get(r.meta.possible_duplicate_of) : undefined;
              return (
                <RowGroup key={key}>
                  <tr
                    role="row"
                    className={cx(
                      'grid grid-cols-2 gap-x-4 gap-y-1.5 border-b border-line py-2.5 @4xl:table-row @4xl:py-0',
                      r.verification_status === 'excluded' && 'text-ink-muted',
                    )}
                  >
                    <td role="cell" className={CELL}>
                      <CellLabel>{t('records.col.date')}</CellLabel>
                      <span className="min-w-0">
                        <span className={cx('font-semibold', r.verification_status === 'excluded' && 'line-through')}>
                          {formatDate(t, r, lang)}
                        </span>
                        {(r.date_precision === 'month' || r.date_precision === 'year') && (
                          <span className="block text-[15px] text-ink-muted">{t(`datePrecision.${r.date_precision}`)}</span>
                        )}
                        {r.administration_date === null && r.original_date_text && (
                          <span className="block text-[15px] text-ink-muted [overflow-wrap:anywhere]">
                            {t('records.asRead', { text: r.original_date_text })}
                          </span>
                        )}
                      </span>
                    </td>
                    <td role="cell" className={CELL}>
                      <CellLabel>{t('records.col.recorded')}</CellLabel>
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {r.original_vaccine_name?.trim() ? (
                          <span className="font-semibold">{r.original_vaccine_name}</span>
                        ) : (
                          <span className="text-ink-muted">{t('records.notRecorded')}</span>
                        )}
                      </span>
                    </td>
                    <td role="cell" className={cx(CELL, WIDE)}>
                      <CellLabel>{t('records.col.category')}</CellLabel>
                      <span className="min-w-0">
                        <span className="block">
                          {r.vaccine_id ? t(`catalogue.${r.vaccine_id}`) : <span className="text-ink-muted">{t('records.notIdentified')}</span>}
                        </span>
                        {r.antigen_components.length > 0 && (
                          <span className="block text-[15px] text-ink-muted">
                            {t('records.antigens', { list: r.antigen_components.map((a) => t(`antigen.${a}`)).join(', ') })}
                          </span>
                        )}
                      </span>
                    </td>
                    <td role="cell" className={CELL}>
                      <CellLabel>{t('records.col.dose')}</CellLabel>
                      <span className="min-w-0 [overflow-wrap:anywhere]">
                        {r.dose_annotation?.trim() ? r.dose_annotation : DASH(t('records.notRecorded'))}
                      </span>
                    </td>
                    <td role="cell" className={CELL}>
                      <CellLabel>{t('records.col.page')}</CellLabel>
                      <span>{r.source_page !== null ? t('records.page', { page: r.source_page }) : t('records.manualSource')}</span>
                    </td>
                    <td role="cell" className={cx(CELL, WIDE)}>
                      <CellLabel>{t('records.col.status')}</CellLabel>
                      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 @4xl:flex-col @4xl:items-start">
                        <VerificationBadge status={r.verification_status} />
                        <span className="flex items-center gap-1 text-[15px] leading-snug text-ink-muted">
                          {r.meta.human_confirmed && r.meta.origin === 'extracted' && (
                            <UserCheck aria-hidden="true" className="size-4 shrink-0" />
                          )}
                          {originNote(r)}
                        </span>
                        {r.meta.extraction_source === 'demo' && <DemoBadge label={t('records.demoBadge')} />}
                        {r.meta.unclear && r.verification_status !== 'verified' && (
                          <span className="text-[15px] font-semibold leading-snug text-warning [overflow-wrap:anywhere]">
                            {r.meta.unclear_reason
                              ? t('records.unclearWithReason', {
                                  // App reasons are i18n keys (e.g. a single read); reader reasons are shown as written.
                                  reason: UNCLEAR_REASON_KEYS.has(r.meta.unclear_reason)
                                    ? t(r.meta.unclear_reason)
                                    : r.meta.unclear_reason,
                                })
                              : t('records.unclear')}
                          </span>
                        )}
                        {r.meta.possible_duplicate_of && (
                          <span className="text-[15px] font-semibold leading-snug text-warning">
                            {duplicateOf?.source_page
                              ? t('records.duplicateOfPage', { page: duplicateOf.source_page })
                              : t('records.duplicate')}
                          </span>
                        )}
                      </span>
                    </td>
                    <td role="cell" className={cx(CELL, WIDE, 'pt-1')}>
                      <span className="flex flex-wrap gap-1.5 @4xl:flex-col @4xl:items-stretch">
                        {showInBooklet(r) && (
                          <Button
                            className="px-3"
                            variant="ghost"
                            icon={<MapPin aria-hidden="true" className="size-5" />}
                            aria-label={t('evidenceLens.showInBookletLabel', { record: label })}
                            aria-pressed={lens?.selection?.recordId === id}
                            onClick={showInBooklet(r)!}
                          >
                            {t('evidenceLens.showInBooklet')}
                          </Button>
                        )}
                        {canConfirm(r) && (
                          <Button
                            className="px-3"
                            icon={<Check aria-hidden="true" className="size-5" />}
                            onClick={() => confirm(r)}
                            aria-label={t('records.actions.confirmLabel', { record: label })}
                          >
                            {t('records.actions.confirm')}
                          </Button>
                        )}
                        <Button
                          id={editButtonId(id)}
                          className="px-3"
                          variant="ghost"
                          icon={<Pencil aria-hidden="true" className="size-5" />}
                          aria-expanded={isEditing}
                          aria-label={t('records.actions.editLabel', { record: label })}
                          onClick={() => setEditing(isEditing ? null : id)}
                        >
                          {t('records.actions.edit')}
                        </Button>
                        <Button
                          className="px-3"
                          variant="ghost"
                          icon={<ChevronDown aria-hidden="true" className={cx('size-5', isOpen && 'rotate-180')} />}
                          aria-expanded={isOpen}
                          aria-controls={isOpen ? detailsId : undefined}
                          aria-label={t(isOpen ? 'records.actions.hideDetailsLabel' : 'records.actions.detailsLabel', {
                            record: label,
                          })}
                          onClick={() => toggleDetails(id)}
                          disabled={isEditing}
                        >
                          {t('records.actions.details')}
                        </Button>
                      </span>
                    </td>
                  </tr>

                  {isOpen && (
                    <tr role="row" className="block border-b border-line @4xl:table-row">
                      <td role="cell" colSpan={7} id={detailsId} className="block bg-page px-2 py-3 @4xl:table-cell">
                        <RecordDetails
                          record={r}
                          duplicateOf={duplicateOf}
                          onShowInBooklet={showInBooklet(r)}
                          onToggleExcluded={() => toggleExcluded(r)}
                          onRemove={() => removeRecord(r)}
                        />
                      </td>
                    </tr>
                  )}

                  {isEditing && (
                    <tr role="row" className="block border-b border-line @4xl:table-row">
                      <td role="cell" colSpan={7} className="block py-3 @4xl:table-cell @4xl:px-2">
                        <RecordEditor
                          record={r}
                          mode="edit"
                          assessmentDate={assessmentDate}
                          onSave={(next) => {
                            api.update(id, next);
                            setEditing(null);
                            setAnnouncement(t('records.announce.saved', { record: describe(t, next, lang) }));
                            focusLater(editButtonId(id));
                          }}
                          onCancel={() => {
                            setEditing(null);
                            focusLater(editButtonId(id));
                          }}
                        />
                      </td>
                    </tr>
                  )}
                </RowGroup>
              );
            })}
          </tbody>
        </table>
      )}

      {draft ? (
        <RecordEditor
          record={draft}
          mode="add"
          assessmentDate={assessmentDate}
          onSave={(next) => {
            api.add(next);
            setDraft(null);
            setAnnouncement(t('records.announce.added', { record: describe(t, next, lang) }));
            focusLater(addButtonId);
          }}
          onCancel={() => {
            setDraft(null);
            focusLater(addButtonId);
          }}
        />
      ) : (
        <Button id={addButtonId} icon={<Plus aria-hidden="true" className="size-5" />} onClick={() => setDraft(newManualRecord())}>
          {t('records.add')}
        </Button>
      )}

      {otherNotes.length > 0 && (
        <div className="rounded-sm border border-line bg-surface p-3">
          <h3 className="font-semibold text-ink">{t('records.otherNotes')}</h3>
          <ul className="mt-1.5 space-y-1">
            {otherNotes.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center gap-2">
                <q className="text-ink [overflow-wrap:anywhere]">{n.text}</q>
                {n.source_page !== null && <span className="text-[15px] text-ink-muted">{t('records.page', { page: n.source_page })}</span>}
                {n.extraction_source === 'demo' && <DemoBadge label={t('records.demoBadge')} />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );

  if (variant !== 'review' || !lens) return content;
  return (
    <EvidenceLens
      records={rows.map((x) => x.record)}
      notes={notes}
      assessmentDate={assessmentDate}
      describe={(r) => describe(t, r, lang)}
      canConfirm={canConfirm}
      onConfirm={confirm}
      onToggleExcluded={toggleExcluded}
      onSave={(id, next) => {
        api.update(id, next);
        setAnnouncement(t('records.announce.saved', { record: describe(t, next, lang) }));
      }}
      onSetStatus={(id, status) => api.setStatus(id, status)}
    >
      {content}
    </EvidenceLens>
  );
}

/** Groups a record's rows without adding DOM (a fragment with a key). */
function RowGroup({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

function confidenceText(t: TFunction, value: number): string {
  // Shown as supplied by the reader: a 0-1 value as a percentage, anything else as the number itself.
  const shown = value >= 0 && value <= 1 ? `${Math.round(value * 100)} %` : String(value);
  return t('records.details.confidenceValue', { value: shown });
}

function RecordDetails({
  record: r,
  duplicateOf,
  onShowInBooklet,
  onToggleExcluded,
  onRemove,
}: {
  record: RecordDraft;
  duplicateOf: RecordDraft | undefined;
  /** Opens the entry in the evidence lens; null where there is no lens (the small page preview is shown instead). */
  onShowInBooklet: (() => void) | null;
  onToggleExcluded: () => void;
  onRemove: () => void;
}) {
  const { t, i18n } = useTranslation();
  const excluded = r.verification_status === 'excluded';
  const items: [string, ReactNode][] = [];
  if (r.meta.extracted_text) items.push([t('records.details.extractedText'), r.meta.extracted_text]);
  if (r.original_date_text) items.push([t('records.details.originalDate'), r.original_date_text]);
  if (r.meta.alternatives.length > 0) {
    items.push([
      t('records.details.alternatives'),
      r.meta.alternatives
        .map((a) => {
          const precision = /^\d{4}-\d{2}-\d{2}$/.test(a) ? 'exact' : /^\d{4}-\d{2}$/.test(a) ? 'month' : /^\d{4}$/.test(a) ? 'year' : null;
          return (precision && formatPartialDate(a, precision, i18n.language)) || a;
        })
        .join(', '),
    ]);
  }
  if (r.meta.expiry_date_text) {
    items.push([t('records.details.expiry'), t('records.details.expiryValue', { text: r.meta.expiry_date_text })]);
  }
  if (r.meta.lot) items.push([t('records.details.lot'), r.meta.lot]);
  if (r.meta.origin === 'extracted') {
    items.push([
      t('records.details.confidence'),
      r.meta.confidence !== null ? confidenceText(t, r.meta.confidence) : t('records.details.confidenceMissing'),
    ]);
  }
  if (r.meta.section_heading) {
    items.push([t('records.details.sectionHeading'), t('records.details.sectionHeadingValue', { text: r.meta.section_heading })]);
  }
  if (r.meta.region) items.push([t('records.details.region'), t('records.details.regionValue')]);
  if (r.meta.note) items.push([t('records.details.note'), r.meta.note]);
  if (duplicateOf) {
    items.push([
      t('records.details.duplicate'),
      t('records.details.duplicateValue', {
        record: `${duplicateOf.original_vaccine_name ?? ''} ${formatPartialDate(duplicateOf.administration_date, duplicateOf.date_precision, i18n.language)}`.trim(),
        page: duplicateOf.source_page ?? '–',
      }),
    ]);
  }

  return (
    <div className="grid gap-3 @2xl:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0 space-y-3">
        {items.length > 0 ? (
          <dl className="grid gap-x-4 gap-y-1 text-[15px] leading-snug @md:grid-cols-[auto_minmax(0,1fr)]">
            {items.map(([term, value]) => (
              <div key={term} className="contents">
                <dt className="text-ink-muted">{term}</dt>
                <dd className="text-ink [overflow-wrap:anywhere]">{value}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-[15px] text-ink-muted">{t('records.details.none')}</p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" icon={<Ban aria-hidden="true" className="size-5" />} onClick={onToggleExcluded}>
            {excluded ? t('records.actions.include') : t('records.actions.exclude')}
          </Button>
          <Button variant="danger" icon={<Trash2 aria-hidden="true" className="size-5" />} onClick={onRemove}>
            {r.meta.possible_duplicate_of ? t('records.actions.removeDuplicate') : t('records.actions.remove')}
          </Button>
        </div>
      </div>
      {onShowInBooklet ? null : <RecordImageViewer imageId={r.meta.image_id} page={r.source_page} region={r.meta.region} />}
    </div>
  );
}
