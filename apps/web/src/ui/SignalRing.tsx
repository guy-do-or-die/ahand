import type { ReactNode } from "react";

/** The shortest arc drawn for a part above zero, so a little is never drawn as nothing. */
const SLIVER = 0.05;

/**
 * The round a Signal stands in, the one drawing of a Signal wherever it stands. In a person's
 * sheet the count keeps the middle of the round and the hand stands out of it, over its upper
 * left edge (`out`; over the upper right in the right half of a row, design/talk.css), as a gesture's hand stands out of its button: the two read as one piece and
 * the hand is not shut in a frame. Under a donation the hand alone is inside. A Signal that is
 * only counted (the gestures: ✋, 🤝, 🙌, 🙏) is given no `part` and stands on a disc of tone:
 * nothing is on its way. A Signal that comes at a sum (👍, 👎) is given `part`, how far the next
 * one is, and stands in a ring instead: a faint circle, inked that far clockwise from the top. So
 * the two kinds are told apart at a glance, and a ring always means a sum.
 *
 * The arc is in the ink of the line it stands in: amber is a Hand's reward (ui/RewardBar.tsx).
 * Decorative: the words beside it say the same, so a screen reader is told nothing twice.
 */
export function SignalRing({ part, out, children }: { /** 0..1 */ part?: number | undefined; /** The hand where it stands out of the round, over its upper left edge, as a gesture's hand stands out of its button. */ out?: ReactNode; children: ReactNode }) {
  const drawn = part === undefined || part <= 0 ? 0 : Math.min(1, Math.max(SLIVER, part));
  return (
    <span className="ah-ring" aria-hidden="true">
      <svg viewBox="0 0 40 40" focusable="false">
        {part === undefined ? <circle className="ah-ring__disc" cx="20" cy="20" r="20" /> : <circle className="ah-ring__edge" cx="20" cy="20" r="18.5" />}
        {drawn > 0 ? <circle className="ah-ring__arc" cx="20" cy="20" r="18.5" pathLength="100" strokeDasharray={`${drawn * 100} 100`} transform="rotate(-90 20 20)" /> : null}
      </svg>
      <span className="ah-ring__in">{children}</span>
      {out === undefined ? null : <span className="ah-ring__out">{out}</span>}
    </span>
  );
}
