/**
 * The Boxtopus logo (the "Emblem"): an octopus-armed isometric cube inside a ring. Inline SVG, so it follows the
 * theme: the strokes use `currentColor` (give it `text-accent`) and the cube face uses the --accent-soft token.
 * Below about 40 px pass a heavier `strokeWidth` (5) so the arms stay readable. It is decorative on purpose. Every place it appears has the word "Boxtopus" beside it, so a screen reader that
 * also announced the drawing would say it twice. The source drawing is apps/web/brand/emblem.svg.
 */
export function BrandMark({ size = 32, strokeWidth = 4, className }: { size?: number; strokeWidth?: number; className?: string }) {
  return (
    <svg
      data-brand-mark=""
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 96 96"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <circle cx="48" cy="48" r="43" />
      <path d="M48 24L66 34V56L48 66L30 56V34Z" style={{ fill: "var(--accent-soft)" }} />
      <path d="M30 34L48 45L66 34" />
      <path d="M48 45V66" />
      <circle cx="41" cy="55" r="2.4" fill="currentColor" stroke="none" />
      <circle cx="55" cy="55" r="2.4" fill="currentColor" stroke="none" />
      <path d="M30 34C22 31 20 23 25 19" />
      <path d="M66 34C74 31 76 23 71 19" />
      <path d="M30 56C22 58 18 66 23 71" />
      <path d="M66 56C74 58 78 66 73 71" />
      <path d="M48 24V14" />
      <path d="M48 66V78" />
    </svg>
  );
}
