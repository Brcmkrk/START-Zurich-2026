import { LoaderCircle } from 'lucide-react';
import { cx } from './cx';
import { VisuallyHidden } from './VisuallyHidden';

export interface SpinnerProps {
  label: string;
  size?: 'sm' | 'md';
}

/** Functional progress indicator. The label is announced (role=status) but not shown. */
export function Spinner({ label, size = 'md' }: SpinnerProps) {
  return (
    <span role="status" className="inline-flex items-center">
      <LoaderCircle
        aria-hidden="true"
        className={cx('shrink-0 animate-spin text-primary', size === 'sm' ? 'size-4' : 'size-6')}
      />
      <VisuallyHidden>{label}</VisuallyHidden>
    </span>
  );
}
