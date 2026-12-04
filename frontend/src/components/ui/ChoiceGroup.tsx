import { useId } from 'react';
import { CircleCheck } from 'lucide-react';
import { cx } from './cx';
import { FieldError } from './Field';

export interface ChoiceGroupProps {
  name: string;
  legend: string;
  hint?: string;
  error?: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}

/**
 * One choice out of a few (for example Yes / No / Unknown). Native radios in a fieldset, so arrow keys and
 * screen readers work as usual; styled as 44px segmented buttons. The chosen option shows an icon and bold
 * text, not only a colour.
 */
export function ChoiceGroup({ name, legend, hint, error, options, value, onChange, disabled = false }: ChoiceGroupProps) {
  const baseId = useId();
  const hintId = hint ? `${baseId}-hint` : undefined;
  const errorId = error ? `${baseId}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;

  return (
    <fieldset className="min-w-0" disabled={disabled}>
      <legend className="mb-1.5 font-semibold leading-snug text-ink">{legend}</legend>
      {hint && (
        <p id={hintId} className="mb-2 text-[15px] leading-snug text-ink-muted">
          {hint}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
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
                disabled && 'cursor-not-allowed opacity-60',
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
      </div>
      {error && errorId && (
        <div className="mt-1.5">
          <FieldError id={errorId}>{error}</FieldError>
        </div>
      )}
    </fieldset>
  );
}
