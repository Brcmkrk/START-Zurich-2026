import { useId, type ReactNode } from 'react';
import { Controller, get, useFormContext, type FieldPath } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Field, fieldDescribedBy, TextInput } from '../../components/ui';
import type { DynamicQuestion } from '../assessment/model';
import { errorText } from '../assessment/errors';
import { fieldDomId } from '../assessment/factMapping';
import type { AssessmentFormValues } from '../assessment/schema';
import { AnswerControl } from './AnswerControl';

export interface DynamicQuestionFieldProps {
  question: DynamicQuestion;
  /** Form path the answer is stored at, e.g. "safety.pregnancy". */
  name: string;
  /** Show a visible Required / Optional tag. */
  showRequirement?: boolean;
  hint?: string;
  /** Follow-up content shown inside the question (e.g. the severity of an immunodeficiency). */
  children?: ReactNode;
}

/**
 * Renders one question from its description (yes/no/unknown, single choice, multiple choice, date, number), bound
 * to a form path. Text from the assessment service is shown as plain text; the frontend never interprets it.
 */
export function DynamicQuestionField({ question, name, showRequirement = true, hint, children }: DynamicQuestionFieldProps) {
  const { t } = useTranslation();
  const {
    control,
    formState: { errors },
  } = useFormContext<AssessmentFormValues>();
  const path = name as FieldPath<AssessmentFormValues>;
  const domId = fieldDomId(name);
  const checkboxBase = useId();
  const error = errorText(t, get(errors, name));
  const label = question.text?.trim() ? question.text : t(question.translation_key);
  const reason = question.reason_key ? t(question.reason_key) : undefined;
  const hintText = [reason, hint].filter(Boolean).join(' ') || undefined;
  const requirement = showRequirement ? (question.required ? 'required' : 'optional') : undefined;
  const options = question.available_options.map((o) => ({ value: o.value, label: t(o.translation_key) }));

  return (
    <Controller
      control={control}
      name={path}
      render={({ field }) => {
        switch (question.input_type) {
          case 'yes_no_unknown':
          case 'single_choice':
            return (
              <AnswerControl
                id={domId}
                name={`${domId}-radio`}
                legend={label}
                hint={hintText}
                error={error}
                requirement={requirement}
                options={options}
                value={typeof field.value === 'string' ? field.value : ''}
                onChange={(v) => field.onChange(v)}
              >
                {children}
              </AnswerControl>
            );
          case 'multi_choice': {
            const value: string[] = Array.isArray(field.value) ? (field.value as string[]) : [];
            return (
              <fieldset id={domId} className="min-w-0">
                <legend className="mb-1.5 font-semibold leading-snug text-ink">{label}</legend>
                {hintText && <p className="mb-2 text-[15px] leading-snug text-ink-muted">{hintText}</p>}
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
                  {options.map((o) => {
                    const id = `${checkboxBase}-${o.value}`;
                    return (
                      <label
                        key={o.value}
                        htmlFor={id}
                        className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 leading-snug text-ink hover:bg-page"
                      >
                        <input
                          id={id}
                          type="checkbox"
                          className="size-5 shrink-0 accent-primary"
                          checked={value.includes(o.value)}
                          onChange={(e) =>
                            field.onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))
                          }
                        />
                        <span>{o.label}</span>
                      </label>
                    );
                  })}
                </div>
                {children}
              </fieldset>
            );
          }
          case 'date':
          case 'number':
            return (
              <div>
                <Field id={domId} label={label} hint={hintText} error={error} required={question.required}>
                  <TextInput
                    id={domId}
                    type={question.input_type === 'date' ? 'date' : 'text'}
                    inputMode={question.input_type === 'number' ? 'numeric' : undefined}
                    value={typeof field.value === 'string' ? field.value : ''}
                    onChange={(e) => field.onChange(e.target.value)}
                    onBlur={field.onBlur}
                    invalid={Boolean(error)}
                    aria-describedby={fieldDescribedBy(domId, { hint: hintText, error })}
                  />
                </Field>
                {children}
              </div>
            );
        }
      }}
    />
  );
}
