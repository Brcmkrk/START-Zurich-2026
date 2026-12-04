import { forwardRef, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { cx } from '../../components/ui';
import { controlClass } from '../../components/ui/TextInput';
import { cantonName, searchCantons } from '../../lib/cantons';
import type { CantonCode } from '../../lib/config';

export interface CantonComboboxProps {
  id: string;
  value: CantonCode | '';
  onChange: (value: CantonCode | '') => void;
  onBlur?: () => void;
  invalid?: boolean;
  describedBy?: string;
  required?: boolean;
}

/**
 * Searchable canton picker (ARIA 1.2 combobox with a list box). Type a code or a name in any language ("GE",
 * "Genf", "Genève"); arrow keys move, Enter picks, Escape closes. The value is always the two-letter code; the
 * label follows the interface language. Nothing is preselected: a canton is set only when the pharmacist picks one.
 */
export const CantonCombobox = forwardRef<HTMLInputElement, CantonComboboxProps>(function CantonCombobox(
  { id, value, onChange, onBlur, invalid = false, describedBy, required = false },
  ref,
) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language;
  const listId = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  /** null = not editing: the input shows the chosen canton. */
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);

  const label = (code: CantonCode) => `${cantonName(code, lang)} (${code})`;
  const display = query ?? (value ? label(value) : '');
  const results = useMemo(() => searchCantons(query ?? '', lang), [query, lang]);

  function choose(code: CantonCode) {
    onChange(code);
    setQuery(null);
    setOpen(false);
  }

  function openList(index = 0) {
    setOpen(true);
    setActive(Math.max(0, Math.min(index, results.length - 1)));
  }

  function scrollIntoView(index: number) {
    const el = listRef.current?.children[index] as HTMLElement | undefined;
    el?.scrollIntoView?.({ block: 'nearest' });
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!open) return openList(value ? Math.max(0, results.indexOf(value)) : 0);
      const next = Math.min(active + 1, results.length - 1);
      setActive(next);
      scrollIntoView(next);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return openList(results.length - 1);
      const next = Math.max(active - 1, 0);
      setActive(next);
      scrollIntoView(next);
    } else if (e.key === 'Enter') {
      if (open && results[active]) {
        e.preventDefault();
        choose(results[active]);
      }
    } else if (e.key === 'Escape') {
      if (open || query !== null) {
        e.preventDefault();
        setOpen(false);
        setQuery(null);
      }
    } else if (e.key === 'Home' && open) {
      e.preventDefault();
      setActive(0);
      scrollIntoView(0);
    } else if (e.key === 'End' && open) {
      e.preventDefault();
      setActive(results.length - 1);
      scrollIntoView(results.length - 1);
    }
  }

  function onInputBlur() {
    // Typed text that was not picked is not a choice: an emptied field clears the canton, anything else reverts.
    if (query !== null && query.trim() === '') onChange('');
    setQuery(null);
    setOpen(false);
    onBlur?.();
  }

  const activeId = open && results[active] ? `${listId}-${results[active]}` : undefined;

  return (
    <div className="relative">
      <input
        ref={ref}
        id={id}
        type="text"
        role="combobox"
        autoComplete="off"
        spellCheck={false}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={activeId}
        aria-invalid={invalid || undefined}
        aria-required={required || undefined}
        aria-describedby={describedBy}
        placeholder={t('cantonPicker.placeholder')}
        value={display}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActive(0);
        }}
        onClick={() => (open ? setOpen(false) : openList(value ? Math.max(0, results.indexOf(value)) : 0))}
        onKeyDown={onKeyDown}
        onBlur={onInputBlur}
        className={cx(controlClass, 'pr-10', invalid ? 'border-error ring-1 ring-error' : 'border-line-strong')}
      />
      <ChevronDown aria-hidden="true" className="pointer-events-none absolute right-3 top-3 size-5 text-ink-muted" />
      <ul
        ref={listRef}
        id={listId}
        role="listbox"
        aria-label={t('cantonPicker.listLabel')}
        hidden={!open}
        className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-sm border border-line-strong bg-surface py-1 shadow-sm"
      >
        {results.length === 0 ? (
          <li role="presentation" className="px-3 py-2.5 text-ink-muted">
            {t('cantonPicker.noMatch')}
          </li>
        ) : (
          results.map((code, i) => (
            <li
              key={code}
              id={`${listId}-${code}`}
              role="option"
              aria-selected={code === value}
              // mousedown, not click: the input keeps focus, so blur does not close the list first.
              onMouseDown={(e) => {
                e.preventDefault();
                choose(code);
              }}
              onMouseMove={() => setActive(i)}
              className={cx(
                'flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 py-2 text-ink',
                i === active && 'bg-primary-soft',
                code === value && 'font-semibold',
              )}
            >
              <span>{cantonName(code, lang)}</span>
              <span className="text-[15px] text-ink-muted">{code}</span>
            </li>
          ))
        )}
      </ul>
      <span className="sr-only" aria-live="polite">
        {open ? t('cantonPicker.resultCount', { count: results.length }) : ''}
      </span>
    </div>
  );
});
