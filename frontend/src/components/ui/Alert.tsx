import type { ReactNode } from 'react';
import { CircleCheck, CircleExclamationPoint, Info, TriangleExclamationPoint } from 'lucide-react';
import { cx } from './cx';

export type AlertTone = 'info' | 'success' | 'warning' | 'error';

export interface AlertProps {
  tone: AlertTone;
  title?: string;
  children?: ReactNode;
  /** How screen readers announce it. Defaults: errors assertive, everything else polite. */
  live?: 'polite' | 'assertive' | 'off';
  actions?: ReactNode;
}

const TONES: Record<AlertTone, string> = {
  info: 'border-info bg-info-soft',
  success: 'border-success bg-success-soft',
  warning: 'border-warning bg-warning-soft',
  error: 'border-error bg-error-soft',
};

const ICON_TONES: Record<AlertTone, string> = {
  info: 'text-info',
  success: 'text-success',
  warning: 'text-warning',
  error: 'text-error',
};

function ToneIcon({ tone }: { tone: AlertTone }) {
  const className = cx('mt-0.5 size-5 shrink-0', ICON_TONES[tone]);
  switch (tone) {
    case 'info':
      return <Info aria-hidden="true" className={className} />;
    case 'success':
      return <CircleCheck aria-hidden="true" className={className} />;
    case 'warning':
      return <TriangleExclamationPoint aria-hidden="true" className={className} />;
    case 'error':
      return <CircleExclamationPoint aria-hidden="true" className={className} />;
  }
}

/** A message block with an icon, a left rule in the tone colour, optional title and actions. */
export function Alert({ tone, title, children, live, actions }: AlertProps) {
  const mode = live ?? (tone === 'error' ? 'assertive' : 'polite');
  const role = mode === 'assertive' ? 'alert' : mode === 'polite' ? 'status' : undefined;
  return (
    <div role={role} className={cx('flex gap-3 rounded-md border border-l-4 p-4 text-ink', TONES[tone])}>
      <ToneIcon tone={tone} />
      <div className="min-w-0 flex-1">
        {title && <p className="font-semibold leading-snug">{title}</p>}
        {children && <div className={cx('leading-snug', title && 'mt-1')}>{children}</div>}
        {actions && <div className="mt-3 flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}
