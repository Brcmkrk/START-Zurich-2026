import type { ReactNode } from 'react';

export interface FormSectionProps {
  id: string;
  /** Position in the workflow (1, 2, 3). */
  step?: number;
  title: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
}

/** A numbered section of the assessment workflow, labelled by its h2. */
export function FormSection({ id, step, title, description, actions, children }: FormSectionProps) {
  const headingId = `${id}-heading`;
  return (
    <section id={id} aria-labelledby={headingId} className="rounded-md border border-line bg-surface shadow-sm">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-start gap-3">
          {step !== undefined && (
            <span
              aria-hidden="true"
              className="mt-0.5 inline-flex size-7 shrink-0 items-center justify-center rounded-sm bg-primary text-[15px] font-bold text-white"
            >
              {step}
            </span>
          )}
          <div className="min-w-0">
            <h2 id={headingId} className="text-xl font-semibold leading-tight text-ink">
              {title}
            </h2>
            {description && <p className="mt-1 leading-snug text-ink-muted">{description}</p>}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </header>
      <div className="px-4 py-4 sm:px-5 sm:py-5">{children}</div>
    </section>
  );
}
