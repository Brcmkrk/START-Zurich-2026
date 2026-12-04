import { useId } from 'react';

export interface CheckboxGroupProps {
  name: string;
  legend: string;
  hint?: string;
  options: { value: string; label: string }[];
  value: string[];
  onChange: (value: string[]) => void;
}

/** Several independent choices in a fieldset; each row is a 44px target with a visible native checkbox. */
export function CheckboxGroup({ name, legend, hint, options, value, onChange }: CheckboxGroupProps) {
  const baseId = useId();
  const hintId = hint ? `${baseId}-hint` : undefined;

  function toggle(optionValue: string, checked: boolean) {
    if (checked) {
      // Keep the options' order so the value is stable regardless of click order.
      const next = new Set([...value, optionValue]);
      onChange(options.map((o) => o.value).filter((v) => next.has(v)));
    } else {
      onChange(value.filter((v) => v !== optionValue));
    }
  }

  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 font-semibold leading-snug text-ink">{legend}</legend>
      {hint && (
        <p id={hintId} className="mb-2 text-[15px] leading-snug text-ink-muted">
          {hint}
        </p>
      )}
      <div className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-2">
        {options.map((o) => {
          const id = `${baseId}-${o.value}`;
          const checked = value.includes(o.value);
          return (
            <label
              key={o.value}
              htmlFor={id}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 text-base leading-snug text-ink hover:bg-page"
            >
              <input
                id={id}
                type="checkbox"
                name={name}
                value={o.value}
                checked={checked}
                onChange={(e) => toggle(o.value, e.target.checked)}
                aria-describedby={hintId}
                className="size-5 shrink-0 accent-primary"
              />
              <span>{o.label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
