import type { CSSProperties } from "react";

import type { CardModel } from "./model.ts";

/**
 * The link's preview card, 1200×630: one drawing for two painters. The view server hands it to
 * satori and resvg and sends the PNG to a messenger; the raise screen draws the very same elements
 * in the page, scaled down, from the draft as it is typed. Both read one `CardModel`, so what the
 * raiser sees before raising is what a chat will show.
 *
 * It is the receiver's card drawn small (docs/app.md, "A Hand's card is the route"): two places
 * on one route. The raiser's: "Someone raised a hand:", the title in their words and, of a Public
 * Hand, one quiet line of details (a block of them made the card a page of text). The reader's:
 * the question the page asks, in the page's ink, and under it what the Hand pays. The request
 * leads and the money does not: a sum that is seen first makes the link an offer, and a link with
 * money from a site nobody knows reads as a trap. So the amount keeps the receiver's card's size,
 * on amber, and never stands without its condition ("Whoever helps and is thanked"), since thanks
 * are the raiser's own choice. A Hand without a reward has the same card and the same places. A
 * Hand that is over says how it ended in the reader's place.
 * Between them, when it was checked (a thanked Hand's Shakes, or a public Hand's open short link),
 * a quiet place says how many times the Hand was passed on, in the receiver's card's words.
 * The places stand on a hairline, as the app draws a route: the raiser's is the raised hand, the
 * passes a small quiet dot, the reader's a dot. On a page the hand is the reader's own emoji; a picture has no reader's set, so
 * it carries one drawing, Noto's (as the lockup's hands are), the same in a chat and on /raise.
 * No frame, no band, no button: a picture in a chat cannot be pressed, and the whole preview
 * already opens the link.
 *
 * Only what satori lays out is used: flex boxes, inline styles, one image. The style that differs
 * between the two painters is the line clamp, which satori spells `lineClamp` and a browser
 * `-webkit-line-clamp` (`clampStyle`). Colours are the app's raw palette (apps/web/src/design/
 * tokens.css), fixed by the model's theme, so a card looks the same in both places.
 */

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;

export const INK = "#101014";
export const PAPER = "#FAFAF7";
const AMBER = "#F5B841";

/** The quiet voice: the foreground at 62%, as a colour, since satori draws a span's opacity unevenly. */
function quiet(dark: boolean): string {
  return dark ? "rgba(250, 250, 247, 0.62)" : "rgba(16, 16, 20, 0.62)";
}

export interface CardProps {
  model: CardModel;
  /** Who paints it: "png" for satori, "dom" for a browser. Only the line clamp is spelled differently. */
  target: "png" | "dom";
  /**
   * The human voice's families, in fallback order: the app's own display face for Latin and Onest
   * for Cyrillic, as the page sets them (`--font-display`), so a glyph falls to the same face in
   * both painters.
   */
  family: string;
  /**
   * The pictures: the lockup the app's header uses, light and dark, and the two gestures the card
   * can know were made: the raised hand at the raiser's place and the thank at the end of a Hand
   * that was thanked (`HAND_SIZE`). A data: URI for satori, a URL for a page.
   */
  marks: { light: string; dark: string; hand: string; thank: string };
}

/** A block of at most `lines` lines, cut with an ellipsis. */
function clampStyle(target: CardProps["target"], lines: number): CSSProperties {
  if (target === "png") return { display: "block", lineClamp: lines } as CSSProperties;
  return { display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden" };
}

/** The longest title that stands in two lines at its size beside the route's column, in Cyrillic too, whose letters are wider. */
const TWO_LINES = 56;

/** Large for a short title, smaller as it grows; three lines at most either way. */
export function headingSize(heading: string, generic: boolean): number {
  if (generic) return 84;
  const n = [...heading].length;
  if (n <= 28) return 80;
  if (n <= TWO_LINES) return 60;
  if (n <= 90) return 52;
  return 46;
}

/** The raised hand's picture as it was drawn (136×128), and the height the card gives it. */
const HAND_SIZE = { width: 68, height: 64 };

/**
 * One place on the route, and under it the route's hairline when another place follows. A place
 * carries the gesture that was made at it, as on the receiver's card: the raise, and the thank of
 * a Hand that was thanked. The reader's place is a dot: nothing has been done there yet. The
 * passes carry no gesture: the card knows how many there were, not who made them, and an answer
 * lives in the link after `#`, which no server sees. So their place is a smaller quiet dot.
 */
function Node({ fg, line, top, hand, dot = 22 }: { fg: string; line?: string; top: number; hand?: string; dot?: number }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", flexShrink: 0, width: HAND_SIZE.width, marginRight: 22 }}>
      {hand ? (
        <img src={hand} width={HAND_SIZE.width} height={HAND_SIZE.height} alt="" style={{ flexShrink: 0, marginTop: top }} />
      ) : (
        <div style={{ display: "flex", flexShrink: 0, width: dot, height: dot, marginTop: top, borderRadius: dot / 2, backgroundColor: fg }} />
      )}
      {line ? <div style={{ display: "flex", flexGrow: 1, width: 2, marginTop: 12, backgroundColor: line }} /> : null}
    </div>
  );
}

export function Card({ model, target, family, marks }: CardProps) {
  const { dark, intro, heading, details, passed, terms, when, end, invite, thanked } = model;
  const fg = dark ? PAPER : INK;
  const bg = dark ? INK : PAPER;
  const soft = quiet(dark);
  const hair = dark ? "rgba(250, 250, 247, 0.22)" : "rgba(16, 16, 20, 0.22)";
  const generic = terms === undefined;
  const markHeight = 56;
  const markWidth = markHeight * 2.56;
  const size = headingSize(heading, generic);
  const last = invite ?? end;
  // A title that needs its third line takes it from the details: the title is what is asked.
  const quietLine = details && [...heading].length <= TWO_LINES ? details : undefined;
  return (
    <div
      style={{
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        display: "flex",
        flexDirection: "column",
        backgroundColor: bg,
        color: fg,
        fontFamily: family,
      }}
    >
      {/* The head: whose card it is, and quiet opposite it the Hand's date, which stands at the raiser. */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "44px 72px 0" }}>
        {/* The lockup's file has about 118 of its 1280 units of space on the left. */}
        <img src={dark ? marks.dark : marks.light} width={markWidth} height={markHeight} alt="" style={{ marginLeft: -(118 / 1280) * markWidth }} />
        {when ? <div style={{ display: "flex", fontFamily: family, fontSize: 28, fontWeight: 400, color: soft }}>{when}</div> : null}
      </div>
      {generic ? (
        <div style={{ display: "flex", flexGrow: 1, flexDirection: "column", justifyContent: "center", padding: "0 72px 56px" }}>
          <div style={{ ...clampStyle(target, 3), fontFamily: family, fontSize: size, fontWeight: 700, lineHeight: 1.1, letterSpacing: "-0.02em" }}>{heading}</div>
          {end ? <div style={{ display: "flex", marginTop: 24, fontFamily: family, fontSize: 34, fontWeight: 400, color: soft }}>{end}</div> : null}
        </div>
      ) : (
        <div style={{ display: "flex", flexGrow: 1, flexDirection: "column", justifyContent: "center", padding: "0 72px 40px" }}>
          {/* The raiser's place: whose words they are, then the words. */}
          <div style={{ display: "flex" }}>
            <Node fg={fg} line={hair} top={intro ? -8 : Math.max(0, Math.round(size * 0.55) - HAND_SIZE.height / 2)} hand={marks.hand} />
            <div style={{ display: "flex", flexGrow: 1, flexShrink: 1, flexBasis: 0, flexDirection: "column", paddingBottom: 34 }}>
              {intro ? (
                <div style={{ display: "flex", marginBottom: 12, fontFamily: family, fontSize: 32, fontWeight: 400, lineHeight: 1.3, color: soft }}>{intro}</div>
              ) : null}
              <div style={{ ...clampStyle(target, quietLine ? 2 : 3), fontFamily: family, fontSize: size, fontWeight: 700, lineHeight: 1.1, letterSpacing: "-0.02em" }}>
                {heading}
              </div>
              {/* The raiser's details: one quiet line. The title is what is asked; the rest is read once the link is open. */}
              {quietLine ? (
                <div style={{ ...clampStyle(target, 1), marginTop: 14, fontFamily: family, fontSize: 30, fontWeight: 400, lineHeight: 1.3, color: soft }}>{quietLine}</div>
              ) : null}
            </div>
          </div>
          {/* The passes' place: how many times it was passed on, one quiet line. */}
          {passed ? (
            <div style={{ display: "flex" }}>
              <Node fg={soft} line={hair} top={14} dot={12} />
              <div style={{ display: "flex", flexGrow: 1, flexShrink: 1, flexBasis: 0, paddingBottom: 26, fontFamily: family, fontSize: 30, fontWeight: 400, lineHeight: 1.3, color: soft }}>
                {passed}
              </div>
            </div>
          ) : null}
          {/* The reader's place, or how the Hand ended: one line in the page's ink, and under it what the Hand pays. */}
          <div style={{ display: "flex" }}>
            <Node fg={fg} top={thanked ? -8 : 11} {...(thanked ? { hand: marks.thank } : {})} />
            <div style={{ display: "flex", flexGrow: 1, flexShrink: 1, flexBasis: 0, flexDirection: "column" }}>
              {last ? (
                <div style={{ display: "flex", fontFamily: family, fontSize: 34, fontWeight: 700, lineHeight: 1.3, letterSpacing: "-0.01em" }}>{last}</div>
              ) : null}
              <div style={{ display: "flex", alignItems: "center", marginTop: 10, fontFamily: family, fontSize: 30, fontWeight: 400, lineHeight: 1.3, color: soft }}>
                {terms.before ? <span>{terms.before}</span> : null}
                {terms.amount ? (
                  <span style={{ marginLeft: terms.before ? 12 : 0, marginRight: terms.after ? 14 : 0, backgroundColor: AMBER, color: INK, borderRadius: 8, padding: "0 12px 2px", fontWeight: 700 }}>
                    {terms.amount}
                  </span>
                ) : null}
                {terms.after ? <span>{terms.after}</span> : null}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
