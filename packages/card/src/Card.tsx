import type { CSSProperties } from "react";

import type { CardModel } from "./model.ts";

/**
 * The link's preview card, 1200×630: one drawing for two painters. The view server hands it to
 * satori and resvg and sends the PNG to a messenger; the raise screen draws the very same elements
 * in the page, scaled down, from the draft as it is typed. Both read one `CardModel`, so what the
 * raiser sees before raising is what a chat will show.
 *
 * It is read at a glance in a feed, by someone who knows nothing of aHand, so it says three
 * things and each once: what is asked (the title, in the raiser's words, under "Someone raised a
 * hand:"), what it pays (the amount, large on amber, in the head opposite the lockup: money stands
 * on amber as on the receiver's card, with the date quiet under it), and what opening the link is
 * for (the foot, in the page's ink). The raiser's details are one quiet line: a block of them made
 * the card a page of text. A Hand that is over says what it came to in place of the foot's words.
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
  /** The lockup the app's header uses, light and dark: a data: URI for satori, a URL for a page. */
  marks: { light: string; dark: string };
}

/** A block of at most `lines` lines, cut with an ellipsis. */
function clampStyle(target: CardProps["target"], lines: number): CSSProperties {
  if (target === "png") return { display: "block", lineClamp: lines } as CSSProperties;
  return { display: "-webkit-box", WebkitLineClamp: lines, WebkitBoxOrient: "vertical", overflow: "hidden" };
}

/** Large for a short title, smaller as it grows; three lines at most either way. */
export function headingSize(heading: string, generic: boolean): number {
  if (generic) return 84;
  const n = [...heading].length;
  if (n <= 28) return 80;
  if (n <= 56) return 66;
  if (n <= 90) return 56;
  return 48;
}

export function Card({ model, target, family, marks }: CardProps) {
  const { dark, intro, heading, details, terms, when, end, invite } = model;
  const fg = dark ? PAPER : INK;
  const bg = dark ? INK : PAPER;
  const soft = quiet(dark);
  const generic = terms === undefined;
  const markHeight = 56;
  const markWidth = markHeight * 2.56;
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
      {/* The head: whose card it is, and opposite it the terms, what a stranger weighs first: what the Hand pays, large, and until when under it. */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", padding: "44px 72px 0" }}>
        {/* The lockup's file has about 118 of its 1280 units of space on the left. */}
        <img src={dark ? marks.dark : marks.light} width={markWidth} height={markHeight} alt="" style={{ marginTop: 8, marginLeft: -(118 / 1280) * markWidth }} />
        {terms ? (
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", fontFamily: family, color: soft }}>
            <div style={{ display: "flex", alignItems: "center", minHeight: 72, fontSize: 30, fontWeight: 400 }}>
              {terms.before ? <span>{terms.before}</span> : null}
              {terms.amount ? (
                <span style={{ marginLeft: 16, backgroundColor: AMBER, color: INK, borderRadius: 12, padding: "2px 20px 4px", fontSize: 60, fontWeight: 700, letterSpacing: "-0.02em" }}>{terms.amount}</span>
              ) : null}
              {terms.after ? <span style={{ marginLeft: 16 }}>{terms.after}</span> : null}
            </div>
            {when ? <div style={{ display: "flex", marginTop: 8, fontSize: 26, fontWeight: 400 }}>{when}</div> : null}
          </div>
        ) : null}
      </div>
      <div style={{ display: "flex", flexGrow: 1, flexDirection: "column", justifyContent: "center", padding: invite ? "0 72px" : "0 72px 56px" }}>
        {intro ? (
          <div style={{ display: "flex", marginBottom: 14, fontFamily: family, fontSize: 32, fontWeight: 400, color: soft }}>{intro}</div>
        ) : null}
        <div
          style={{
            ...clampStyle(target, details ? 2 : 3),
            fontFamily: family,
            fontSize: headingSize(heading, generic),
            fontWeight: 700,
            lineHeight: 1.1,
            letterSpacing: "-0.02em",
          }}
        >
          {heading}
        </div>
        {/* The raiser's details: one quiet line. The title is what is asked; the rest is read once the link is open. */}
        {details ? (
          <div style={{ ...clampStyle(target, 1), marginTop: 16, fontFamily: family, fontSize: 30, fontWeight: 400, lineHeight: 1.3, color: soft }}>{details}</div>
        ) : null}
        {end ? (
          <div
            style={{
              display: "flex",
              marginTop: 24,
              fontFamily: family,
              fontSize: generic ? 34 : 30,
              fontWeight: generic ? 400 : 700,
              color: generic ? soft : fg,
            }}
          >
            {end}
          </div>
        ) : null}
      </div>
      {/* The foot: what opening the link is for, in the page's ink, on one line in either language. */}
      {invite ? (
        <div style={{ display: "flex", padding: "0 72px 48px", fontFamily: family, fontSize: 34, fontWeight: 700, letterSpacing: "-0.01em" }}>{invite}</div>
      ) : null}
    </div>
  );
}
