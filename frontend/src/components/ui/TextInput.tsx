import { forwardRef, type InputHTMLAttributes } from 'react';
import { cx } from './cx';

export type TextInputProps = InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean };

export const controlClass =
  'block w-full min-h-11 rounded-sm border bg-surface px-3 py-2 text-base text-ink placeholder:text-ink-muted ' +
  'disabled:cursor-not-allowed disabled:bg-page disabled:text-ink-muted';

/** Text-like input (text, date, number…). Sets aria-invalid when `invalid`. */
export const TextInput = forwardRef<HTMLInputElement, TextInputProps>(function TextInput(
  { invalid = false, className, type = 'text', ...rest },
  ref,
) {
  return (
    <input
      ref={ref}
      type={type}
      aria-invalid={invalid || undefined}
      className={cx(controlClass, invalid ? 'border-error ring-1 ring-error' : 'border-line-strong', className)}
      {...rest}
    />
  );
});
