import type { ReactNode } from 'react';
import { CircleCheck, CircleExclamationPoint, Info, TriangleExclamationPoint } from 'lucide-react';
import { cx } from './cx';

export type Tone = 'success' | 'warning' | 'error' | 'info' | 'neutral';

export interface StatusBadgeProps {
  tone: Tone;
  children: ReactNode;
  /** Overrides the tone's default icon. */
  icon?: ReactNode;
}

const TONES: Record<Tone, string> = {
  success: 'border-success/40 bg-success-soft text-success',
  warning: 'border-warning/40 bg-warning-soft text-warning',
  error: 'border-error/40 bg-error-soft text-error',
  info: 'border-info/40 bg-info-soft text-info',
  neutral: 'border-line bg-page text-ink-muted',
};

const ICON_CLASS = 'size-4 shrink-0';

function defaultIcon(tone: Tone): ReactNode {
  switch (tone) {
    case 'success':
      return <CircleCheck aria-hidden="true" className={ICON_CLASS} />;
    case 'warning':
      return <TriangleExclamationPoint aria-hidden="true" className={ICON_CLASS} />;
    case 'error':
      return <CircleExclamationPoint aria-hidden="true" className={ICON_CLASS} />;
    case 'info':
      return <Info aria-hidden="true" className={ICON_CLASS} />;
    case 'neutral':
      return null;
  }
}

/** A status label: always text plus icon, never colour alone. */
export function StatusBadge({ tone, children, icon }: StatusBadgeProps) {
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1.5 rounded-sm border px-2 py-0.5 text-[15px] font-semibold leading-snug',
        TONES[tone],
      )}
    >
      {icon ?? defaultIcon(tone)}
      <span>{children}</span>
    </span>
  );
}
