import type { CSSProperties } from "react";
import { clsx } from "../lib/clsx";

/** The four gestures of a Hand: raise ✋, pass on 🤝, help 🙌, thank 🙏. */
export type GestureKind = "raise" | "shake" | "cheer" | "bow";

export const GESTURE_EMOJI: Record<GestureKind, string> = {
  raise: "✋",
  shake: "🤝",
  cheer: "🙌",
  bow: "🙏",
};

/**
 * Each gesture's own name: the protocol's word, the same in every language, as the product's
 * name is. Core calls them raise, Shake, Give and thank.
 */
export const GESTURE_WORD: Record<GestureKind, string> = {
  raise: "raise",
  shake: "shake",
  cheer: "give",
  bow: "thank",
};

/**
 * How wide each name is, in ems of its own size, as `GestureWord` sets it (the display face at
 * weight 900, letters 0.03em closer): measured in Chromium and WebKit, which agree to a hundredth.
 * A holder that gives the name a measure to fill reads it as `--word-em`.
 */
const GESTURE_WORD_EM: Record<GestureKind, number> = {
  raise: 2.46,
  shake: 2.93,
  cheer: 2,
  bow: 2.83,
};

/**
 * How far under its baseline each name reaches, in ems of its own size: only "give" has a tail.
 * A holder that must keep the name clear of what stands under it reads it as `--word-drop`.
 */
const GESTURE_WORD_DROP: Record<GestureKind, number> = {
  raise: 0,
  shake: 0,
  cheer: 0.205,
  bow: 0,
};

/** The keyframes each gesture idles with (design/tokens.css); tests read the same table. */
export const GESTURE_KEYFRAMES: Record<GestureKind, string> = {
  raise: "ah-raise",
  shake: "ah-shake",
  cheer: "ah-cheer",
  bow: "ah-bow",
};

/**
 * A gesture emoji that moves the way its gesture does: ✋ waves, 🤝 shakes, 🙌 cheers, 🙏 bows.
 * It makes its move once in a round of five seconds and rests for the remainder
 * (design/components.css, `.ah-gesture`), so a screen is alive without flickering. It belongs
 * where the gesture is the hero of the moment: the Deal card, a screen's big emoji, the main
 * action. A small emoji inside running text stays a plain <Emoji>, because motion there is only
 * noise. `turn` is the second of the round at which this one moves: gestures that share a screen
 * get different turns and so move one after another, never together. `still` keeps this one from
 * moving; `prefers-reduced-motion` stops every one of them. The emoji is decorative and hidden
 * from assistive tech: the words beside it carry the meaning.
 */
export function GestureEmoji({
  kind,
  size,
  emoji,
  still = false,
  turn,
  className,
  style,
}: {
  kind: GestureKind;
  /** Font size in px; without it the size comes from the class or the parent. */
  size?: number;
  /** Another emoji with this gesture's motion. */
  emoji?: string;
  still?: boolean;
  /** When in the five-second round this gesture moves, in seconds; unset, its place decides. */
  turn?: number;
  className?: string;
  style?: CSSProperties;
}) {
  const placed = { ...(size ? { fontSize: size } : {}), ...(turn !== undefined ? { "--gesture-turn": `${turn}s` } : {}), ...style } as CSSProperties;
  return (
    <span
      aria-hidden="true"
      data-gesture={kind}
      className={clsx("ah-gesture", `ah-gesture--${kind}`, still && "ah-gesture--still", className)}
      style={Object.keys(placed).length > 0 ? placed : undefined}
    >
      {emoji ?? GESTURE_EMOJI[kind]}
    </span>
  );
}

/**
 * A gesture's name as a quiet figure behind what stands on it: large, in the lockup's own face,
 * and barely darker than its ground. Its holder gives it its size: one size for all four on the
 * landing's cards, where they stand side by side, and on a gesture's own screen the largest that
 * fits between the header and the strip without being wider than its measure. It takes no room and no press, so nothing on the page moves
 * for it. It is a picture of a word and not text to be read: drawn by the style sheet from
 * `data-word`, so it is not selected, not found by a search of the page and not read aloud, and
 * the words in front say what the screen is for.
 * Whatever holds it is a box it can stand behind (design/components.css, `.ah-gesture-word`).
 */
export function GestureWord({ kind, className }: { kind: GestureKind; className?: string }) {
  return (
    <span
      aria-hidden="true"
      data-gesture-word={kind}
      data-word={GESTURE_WORD[kind]}
      className={clsx("ah-gesture-word", className)}
      style={{ "--word-em": GESTURE_WORD_EM[kind], "--word-drop": GESTURE_WORD_DROP[kind] } as CSSProperties}
    />
  );
}
