import { forwardRef, type SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { cx } from './cx';
import { controlClass } from './TextInput';

export type SelectOption = { value: string; label: string };

export type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  invalid?: boolean;
  /** Shown as the first option with value "" (for "nothing chosen yet"). */
  placeholder?: string;
  options: SelectOption[];
};

/** Native select (keyboard and screen-reader friendly) with the app's control styling. */
export const Select = forwardRef<HTMLSelectElement, SelectProps>(function Select(
  { invalid = false, placeholder, options, className, ...rest },
  ref,
) {
  return (
    <div className="relative">
      <select
        ref={ref}
        aria-invalid={invalid || undefined}
        className={cx(
          controlClass,
          'appearance-none pr-10',
          invalid ? 'border-error ring-1 ring-error' : 'border-line-strong',
          className,
        )}
        {...rest}
      >
        {placeholder !== undefined && <option value="">{placeholder}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-3 top-1/2 size-5 -translate-y-1/2 text-ink-muted"
      />
    </div>
  );
});
