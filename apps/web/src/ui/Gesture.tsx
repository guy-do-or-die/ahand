import type { CSSProperties } from "react";
import { clsx } from "../lib/clsx";

/**
 * The gestures: the four a Hand is made of, raise ✋, pass on 🤝, help 🙌, thank 🙏, and the tip 🫰,
 * which anyone gives a Hand's route from their own money beside Core (AHandTip), and the objection 👎,
 * which a side of an ended Hand puts on the other for a price (AHandSignals `downRaiser`, `downGiver`).
 */
export type GestureKind = "raise" | "shake" | "give" | "thank" | "tip" | "down";

export const GESTURE_EMOJI: Record<GestureKind, string> = {
  raise: "✋",
  shake: "🤝",
  give: "🙌",
  thank: "🙏",
  tip: "🫰",
  down: "👎",
};

/**
 * What a gesture shows where the device has no glyph for its emoji. 🫰 is Emoji 14 (2021): Windows
 * 10 and iOS before 15.4 draw an empty box for it. A heart says the same kindness and every
 * device has one. The other hands are old enough to be everywhere.
 */
const GESTURE_FALLBACK: Partial<Record<GestureKind, string>> = { tip: "❤️" };

const drawn = new Map<string, boolean>();

/**
 * Whether this device draws `emoji` as a colour glyph. An emoji font draws in colour; a missing
 * glyph is a box in the text colour. Drawn once in black on a small canvas and read back: any pixel
 * whose channels differ is colour. Where there is no canvas (tests, the server) it is taken as drawn.
 */
export function drawsEmoji(emoji: string): boolean {
  const known = drawn.get(emoji);
  if (known !== undefined) return known;
  let result = true;
  try {
    if (typeof document !== "undefined") {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 24;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (context) {
        context.fillStyle = "black";
        context.textBaseline = "top";
        context.font = '20px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
        context.fillText(emoji, 0, 0);
        const pixels = context.getImageData(0, 0, 24, 24).data;
        result = false;
        for (let at = 0; at < pixels.length; at += 4) {
          if (pixels[at + 3]! > 0 && (pixels[at] !== pixels[at + 1] || pixels[at + 1] !== pixels[at + 2])) {
            result = true;
            break;
          }
        }
      }
    }
  } catch {
    result = true;
  }
  drawn.set(emoji, result);
  return result;
}

/** A gesture's emoji as this device can draw it: its own, or its fallback where its own would be a box. */
export function gestureEmoji(kind: GestureKind): string {
  const own = GESTURE_EMOJI[kind];
  const fallback = GESTURE_FALLBACK[kind];
  return fallback && !drawsEmoji(own) ? fallback : own;
}

/**
 * Each gesture's own name: the protocol's word, the same in every language, as the product's
 * name is. Core calls them raise, Shake, Give and thank.
 */
export const GESTURE_WORD: Record<GestureKind, string> = {
  raise: "raise",
  shake: "shake",
  give: "give",
  thank: "thank",
  tip: "tip",
  down: "down",
};

/**
 * How far under its baseline each name reaches, in ems of its own size: "give" and "tip" have a tail.
 * A holder that must keep the name clear of what stands under it reads it as `--word-drop`.
 */
const GESTURE_WORD_DROP: Record<GestureKind, number> = {
  raise: 0,
  shake: 0,
  give: 0.205,
  thank: 0,
  tip: 0.205,
  down: 0,
};

/** The keyframes each gesture idles with (design/tokens.css); tests read the same table. */
export const GESTURE_KEYFRAMES: Record<GestureKind, string> = {
  raise: "ah-raise",
  shake: "ah-shake",
  give: "ah-give",
  thank: "ah-thank",
  tip: "ah-tip",
  down: "ah-down",
};

/**
 * A gesture emoji that moves the way its gesture does: ✋ waves, 🤝 shakes, 🙌 cheers, 🙏 bows,
 * 🫰 snaps.
 * It makes its move once in a round of five seconds and rests for the remainder
 * (design/components.css, `.ah-gesture`), so a screen is alive without flickering. It belongs
 * where the gesture is the hero of the moment: the Hand card, a screen's big emoji, the main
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
      {emoji ?? gestureEmoji(kind)}
    </span>
  );
}

/**
 * A gesture's name as a quiet figure behind what stands on it: large, in the lockup's own face,
 * and barely darker than its ground. Its shaker gives it its size, and the size is one for all four
 * wherever they stand: the four are equal words of one vocabulary, so none is set larger for
 * having fewer letters. It takes no room and no press, so nothing on the page moves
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
      style={{ "--word-drop": GESTURE_WORD_DROP[kind] } as CSSProperties}
    />
  );
}
