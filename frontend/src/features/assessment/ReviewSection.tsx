import type { ReactNode } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ClipboardCheck } from 'lucide-react';
import { Alert, Button, StatusBadge, type Tone } from '../../components/ui';
import { previewUnsent, type UnsentItem } from '../../lib/api/assessmentAdapter';
import { cantonName } from '../../lib/cantons';
import { DEMO_ASSESSMENT_DATE } from '../../lib/config';
import { formatIsoDate, isIsoDate } from '../../lib/date';
import { formatPartialDate } from '../../lib/datePrecision';
import { SAFETY_QUESTIONS } from '../safety/questions';
import {
  ESSENTIAL_SAFETY_QUESTIONS,
  SAFETY_QUESTION_IDS,
  type RecordDraft,
  type SafetyQuestionId,
} from './model';
import type { AssessmentFormValues, RequirementLevel } from './schema';

/** A required input that is still missing: where it is and how to reach it. */
export interface MissingItem {
  path: string;
  labelKey: string;
  step: number;
  level: RequirementLevel;
}

/**
 * What still blocks submission, computed from the current values (the same structural rules as schema.ts).
 * Incomplete history and "Unknown" answers are not in this list: they never block.
 */
export function missingRequired(v: AssessmentFormValues): MissingItem[] {
  const items: MissingItem[] = [];
  if (!v.historyStatus) items.push({ path: 'historyStatus', labelKey: 'review.label.historyStatus', step: 1, level: 'required' });
  if (!v.birthDate.trim() && !v.ageYears.trim()) {
    items.push({ path: 'birthDate', labelKey: 'review.label.ageOrBirthDate', step: 3, level: 'required' });
  }
  if (v.birthDate.trim() && v.birthDateSource === 'booklet' && !v.birthDateConfirmed) {
    items.push({ path: 'birthDate', labelKey: 'review.label.birthDateConfirm', step: 3, level: 'conditional' });
  }
  if (!isIsoDate(v.assessmentDate.trim())) {
    items.push({ path: 'assessmentDate', labelKey: 'patient.assessmentDate.label', step: 3, level: 'required' });
  }
  if (!v.canton) items.push({ path: 'canton', labelKey: 'patient.canton.label', step: 3, level: 'required' });
  for (const id of ESSENTIAL_SAFETY_QUESTIONS) {
    if (!v.safety[id]) items.push({ path: `safety.${id}`, labelKey: `review.safety.${id}`, step: 4, level: 'required' });
  }
  if (v.safety.immunodeficiency === 'yes' && !v.immunodeficiencySeverity) {
    items.push({
      path: 'immunodeficiencySeverity',
      labelKey: 'review.label.immunodeficiencySeverity',
      step: 4,
      level: 'conditional',
    });
  }
  return items;
}

const LEVEL_TONE: Record<RequirementLevel | 'unknown' | 'needs_review', Tone> = {
  required: 'error',
  conditional: 'warning',
  optional: 'neutral',
  unknown: 'info',
  needs_review: 'warning',
};

function Tag({ level }: { level: keyof typeof LEVEL_TONE }) {
  const { t } = useTranslation();
  return <StatusBadge tone={LEVEL_TONE[level]}>{t(`review.tag.${level}`)}</StatusBadge>;
}

function answerText(t: TFunction, id: SafetyQuestionId, value: string): string {
  if (!value) return t('review.notAnswered');
  if (value === 'yes' || value === 'no' || value === 'unknown') return t(`common.${value}`);
  const option = SAFETY_QUESTIONS[id]?.available_options.find((o) => o.value === value);
  return option ? t(option.translation_key) : value;
}

function recordLabel(t: TFunction, r: RecordDraft, locale: string): string {
  const name = r.original_vaccine_name?.trim() || (r.vaccine_id ? t(`catalogue.${r.vaccine_id}`) : t('review.unidentified'));
  const date =
    r.date_precision === 'unknown' ? t('datePrecision.unknownDate') : formatPartialDate(r.administration_date, r.date_precision, locale);
  return `${name}, ${date}`;
}

function Row({ label, children, tag }: { label: string; children: ReactNode; tag?: ReactNode }) {
  return (
    <div className="contents">
      <dt className="font-semibold text-ink-muted">{label}</dt>
      <dd className="flex flex-wrap items-center gap-2 text-ink">
        <span>{children}</span>
        {tag}
      </dd>
    </div>
  );
}

export interface ReviewSectionProps {
  pending: boolean;
  /** The assessment service did not answer (no result is shown). */
  serviceUnavailable: boolean;
  /** Opens the section and moves focus to the field. */
  onGoTo: (path: string, step: number) => void;
}

/**
 * Section 5: a compact check of what will be assessed before the request is sent. It shows what is still missing,
 * what needs review, and what the current backend contract cannot carry yet (sent nowhere, kept on screen).
 */
export function ReviewSection({ pending, serviceUnavailable, onGoTo }: ReviewSectionProps) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const { control } = useFormContext<AssessmentFormValues>();
  const values = useWatch({ control }) as AssessmentFormValues;
  const records = values.records ?? [];
  const missing = missingRequired(values);
  const unsent: UnsentItem[] = previewUnsent(values);

  const count = (pred: (r: RecordDraft) => boolean) => records.filter(pred).length;
  const verified = count((r) => r.verification_status === 'verified');
  const needsReview = count((r) => r.verification_status === 'needs_review');
  const unresolved = count((r) => r.verification_status === 'unreadable' || r.verification_status === 'information_missing');
  const excluded = count((r) => r.verification_status === 'excluded');
  const duplicates = count((r) => r.meta?.possible_duplicate_of != null && r.verification_status !== 'excluded');
  const allergyNotes = (values.notes ?? []).filter((n) => n.kind === 'allergy');

  const birth = values.birthDate.trim();
  const age = values.ageYears.trim();
  const birthUnconfirmed = birth !== '' && values.birthDateSource === 'booklet' && !values.birthDateConfirmed;

  const answered = SAFETY_QUESTION_IDS.filter((id) => ESSENTIAL_SAFETY_QUESTIONS.includes(id) || values.safety[id]);
  const byId = new Map(records.map((r) => [r.temporary_record_id, r]));

  return (
    <div className="space-y-5">
      <dl className="grid gap-x-4 gap-y-2 text-[15px] sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)]">
        <Row
          label={birth ? t('patient.birthDate.label') : t('patient.ageYears.label')}
          tag={birthUnconfirmed ? <Tag level="needs_review" /> : !birth && !age ? <Tag level="required" /> : undefined}
        >
          {birth && isIsoDate(birth)
            ? formatIsoDate(birth, lang)
            : age
              ? t('review.ageValue', { count: Number(age) })
              : t('review.missing')}
        </Row>
        <Row label={t('patient.canton.label')} tag={values.canton ? undefined : <Tag level="required" />}>
          {values.canton ? `${cantonName(values.canton, lang)} (${values.canton})` : t('review.missing')}
        </Row>
        <Row
          label={t('patient.assessmentDate.label')}
          tag={values.assessmentDate === DEMO_ASSESSMENT_DATE ? <StatusBadge tone="info">{t('patient.assessmentDate.demoBadge')}</StatusBadge> : undefined}
        >
          {isIsoDate(values.assessmentDate) ? formatIsoDate(values.assessmentDate, lang) : t('review.missing')}
        </Row>
        <Row label={t('review.label.historyStatus')} tag={values.historyStatus ? undefined : <Tag level="required" />}>
          {values.historyStatus ? t(`review.historyStatus.${values.historyStatus}`) : t('review.missing')}
        </Row>
        <Row label={t('review.label.records')} tag={needsReview > 0 ? <Tag level="needs_review" /> : undefined}>
          {t('review.recordCounts', { verified, needsReview })}
          {unresolved + excluded + duplicates > 0 && (
            <span className="block text-ink-muted">{t('review.recordIssues', { unresolved, excluded, duplicates })}</span>
          )}
        </Row>
        {answered.map((id) => {
          const value = values.safety[id] ?? '';
          const essential = ESSENTIAL_SAFETY_QUESTIONS.includes(id);
          // "Unknown" is shown once, as the marked tag; repeating it as text read "Unknown Unknown".
          const tag = !value ? essential ? <Tag level="required" /> : <Tag level="optional" /> : undefined;
          return (
            <Row key={id} label={t(`review.safety.${id}`)} tag={tag}>
              {value === 'unknown' ? <Tag level="unknown" /> : answerText(t, id, value)}
              {id === 'immunodeficiency' && value === 'yes' && (
                <span className="text-ink-muted">
                  {' '}
                  ({values.immunodeficiencySeverity ? t(`review.severity.${values.immunodeficiencySeverity}`) : t('review.notAnswered')})
                </span>
              )}
            </Row>
          );
        })}
        {allergyNotes.length > 0 && (
          <Row label={t('review.label.bookletNotes')} tag={<Tag level="needs_review" />}>
            {allergyNotes.map((n) => `“${n.text}”`).join(', ')}
          </Row>
        )}
      </dl>

      {missing.length > 0 ? (
        <Alert tone="warning" title={t('review.missingTitle', { count: missing.length })}>
          {/* Extra space so a tag that wraps under its link is not read as belonging to the next item. */}
          <ul className="space-y-3">
            {missing.map((m) => (
              <li key={`${m.path}-${m.labelKey}`} className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onGoTo(m.path, m.step)}
                  className="min-h-11 text-left font-semibold text-ink underline underline-offset-2 hover:text-primary"
                >
                  {t(m.labelKey)}
                </button>
                <Tag level={m.level} />
              </li>
            ))}
          </ul>
        </Alert>
      ) : (
        <p className="text-[15px] text-ink-muted">{t('review.nothingMissing')}</p>
      )}

      {(needsReview > 0 || unresolved > 0 || duplicates > 0) && (
        <Alert tone="info" title={t('review.unresolvedTitle')}>
          <p>{t('review.unresolvedBody', { needsReview, unresolved, duplicates })}</p>
          <button
            type="button"
            onClick={() => onGoTo('records', 2)}
            className="mt-1 min-h-11 font-semibold text-ink underline underline-offset-2 hover:text-primary"
          >
            {t('review.goToRecords')}
          </button>
        </Alert>
      )}

      {unsent.length > 0 && (
        <details className="rounded-sm border border-line bg-page px-3 py-2 text-[15px]">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold text-ink">
            {t('review.unsentTitle', { count: unsent.length })}
          </summary>
          <p className="mb-2 text-ink-muted">{t('review.unsentIntro')}</p>
          <ul className="list-disc space-y-1 pl-5">
            {unsent.map((u) => {
              const record = u.kind === 'record' ? byId.get(u.id) : undefined;
              const what = record
                ? recordLabel(t, record, lang)
                : u.kind === 'safety'
                  ? t(`review.safety.${u.id}`, { defaultValue: u.id })
                  : u.id;
              return (
                <li key={`${u.kind}-${u.id}`}>
                  <span className="text-ink">{what}</span>
                  <span className="text-ink-muted">: {t(`unsent.reason.${u.reason}`)}</span>
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {serviceUnavailable && (
        <Alert tone="warning" title={t('review.serviceUnavailableTitle')}>
          {t('review.serviceUnavailableBody')}
        </Alert>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" loading={pending} icon={<ClipboardCheck aria-hidden="true" className="size-5" />}>
          {pending ? t('assessment.submitting') : t('review.submit')}
        </Button>
        <p className="text-[15px] text-ink-muted">{t('review.submitHint')}</p>
      </div>
    </div>
  );
}
