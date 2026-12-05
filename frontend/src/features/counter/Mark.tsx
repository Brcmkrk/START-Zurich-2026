/**
 * The VaxGuide mark: a blue tile with a heavy square-cut check whose short arm ends in a separate square, the
 * "settled" point of an answer. The same drawing is public/icon.svg (favicon and app icon).
 */
export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg className="cx-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <rect width="64" height="64" fill="#1455C3" />
      <path
        d="M22 36 31 45 50 20"
        fill="none"
        stroke="#fff"
        strokeWidth="8.5"
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
      <rect x="9" y="24" width="8.5" height="8.5" fill="#fff" />
    </svg>
  );
}
