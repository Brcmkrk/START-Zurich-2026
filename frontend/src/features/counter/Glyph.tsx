import type { Tone } from './model';

/** One shape per tone, so an answer reads without colour: check, document, question mark, ring, arrow, dash. */
const PATHS: Record<Tone, string> = {
  yes: 'M3.5 9.5l3.5 3.5 7.5-8',
  cond: 'M4.5 2.5h6l3 3v10h-9z M10.5 2.5v3h3',
  open: 'M6.2 6.6a2.9 2.9 0 1 1 4 2.7c-.9.4-1.2 1-1.2 1.9v.6 M9 13.4v1.8',
  later: 'M9 3.4a5.6 5.6 0 1 0 0.01 0 M9 5.6V9l2.4 1.6',
  stop: 'M3 9h10 M9.5 4.5L14 9l-4.5 4.5',
  no: 'M3.5 9h11',
};

export function Glyph({ tone }: { tone: Tone }) {
  return (
    <svg className="cx-glyph" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
      <path
        d={PATHS[tone]}
        fill="none"
        stroke="currentColor"
        strokeWidth={tone === 'cond' ? 1.7 : 2.1}
        strokeLinecap="square"
      />
    </svg>
  );
}
