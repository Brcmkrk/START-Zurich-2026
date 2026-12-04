import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Circle, CircleCheck, CircleDashed, TriangleExclamationPoint } from 'lucide-react';
import { cx } from '../../components/ui';

export type StepStatus = 'complete' | 'attention' | 'not_started' | 'optional';

export interface AssessmentStepProps {
  id: string;
  step: number;
  title: string;
  description?: string;
  status: StepStatus;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}

const STATUS_ICON: Record<StepStatus, ReactNode> = {
  complete: <CircleCheck aria-hidden="true" className="size-4 shrink-0 text-success" />,
  attention: <TriangleExclamationPoint aria-hidden="true" className="size-4 shrink-0 text-warning" />,
  not_started: <Circle aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />,
  optional: <CircleDashed aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />,
};

/**
 * One numbered section of the assessment. The heading holds a button that expands or collapses the section; the
 * content stays mounted when collapsed (hidden), so nothing entered is lost and any section can be revisited.
 * The status is a discreet text with an icon, never colour alone.
 */
export function AssessmentStep({ id, step, title, description, status, open, onToggle, children }: AssessmentStepProps) {
  const { t } = useTranslation();
  const headingId = `${id}-heading`;
  const panelId = `${id}-panel`;
  const statusId = `${id}-status`;

  return (
    <section id={id} aria-labelledby={headingId} className="rounded-md border border-line bg-surface shadow-sm">
      <h2 id={headingId} className="text-xl font-semibold leading-tight text-ink">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          aria-describedby={statusId}
          onClick={onToggle}
          className="flex min-h-11 w-full items-center gap-3 rounded-md px-4 py-2.5 text-left hover:bg-page sm:px-5"
        >
          <span
            aria-hidden="true"
            className="inline-flex size-7 shrink-0 items-center justify-center rounded-sm bg-primary text-[15px] font-bold text-white"
          >
            {step}
          </span>
          <span className="min-w-0 flex-1">
            <span className="sr-only">{t('steps.stepNumber', { step })} </span>
            {title}
          </span>
          <span
            id={statusId}
            className="hidden shrink-0 items-center gap-1.5 text-[15px] font-normal text-ink-muted sm:inline-flex"
          >
            {STATUS_ICON[status]}
            {t(`steps.status.${status}`)}
          </span>
          <ChevronDown
            aria-hidden="true"
            className={cx('size-5 shrink-0 text-ink-muted transition-transform motion-reduce:transition-none', open && 'rotate-180')}
          />
        </button>
      </h2>
      {/* The status is also visible on small screens, below the heading. */}
      <p className="flex items-center gap-1.5 px-4 pb-2 text-[15px] text-ink-muted sm:hidden" aria-hidden="true">
        {STATUS_ICON[status]}
        {t(`steps.status.${status}`)}
      </p>
      <div id={panelId} hidden={!open} className="border-t border-line px-4 py-4 sm:px-5 sm:py-5">
        {description && <p className="mb-4 leading-snug text-ink-muted">{description}</p>}
        {children}
      </div>
    </section>
  );
}
