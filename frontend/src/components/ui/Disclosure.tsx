import { useState, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { cx } from './cx';

export interface DisclosureProps {
  id: string;
  showLabel: string;
  hideLabel: string;
  children: ReactNode;
  defaultOpen?: boolean;
}

/** A show/hide toggle (for sources, "Show calculation"…) with aria-expanded and aria-controls. */
export function Disclosure({ id, showLabel, hideLabel, children, defaultOpen = false }: DisclosureProps) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = `${id}-content`;
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex min-h-11 items-center gap-1.5 rounded-sm px-1 font-semibold text-primary hover:text-primary-hover hover:underline"
      >
        <ChevronDown aria-hidden="true" className={cx('size-5 shrink-0', open && 'rotate-180')} />
        {open ? hideLabel : showLabel}
      </button>
      <div id={contentId} hidden={!open} className="mt-2">
        {children}
      </div>
    </div>
  );
}
