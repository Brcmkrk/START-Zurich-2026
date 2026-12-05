import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, Check, CheckCheck, Crosshair, EyeOff, HelpCircle, MapPin, Pencil, Undo2, X } from 'lucide-react';
import { Button, DemoBadge, StatusBadge, cx, type Tone } from '../../components/ui';
import { readingOf, type RecordDraft } from '../assessment/model';
import { RecordEditor } from '../records/RecordEditor';
import { useEvidenceLens, type LensTarget } from './EvidenceStore';
import type { EvidenceField, FieldReviewState, LocationPrecision, RecordEvidence } from './model';
import { CORE_FIELDS, RECORD_FIELDS, fieldValue, isCorrected, originalText, precisionFor } from './presentation';

const PRECISION_TONE: Record<LocationPrecision, Tone> = {
  field: 'success',
  record: 'info',
  manual: 'info',
  page: 'warning',
  multiple: 'warning',
  unavailable: 'warning',
};

const REVIEW_TONE: Record<FieldReviewState, Tone> = {
  unreviewed: 'neutral',
  confirmed: 'success',
  corrected: 'success',
  unreadable: 'warning',
  unknown: 'warning',
};

export interface RecordEvidencePanelProps {
  record: RecordDraft;
  evidence: RecordEvidence;
  /** Label of the entry ("Boostrix, 12.03.2018"). */
  label: string;
  assessmentDate: string;
  canConfirm: boolean;
  onConfirmEntry(): void;
  onToggleExcluded(): void;
  /** Saves a corrected record (the form then marks the last result as stale). */
  onSave(next: RecordDraft): void;
  /** Sets the entry's verification status when a core value is marked unreadable or unknown. */
  onCoreStatus(status: 'unreadable' | 'information_missing'): void;
  onClose(): void;
}

/**
 * The selected entry next to its original evidence: each value with what the reader originally read, the
 * pharmacist's review of it, how precisely its location is known, and the actions (show in booklet, confirm,
 * correct, unreadable, unknown, locate manually, exclude). OCR confidence, location precision and verification are
 * shown separately and never derived from each other.
 */
export function RecordEvidencePanel({
  record: r,
  evidence,
  label,
  assessmentDate,
  canConfirm,
  onConfirmEntry,
  onToggleExcluded,
  onSave,
  onCoreStatus,
  onClose,
}: RecordEvidencePanelProps) {
  const { t, i18n } = useTranslation();
  const lens = useEvidenceLens();
  const [editing, setEditing] = useState(false);
  const [changed, setChanged] = useState(false);
  const id = r.temporary_record_id;
  const reading = r.meta.reading ?? null;
  const recordMark = lens.manualFor(id, 'record');
  const recordPrecision = precisionFor(evidence, 'record', recordMark, null);
  const hasImage = evidence.imageId !== null && evidence.unusable !== 'image_missing';
  const excluded = r.verification_status === 'excluded';
  const headingId = `lens-record-${id}`;

  const locate = (target: LensTarget) => {
    if (evidence.imageId && r.source_page !== null) lens.startLocate(id, target, evidence.imageId, r.source_page);
  };

  const review = (field: EvidenceField): FieldReviewState =>
    isCorrected(r, field) ? 'corrected' : lens.fieldState(id, field);

  const setReview = (field: EvidenceField, state: FieldReviewState) => {
    lens.setFieldState(id, field, state);
    if (CORE_FIELDS.includes(field) && (state === 'unreadable' || state === 'unknown')) {
      onCoreStatus(state === 'unreadable' ? 'unreadable' : 'information_missing');
    }
  };

  return (
    <section aria-labelledby={headingId} className="rounded-sm border border-line bg-surface p-3 @container">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[15px] text-ink-muted">{t('evidenceLens.title')}</p>
          <h3 id={headingId} className="font-semibold text-ink [overflow-wrap:anywhere]">
            {label}
          </h3>
          <p className="text-[15px] text-ink-muted">
            {r.source_page !== null ? t('evidenceLens.page', { page: r.source_page }) : t('evidenceLens.manualRecord')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {evidence.demo && <DemoBadge label={t('evidenceLens.demo.badge')} />}
          <Button variant="ghost" icon={<X aria-hidden="true" className="size-5" />} onClick={onClose}>
            {t('evidenceLens.close')}
          </Button>
        </div>
      </div>

      {r.meta.origin === 'extracted' && (
        <div className="mt-2 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge tone={PRECISION_TONE[recordPrecision]}>{t(`evidenceLens.precision.${recordPrecision}`)}</StatusBadge>
            {recordMark === null && evidence.recordRegions[0] && (
              <span className="text-[15px] text-ink-muted">{t(`evidenceLens.origin.${evidence.recordRegions[0].origin}`)}</span>
            )}
          </div>
          {evidence.unusable && recordMark === null && (
            <p className="text-[15px] leading-snug text-ink">{t(`evidenceLens.unusable.${evidence.unusable}`)}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {hasImage && (
              <Button icon={<MapPin aria-hidden="true" className="size-5" />} onClick={() => lens.select(id, null)}>
                {t('evidenceLens.showInBooklet')}
              </Button>
            )}
            {hasImage && (
              <Button variant="ghost" icon={<Crosshair aria-hidden="true" className="size-5" />} onClick={() => locate('record')}>
                {recordMark ? t('evidenceLens.replaceMark') : t('evidenceLens.locate')}
              </Button>
            )}
            {recordMark && (
              <Button variant="ghost" icon={<Undo2 aria-hidden="true" className="size-5" />} onClick={() => lens.removeManual(id, 'record')}>
                {t('evidenceLens.removeMark')}
              </Button>
            )}
          </div>
          {recordMark && <p className="text-[15px] text-ink-muted">{t('evidenceLens.manualHint')}</p>}
        </div>
      )}

      <ul className="mt-3 divide-y divide-line border-y border-line">
        {RECORD_FIELDS.map((field) => {
          const mark = lens.manualFor(id, field);
          const precision = precisionFor(evidence, field, mark, recordMark);
          const state = review(field);
          const current = fieldValue(r, field, t, i18n.language);
          const original = reading ? originalText(reading, field, t) : null;
          const corrected = state === 'corrected';
          const selected = lens.selection?.recordId === id && lens.selection.field === field;
          // The review actions of a value open with "Show in booklet" on it, so the panel stays readable; without an
          // image there is nothing to show, so they are always open.
          const open = selected || !hasImage;
          return (
            <li key={field} className={cx('py-2.5', selected && 'bg-page')}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="font-semibold text-ink">{t(`evidenceLens.field.${field}`)}</span>
                <StatusBadge tone={REVIEW_TONE[state]}>{t(`evidenceLens.review.${state}`)}</StatusBadge>
              </div>
              <dl className="mt-1 grid gap-x-3 gap-y-0.5 text-[15px] leading-snug @md:grid-cols-[auto_minmax(0,1fr)]">
                {corrected ? (
                  <>
                    <Row term={t('evidenceLens.originalText')}>{original ?? t('evidenceLens.notRead')}</Row>
                    <Row term={t('evidenceLens.correction')}>{current ?? t('evidenceLens.notRead')}</Row>
                  </>
                ) : (
                  <>
                    <Row term={t('evidenceLens.value')}>{current ?? t('evidenceLens.notRead')}</Row>
                    {r.meta.origin === 'extracted' && original !== null && original !== current && (
                      <Row term={t('evidenceLens.originalText')}>{original}</Row>
                    )}
                  </>
                )}
                {r.meta.origin === 'extracted' && (
                  <Row term={t('evidenceLens.location')}>{t(`evidenceLens.precision.${precision}`)}</Row>
                )}
              </dl>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {hasImage && (
                  <SmallButton
                    icon={<MapPin aria-hidden="true" className="size-4" />}
                    onClick={() => lens.select(id, field)}
                    pressed={selected}
                  >
                    {t('evidenceLens.showInBooklet')}
                  </SmallButton>
                )}
                {open && state !== 'confirmed' && state !== 'corrected' && (
                  <SmallButton icon={<Check aria-hidden="true" className="size-4" />} onClick={() => setReview(field, 'confirmed')}>
                    {t('evidenceLens.confirmValue')}
                  </SmallButton>
                )}
                {open && (
                  <SmallButton icon={<Pencil aria-hidden="true" className="size-4" />} onClick={() => setEditing(true)}>
                    {t('evidenceLens.correctValue')}
                  </SmallButton>
                )}
                {open && state !== 'unreadable' && (
                  <SmallButton icon={<EyeOff aria-hidden="true" className="size-4" />} onClick={() => setReview(field, 'unreadable')}>
                    {t('evidenceLens.unreadable')}
                  </SmallButton>
                )}
                {open && state !== 'unknown' && (
                  <SmallButton icon={<HelpCircle aria-hidden="true" className="size-4" />} onClick={() => setReview(field, 'unknown')}>
                    {t('evidenceLens.unknown')}
                  </SmallButton>
                )}
                {open && (state === 'confirmed' || state === 'unreadable' || state === 'unknown') && (
                  <SmallButton icon={<Undo2 aria-hidden="true" className="size-4" />} onClick={() => setReview(field, 'unreviewed')}>
                    {t('evidenceLens.resetReview')}
                  </SmallButton>
                )}
                {open && hasImage && (
                  <SmallButton icon={<Crosshair aria-hidden="true" className="size-4" />} onClick={() => locate(field)}>
                    {mark ? t('evidenceLens.replaceMark') : t('evidenceLens.locate')}
                  </SmallButton>
                )}
                {mark && (
                  <SmallButton icon={<Undo2 aria-hidden="true" className="size-4" />} onClick={() => lens.removeManual(id, field)}>
                    {t('evidenceLens.removeMark')}
                  </SmallButton>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {editing ? (
        <div className="mt-3">
          <RecordEditor
            record={r}
            mode="edit"
            assessmentDate={assessmentDate}
            onSave={(next) => {
              const valuesChanged = JSON.stringify(readingOf(next)) !== JSON.stringify(readingOf(r));
              onSave(next);
              setEditing(false);
              if (valuesChanged) setChanged(true);
            }}
            onCancel={() => setEditing(false)}
          />
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          {canConfirm && r.verification_status !== 'verified' && (
            <Button variant="primary" icon={<CheckCheck aria-hidden="true" className="size-5" />} onClick={onConfirmEntry}>
              {t('evidenceLens.confirmEntry')}
            </Button>
          )}
          <Button icon={<Ban aria-hidden="true" className="size-5" />} onClick={onToggleExcluded}>
            {excluded ? t('records.actions.include') : t('records.actions.exclude')}
          </Button>
        </div>
      )}
      {changed && (
        <p role="status" className="mt-2 text-[15px] leading-snug text-ink">
          {t('evidenceLens.staleNote')}
        </p>
      )}
      <p className="mt-3 text-[15px] leading-snug text-ink-muted">{t('evidenceLens.evidenceKinds')}</p>
    </section>
  );
}

function Row({ term, children }: { term: string; children: ReactNode }) {
  return (
    <div className="contents">
      <dt className="text-ink-muted">{term}</dt>
      <dd className="text-ink [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function SmallButton({
  icon,
  children,
  onClick,
  pressed,
}: {
  icon: ReactNode;
  children: ReactNode;
  onClick(): void;
  pressed?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={pressed}
      className="inline-flex min-h-11 items-center gap-1.5 rounded-sm border border-line bg-surface px-2.5 text-[15px] font-semibold text-ink hover:bg-page focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      {icon}
      {children}
    </button>
  );
}
