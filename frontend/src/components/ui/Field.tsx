import type { ReactNode } from 'react';
import { CircleExclamationPoint } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { VisuallyHidden } from './VisuallyHidden';

export interface FieldProps {
  /** The id of the control inside; the label points to it. */
  id: string;
  label: string;
  hint?: string;
  error?: string;
  required?: boolean;
  children: ReactNode;
}

/** ids of the hint and error elements for a control, for its aria-describedby. */
export function fieldDescribedBy(id: string, opts: { hint?: unknown; error?: unknown }): string | undefined {
  const ids = [opts.hint ? `${id}-hint` : null, opts.error ? `${id}-error` : null].filter(Boolean);
  return ids.length ? ids.join(' ') : undefined;
}

/**
 * Label, optional hint, the control (children) and an error message.
 * The control itself must set id, aria-describedby={fieldDescribedBy(...)} and invalid.
 */
export function Field({ id, label, hint, error, required = false, children }: FieldProps) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold leading-snug text-ink">
        {label}
        {required && (
          <>
            <span aria-hidden="true" className="ml-0.5 text-error">
              *
            </span>
            <VisuallyHidden>{` (${t('common.required')})`}</VisuallyHidden>
          </>
        )}
      </label>
      {hint && (
        <p id={`${id}-hint`} className="text-[15px] leading-snug text-ink-muted">
          {hint}
        </p>
      )}
      {children}
      {error && <FieldError id={`${id}-error`}>{error}</FieldError>}
    </div>
  );
}

/** Error text with an icon, so the error is never shown by colour alone. */
export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-[15px] font-semibold leading-snug text-error">
      <CircleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}
