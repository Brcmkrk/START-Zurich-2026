import { Spinner } from './Spinner';

export interface LoadingStateProps {
  label: string;
}

/** A block-level loading message. The spinner announces the label; the visible copy is hidden from AT. */
export function LoadingState({ label }: LoadingStateProps) {
  return (
    <div className="flex items-center gap-3 rounded-md border border-line bg-surface p-4 text-ink-muted">
      <Spinner label={label} />
      <span aria-hidden="true">{label}</span>
    </div>
  );
}
