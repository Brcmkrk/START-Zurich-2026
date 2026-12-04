import { FlaskConical } from 'lucide-react';

export interface DemoBadgeProps {
  label: string;
}

/** Marks demonstration data. Always paired with a sentence that says what the data is. */
export function DemoBadge({ label }: DemoBadgeProps) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-sm border border-warning bg-warning-soft px-2 py-0.5 text-[15px] font-bold leading-snug text-warning">
      <FlaskConical aria-hidden="true" className="size-4 shrink-0" />
      <span>{label}</span>
    </span>
  );
}
