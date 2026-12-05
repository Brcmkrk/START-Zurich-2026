import { useId, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { CircleQuestionMark } from 'lucide-react';
import { Button, Field, TextInput } from '../../components/ui';
import { isIsoDate } from '../../lib/date';
import type { Decision, Question } from '../../types/api';
import { changeLabel } from './presentation';

interface QuestionPromptProps {
  decision: Decision;
  question: Question;
  /** Offline replay: the recording cannot answer, so the options are shown but disabled. */
  replay: boolean;
  /** `value` is what goes to the engine for `question.field`; `label` is what was chosen, as shown. */
  onAnswer: (value: unknown, label: string) => void;
}

/** Fields the engine asks without options (contract: birth_date, due_date; /api/ask: history[i].date). */
function isDateField(field: string): boolean {
  return field === 'birth_date' || field === 'due_date' || /^history\[\d+\]\.date$/.test(field);
}

/**
 * The engine's single most decisive missing fact (#20). Answering sets that fact and re-runs the assessment.
 * The question text and option labels come from the engine; only "None of these" for the conditions list is
 * added here, because the engine offers one code per option and an empty list means "none".
 */
export function QuestionPrompt({ decision, question, replay, onAnswer }: QuestionPromptProps) {
  const { t } = useTranslation();
  const baseId = useId();
  const textId = `${baseId}-text`;
  const inputId = `${baseId}-input`;
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  const options = question.options ?? [];
  const changes = question.changes ?? [];
  const isConditions = question.field === 'conditions';
  const dateInput = isDateField(question.field);
  const disabled = replay;

  function submitFree(e: FormEvent) {
    e.preventDefault();
    const value = draft.trim();
    if (dateInput) {
      if (!isIsoDate(value)) {
        setError(t('validation.invalidDate'));
        return;
      }
      setError(null);
      onAnswer(value, value);
      return;
    }
    if (!/^\d{1,3}$/.test(value)) {
      setError(t('question.invalidNumber'));
      return;
    }
    setError(null);
    onAnswer(Number(value), value);
  }

  return (
    <section aria-labelledby={`${baseId}-title`} className="rounded-md border border-l-4 border-info bg-info-soft p-4">
      <h3 id={`${baseId}-title`} className="flex items-center gap-2 text-lg font-semibold leading-snug text-ink">
        <CircleQuestionMark aria-hidden="true" className="size-5 shrink-0 text-info" />
        {t('question.title')}
      </h3>
      <p className="mt-1 text-[15px] text-ink-muted">{t('question.intro')}</p>
      <p id={textId} className="mt-2 font-semibold text-ink">
        {question.text}
      </p>

      {options.length > 0 ? (
        <div role="group" aria-labelledby={textId} className="mt-3 flex flex-wrap gap-2">
          {options.map((o, i) => (
            <Button
              key={i}
              variant="secondary"
              disabled={disabled}
              onClick={() => onAnswer(isConditions ? [o.value] : o.value, o.label)}
            >
              {o.label}
            </Button>
          ))}
          {isConditions && (
            <Button variant="secondary" disabled={disabled} onClick={() => onAnswer([], t('question.noneOfThese'))}>
              {t('question.noneOfThese')}
            </Button>
          )}
        </div>
      ) : (
        <form noValidate onSubmit={submitFree} className="mt-3 flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-48">
            <Field id={inputId} label={t('question.answerLabel')} error={error ?? undefined}>
              <TextInput
                id={inputId}
                type={dateInput ? 'date' : 'text'}
                inputMode={dateInput ? undefined : 'numeric'}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                disabled={disabled}
                invalid={Boolean(error)}
                aria-describedby={[textId, error ? `${inputId}-error` : null].filter(Boolean).join(' ')}
              />
            </Field>
          </div>
          <Button type="submit" variant="primary" disabled={disabled || draft.trim() === ''}>
            {t('question.apply')}
          </Button>
        </form>
      )}

      {replay && <p className="mt-2 text-[15px] text-ink-muted">{t('question.replayDisabled')}</p>}

      {changes.length > 0 && (
        <details className="mt-3">
          <summary className="cursor-pointer select-none text-[15px] font-semibold text-ink hover:text-accent">
            {t('question.changes').replace(/:\s*$/, '')} ({changes.length})
          </summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-[15px] text-ink">
            {changes.map((c) => (
              <li key={c}>{changeLabel(t, decision, c)}</li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
