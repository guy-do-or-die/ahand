/** The shortest arc drawn for a part above zero, so a little is never drawn as nothing. */
const SLIVER = 0.05;

/**
 * A Signal's hand in a small disc, the one drawing of a Signal wherever its count stands: a
 * person's sheet, the line under a donation. A Signal that comes at a sum (👍, 👎) is given
 * `part`, how far the next one is, and the disc's edge fills that far, clockwise from the top. A
 * Signal that is only counted (🙏, 🙌) is given none and has no arc: nothing is on its way.
 *
 * The arc is in the ink of the line it stands in: amber is a Hand's reward (ui/RewardBar.tsx).
 * Decorative: the words beside it say the same, so a screen reader is told nothing twice.
 */
export function SignalRing({ hand, part }: { hand: string; /** 0..1 */ part?: number | undefined }) {
  const drawn = part === undefined || part <= 0 ? 0 : Math.min(1, Math.max(SLIVER, part));
  return (
    <span className="ah-ring" aria-hidden="true">
      <svg viewBox="0 0 44 44" focusable="false">
        <circle className="ah-ring__disc" cx="22" cy="22" r="22" />
        {drawn > 0 ? <circle cx="22" cy="22" r="20.5" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" pathLength="100" strokeDasharray={`${drawn * 100} 100`} transform="rotate(-90 22 22)" /> : null}
      </svg>
      <span className="ah-ring__hand">{hand}</span>
    </span>
  );
}
