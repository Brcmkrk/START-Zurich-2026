import { useId, type ReactNode } from 'react';
import { CircleCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cx, FieldError } from '../../components/ui';

export interface AnswerControlProps {
  /** DOM id of the fieldset (the form's focusField() looks for it). */
  id: string;
  /** Name of the radio group. */
  name: string;
  legend: ReactNode;
  hint?: string;
  error?: string;
  /** Shows a visible "Required" or "Optional" tag next to the question. */
  requirement?: 'required' | 'optional';
  options: { value: string; label: string }[];
  /** '' = not answered yet. Not answered, an explicit "Unknown" and an explicit "No" are three different states. */
  value: string;
  onChange: (value: string) => void;
  /** Extra content under the options (e.g. a follow-up question). */
  children?: ReactNode;
}

/**
 * One question with a few answers (usually Yes / No / Unknown): native radios in a fieldset, styled as 44px
 * segmented buttons. Nothing is ever preselected; while nothing is chosen the question says "Not answered".
 */
export function AnswerControl({
  id,
  name,
  legend,
  hint,
  error,
  requirement,
  options,
  value,
  onChange,
  children,
}: AnswerControlProps) {
  const { t } = useTranslation();
  const baseId = useId();
  const hintId = hint ? `${baseId}-hint` : undefined;
  const errorId = error ? `${baseId}-error` : undefined;
  const answered = value !== '';
  const stateId = answered ? undefined : `${baseId}-state`;
  const describedBy = [hintId, stateId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <fieldset id={id} className="min-w-0">
      <legend className="mb-1.5 font-semibold leading-snug text-ink">
        {legend}
        {requirement && (
          <span
            className={cx(
              'ml-2 inline-block rounded-sm border px-1.5 text-[13px] font-semibold leading-5',
              requirement === 'required' ? 'border-line-strong text-ink' : 'border-line text-ink-muted',
            )}
          >
            {requirement === 'required' ? t('safety.required') : t('safety.optional')}
          </span>
        )}
      </legend>
      {hint && (
        <p id={hintId} className="mb-2 text-[15px] leading-snug text-ink-muted">
          {hint}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {options.map((o) => {
          const checked = value === o.value;
          return (
            <label
              key={o.value}
              className={cx(
                'inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-sm border px-4 py-2 text-base leading-tight',
                'has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary has-[:focus-visible]:outline-solid',
                checked
                  ? 'border-primary bg-primary-soft font-semibold text-primary-hover'
                  : error
                    ? 'border-error bg-surface text-ink hover:bg-page'
                    : 'border-line-strong bg-surface text-ink hover:bg-page',
              )}
            >
              <input
                type="radio"
                className="sr-only"
                name={name}
                value={o.value}
                checked={checked}
                onChange={() => onChange(o.value)}
                aria-describedby={describedBy}
                aria-invalid={error ? true : undefined}
              />
              {checked && <CircleCheck aria-hidden="true" className="size-4 shrink-0" />}
              <span>{o.label}</span>
            </label>
          );
        })}
        {!answered && (
          <span id={stateId} className="text-[15px] italic leading-snug text-ink-muted">
            {t('safety.notAnswered')}
          </span>
        )}
      </div>
      {error && errorId && (
        <div className="mt-1.5">
          <FieldError id={errorId}>{error}</FieldError>
        </div>
      )}
      {children}
    </fieldset>
  );
}
