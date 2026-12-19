/** The smallest slice drawn for a part above zero, so a little is never drawn as nothing. */
const SLIVER = 0.05;

/**
 * A part of a whole as a small disc filled clockwise from its top, set in a line of text at the
 * size of its letters. It is in the ink of the line it stands in: amber is a Hand's reward
 * (ui/RewardBar.tsx). The words beside it say the same, so a screen reader is told nothing twice.
 */
export function Pie({ part, size = "1.25em" }: { /** 0..1 */ part: number; size?: number | string }) {
  const drawn = part <= 0 ? 0 : Math.min(1, Math.max(SLIVER, part));
  return (
    <svg className="ah-pie shrink-0" viewBox="0 0 20 20" width={size} height={size} aria-hidden="true" focusable="false">
      <circle cx="10" cy="10" r="9" fill="currentColor" opacity="0.16" />
      {/* A stroke as wide as the disc's half, as long as the part: no arc to work out, and a whole is a whole. */}
      <circle cx="10" cy="10" r="4.5" fill="none" stroke="currentColor" strokeWidth="9" pathLength="100" strokeDasharray={`${drawn * 100} 100`} transform="rotate(-90 10 10)" />
    </svg>
  );
}
