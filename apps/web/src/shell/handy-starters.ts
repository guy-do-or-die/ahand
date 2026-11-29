import { resolve } from "../routes";

/**
 * What Handy offers to be asked, by the screen it is asked from: at most three, in the person's
 * own voice (they stand on the asker's side of the chat, faint until pressed). Under the lens the
 * offers are the technical ones. The screen is told by its address, which is the same before and
 * after its gesture (/raise asks and then shows the raised hand), so each screen's offers hold in
 * both states, and nothing claims to know more of the screen than its address.
 */
export type HandyScreen = "landing" | "raise" | "hand" | "give" | "shake" | "thank" | "my" | "paper" | "other";

export function screenOf(path: string): HandyScreen {
  const name = resolve({ path: path.split(/[?#]/)[0] || "/" } as Parameters<typeof resolve>[0]).name;
  if (name === "hand" || name === "proof" || name === "care") return "hand";
  if (name === "landing" || name === "raise" || name === "give" || name === "shake" || name === "thank" || name === "my" || name === "paper") return name;
  return "other";
}

const CALM: Record<HandyScreen, readonly string[]> = {
  landing: ["common.handy.q.landing.1", "common.handy.q.landing.2", "common.handy.q.landing.3"],
  raise: ["common.handy.q.raise.1", "common.handy.q.raise.2", "common.handy.q.raise.3"],
  hand: ["common.handy.q.hand.1", "common.handy.q.hand.2", "common.handy.q.hand.3"],
  give: ["common.handy.q.give.1", "common.handy.q.give.2"],
  shake: ["common.handy.q.shake.1", "common.handy.q.shake.2"],
  thank: ["common.handy.q.thank.1", "common.handy.q.thank.2"],
  my: ["common.handy.q.my.1", "common.handy.q.landing.2"],
  // The whitepaper: Handy reads the same paper (its corpus takes docs/whitepaper from the app's branch).
  paper: ["common.handy.q.paper.1", "common.handy.q.paper.2", "common.handy.q.paper.3"],
  other: ["common.handy.q.landing.1", "common.handy.q.landing.2", "common.handy.q.landing.3"],
};

const LENS: readonly string[] = ["common.handy.q.lens.1", "common.handy.q.lens.2", "common.handy.q.lens.3"];

/** The translation keys of what to offer on a screen, calm or under the lens. */
export function startersFor(screen: HandyScreen, lens: boolean): readonly string[] {
  return lens ? LENS : CALM[screen];
}
