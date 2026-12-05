import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Controller, get, useFormContext, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { NotebookText } from 'lucide-react';
import { Alert, DemoBadge, Disclosure, LoadingState } from '../../components/ui';
import { SAFETY_WITHOUT_CONTRACT_FIELD } from '../../lib/api/assessmentAdapter';
import { fetchMeta } from '../../lib/api/meta';
import { ESSENTIAL_SAFETY_QUESTIONS, type BookletNote, type DynamicQuestion, type SafetyQuestionId } from '../assessment/model';
import { errorText } from '../assessment/errors';
import { fieldDomId } from '../assessment/factMapping';
import type { AssessmentFormValues } from '../assessment/schema';
import { AnswerControl } from './AnswerControl';
import { DynamicQuestionField } from './DynamicQuestionField';
import { ADDITIONAL_SAFETY_QUESTIONS, isSafetyQuestionId, SAFETY_QUESTIONS } from './questions';

export const SAFETY_SECTION_ID = 'assessment-safety';

const SEVERITY_VALUES = ['moderate', 'severe', 'unknown'] as const;

export interface SafetySectionProps {
  /** Questions the assessment service asked for (shown first). Only safety questions are rendered here. */
  requested?: DynamicQuestion[];
}

/**
 * Section 4: health and safety questions. Every answer is Yes / No / Unknown (or a listed choice); nothing is
 * preselected and nothing is inferred from age, sex or name. Essential questions come first, the rest are behind
 * "More questions" unless the assessment service asks for them. Booklet notes (e.g. "Penicillin?") are shown
 * verbatim next to the allergy question and never count as an answer.
 */
export function SafetySection({ requested = [] }: SafetySectionProps) {
  const { t } = useTranslation();
  const { control } = useFormContext<AssessmentFormValues>();
  const safety = useWatch({ control, name: 'safety' }) as Partial<Record<SafetyQuestionId, string>> | undefined;
  const notes = (useWatch({ control, name: 'notes' }) as BookletNote[] | undefined) ?? [];
  const allergyNotes = notes.filter((n) => n.kind === 'allergy');

  const requestedSafety = requested.filter((q) => isSafetyQuestionId(q.question_id));
  const requestedIds = new Set(requestedSafety.map((q) => q.question_id));
  const essential = ESSENTIAL_SAFETY_QUESTIONS.filter((id) => !requestedIds.has(id));
  const additional = ADDITIONAL_SAFETY_QUESTIONS.filter((id) => !requestedIds.has(id));
  const answeredAdditional = additional.filter((id) => (safety?.[id] ?? '') !== '').length;

  function followUp(id: SafetyQuestionId) {
    if (id === 'immunodeficiency' && safety?.immunodeficiency === 'yes') return <SeverityQuestion />;
    if (id === 'chronic_conditions' && safety?.chronic_conditions === 'yes') return <ConditionsQuestion />;
    if (id === 'allergies' && allergyNotes.length > 0) return <AllergyNotes notes={allergyNotes} />;
    return null;
  }

  function hintFor(id: SafetyQuestionId): string | undefined {
    if (id === 'pregnancy') return t('safety.hint.pregnancy');
    // Honest about what happens with the answer: some questions have no field in the backend contract yet.
    if (SAFETY_WITHOUT_CONTRACT_FIELD.includes(id)) return t('safety.notSentYet');
    return undefined;
  }

  function renderQuestion(question: DynamicQuestion) {
    const id = question.question_id as SafetyQuestionId;
    const extra = followUp(id);
    return (
      <li key={id}>
        <DynamicQuestionField question={question} name={`safety.${id}`} hint={hintFor(id)}>
          {extra && <div className="mt-3 border-l-2 border-line pl-3">{extra}</div>}
        </DynamicQuestionField>
      </li>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-ink-muted">{t('safety.intro')}</p>

      {requestedSafety.length > 0 && (
        <div className="rounded-md border border-info/40 bg-info-soft p-3">
          <h3 className="mb-3 font-semibold text-ink">{t('safety.requestedTitle')}</h3>
          <ul className="space-y-5">
            {requestedSafety.map((q) =>
              renderQuestion({ ...q, reason_key: q.reason_key ?? 'safety.requestedReason' }),
            )}
          </ul>
        </div>
      )}

      <ul className="space-y-5" aria-label={t('safety.essentialTitle')}>
        {essential.map((id) => renderQuestion(SAFETY_QUESTIONS[id]))}
      </ul>

      {additional.length > 0 && (
        <Disclosure
          id={`${SAFETY_SECTION_ID}-more`}
          showLabel={t('safety.moreShow', { count: answeredAdditional })}
          hideLabel={t('safety.moreHide')}
          defaultOpen={answeredAdditional > 0}
        >
          <p className="mb-3 text-[15px] leading-snug text-ink-muted">{t('safety.moreIntro')}</p>
          <ul className="space-y-5">{additional.map((id) => renderQuestion(SAFETY_QUESTIONS[id]))}</ul>
        </Disclosure>
      )}
    </div>
  );
}

/** Follow-up to "immunodeficiency: yes": the contract distinguishes moderate and severe. Unknown is allowed. */
function SeverityQuestion() {
  const { t } = useTranslation();
  const {
    control,
    formState: { errors },
  } = useFormContext<AssessmentFormValues>();
  const domId = fieldDomId('immunodeficiencySeverity');
  return (
    <Controller
      control={control}
      name="immunodeficiencySeverity"
      render={({ field }) => (
        <AnswerControl
          id={domId}
          name={`${domId}-radio`}
          legend={t('safety.severity.legend')}
          requirement="required"
          error={errorText(t, get(errors, 'immunodeficiencySeverity'))}
          options={SEVERITY_VALUES.map((v) => ({ value: v, label: t(`safety.severity.${v}`) }))}
          value={typeof field.value === 'string' ? field.value : ''}
          onChange={(v) => field.onChange(v)}
        />
      )}
    />
  );
}

interface MetaCondition {
  code: string;
  label: string;
}

/** Condition codes from GET /api/meta (the contract's `conditions`), labelled in the interface language. */
function readConditions(raw: Record<string, unknown>[] | undefined, lang: string): MetaCondition[] {
  if (!Array.isArray(raw)) return [];
  const out: MetaCondition[] = [];
  for (const item of raw) {
    const code = typeof item.code === 'string' ? item.code : typeof item.id === 'string' ? item.id : null;
    if (!code) continue;
    const label = item.label;
    let text: string = code;
    if (typeof label === 'string') text = label;
    else if (label && typeof label === 'object') {
      const byLang = (label as Record<string, unknown>)[lang] ?? (label as Record<string, unknown>).de;
      if (typeof byLang === 'string') text = byLang;
    }
    out.push({ code, label: text });
  }
  return out;
}

/** Follow-up to "chronic condition: yes": which conditions, from the assessment service's own list. */
function ConditionsQuestion() {
  const { t, i18n } = useTranslation();
  const { control } = useFormContext<AssessmentFormValues>();
  const meta = useQuery({ queryKey: ['meta'], queryFn: ({ signal }) => fetchMeta(signal) });
  const lang = i18n.language.slice(0, 2);
  const conditions = useMemo(() => readConditions(meta.data?.conditions, lang), [meta.data, lang]);
  const domId = fieldDomId('conditions');

  if (meta.isPending) return <LoadingState label={t('safety.conditions.loading')} />;
  if (meta.isError || conditions.length === 0) {
    return (
      <Alert tone="warning" live="polite">
        {t('safety.conditions.unavailable')}
      </Alert>
    );
  }
  return (
    <Controller
      control={control}
      name="conditions"
      render={({ field }) => {
        const value: string[] = Array.isArray(field.value) ? field.value : [];
        return (
          <fieldset id={domId} className="min-w-0">
            <legend className="mb-1.5 font-semibold leading-snug text-ink">{t('safety.conditions.legend')}</legend>
            <p className="mb-2 text-[15px] leading-snug text-ink-muted">{t('safety.conditions.hint')}</p>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              {conditions.map((c) => {
                const id = `${domId}-${c.code}`;
                return (
                  <label
                    key={c.code}
                    htmlFor={id}
                    className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 leading-snug text-ink hover:bg-page"
                  >
                    <input
                      id={id}
                      type="checkbox"
                      className="size-5 shrink-0 accent-primary"
                      checked={value.includes(c.code)}
                      onChange={(e) =>
                        field.onChange(e.target.checked ? [...value, c.code] : value.filter((v) => v !== c.code))
                      }
                    />
                    <span>{c.label}</span>
                  </label>
                );
              })}
            </div>
          </fieldset>
        );
      }}
    />
  );
}

/** Allergy notes found in the booklet, verbatim. They ask for clarification and never answer the question. */
function AllergyNotes({ notes }: { notes: BookletNote[] }) {
  const { t } = useTranslation();
  return (
    <div className="rounded-sm border border-warning/40 bg-warning-soft p-3" role="note">
      <p className="flex items-center gap-1.5 font-semibold text-ink">
        <NotebookText aria-hidden="true" className="size-4 shrink-0 text-warning" />
        {t('safety.bookletNote.title')}
      </p>
      <ul className="mt-1.5 space-y-1.5">
        {notes.map((n) => (
          <li key={n.id} className="flex flex-wrap items-center gap-2">
            {/* Shown exactly as read: plain text, never interpreted or translated. */}
            <q className="font-semibold text-ink [overflow-wrap:anywhere]">{n.text}</q>
            {n.source_page !== null && (
              <span className="text-[15px] text-ink-muted">{t('safety.bookletNote.page', { page: n.source_page })}</span>
            )}
            {n.extraction_source === 'demo' && <DemoBadge label={t('safety.demoLabel')} />}
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[15px] leading-snug text-ink">{t('safety.bookletNote.body')}</p>
    </div>
  );
}
