import { useId, type ReactNode } from 'react';
import { cx } from './cx';

export interface PanelProps {
  as?: 'div' | 'section' | 'aside';
  title?: string;
  headingLevel?: 2 | 3;
  className?: string;
  children: ReactNode;
}

/** A plain bordered surface, optionally with a heading (which then labels a section/aside). */
export function Panel({ as = 'div', title, headingLevel = 2, className, children }: PanelProps) {
  const headingId = useId();
  const Tag = as;
  const Heading = headingLevel === 2 ? 'h2' : 'h3';
  const labelled = title && as !== 'div' ? headingId : undefined;
  return (
    <Tag aria-labelledby={labelled} className={cx('rounded-md border border-line bg-surface p-4 shadow-sm sm:p-5', className)}>
      {title && (
        <Heading
          id={headingId}
          className={cx('mb-3 font-semibold leading-tight text-ink', headingLevel === 2 ? 'text-xl' : 'text-lg')}
        >
          {title}
        </Heading>
      )}
      {children}
    </Tag>
  );
}
