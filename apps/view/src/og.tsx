import { readFileSync } from "node:fs";

import { cardModelOf, type CardModel, type Lang } from "@ahand/card";
import { Card, CARD_HEIGHT, CARD_WIDTH, INK, PAPER } from "@ahand/card/Card";
import { Resvg } from "@resvg/resvg-js";
import satori from "satori";

import { Lru } from "./lru.ts";
import { factsOf, type Preview } from "./preview.ts";

export { drawable, type CardModel } from "@ahand/card";

/**
 * The preview card as a 1200×630 PNG. What it shows and how it is laid out is the shared card's
 * (packages/card `Card`, `cardModelOf`), which the raise screen draws in the page from the draft;
 * this file adds only what a server needs to make a picture of it: the fonts and the lockup as
 * files read once, satori and resvg.
 *
 * Faces: the app's own, in its order: Schibsted Grotesk for Latin, Onest for Cyrillic, Noto Sans
 * for any other script (`FAMILY`). The receiver's screen sets the raiser's words in the reader's
 * device font; a picture made on a server cannot know the reader's device, so it carries the
 * app's display faces instead. No emoji in people's words: aHand draws emoji in the reader's own
 * set and an image cannot, so they are left out of the picture (`drawable`) and kept in the title
 * the messenger shows beside it. The card's own raised hand is one picture (`og/hand-raised.png`).
 *
 * Nothing here reads a clock, a random number or the network, so the same card gives the same bytes.
 */

const file = (name: string) => readFileSync(new URL(name, import.meta.url));

type Weight = 400 | 700;
interface FontEntry {
  name: string;
  data: Buffer;
  weight: Weight;
  style: "normal";
}

let fonts: FontEntry[] | undefined;
function fontsOnce(): FontEntry[] {
  fonts ??= [
    { name: "Schibsted Grotesk", data: file("./fonts/SchibstedGrotesk-400.ttf"), weight: 400, style: "normal" },
    { name: "Schibsted Grotesk", data: file("./fonts/SchibstedGrotesk-700.ttf"), weight: 700, style: "normal" },
    { name: "Onest", data: file("./fonts/onest-cyrillic-400-normal.woff"), weight: 400, style: "normal" },
    { name: "Onest", data: file("./fonts/onest-cyrillic-700-normal.woff"), weight: 700, style: "normal" },
    { name: "Noto Sans", data: file("./fonts/NotoSans-400.ttf"), weight: 400, style: "normal" },
    { name: "Noto Sans", data: file("./fonts/NotoSans-700.ttf"), weight: 700, style: "normal" },
  ];
  return fonts;
}

let marks: { light: string; dark: string; hand: string; thank: string } | undefined;
function marksOnce() {
  const uri = (name: string) => `data:image/svg+xml;base64,${file(name).toString("base64")}`;
  // The canonical lockup the app's header uses (apps/web/src/ui/marks/*.svg, the same bytes).
  // The two gestures are apps/web/src/ui/marks/*.png, the same bytes.
  const png = (name: string) => `data:image/png;base64,${file(name).toString("base64")}`;
  marks ??= { light: uri("./og/ahand-mark-light.svg"), dark: uri("./og/ahand-mark-dark.svg"), hand: png("./og/hand-raised.png"), thank: png("./og/hands-thank.png") };
  return marks;
}

/** The card's model for what the service read of an address. */
export function modelOf(preview: Preview, lang: Lang, dark: boolean): CardModel {
  return cardModelOf(factsOf(preview, lang), lang, dark);
}

/**
 * The human voice in the app's own fallback order (apps/web/src/design/tokens.css
 * `--font-display`): Schibsted Grotesk, then Onest for the Cyrillic Schibsted lacks, then Noto Sans
 * for every other script. satori falls from one to the next glyph by glyph, as a browser does, so
 * a Russian card reads in the faces the raise screen shows it in.
 */
const FAMILY = "Schibsted Grotesk, Onest, Noto Sans";

/**
 * The picture's shape: "og" is the card itself, 1200×630; "3:2" is the same card centred on its own
 * background at 1200×800, for a Farcaster cast's embed (tags.ts `MINIAPP_RATIO`), which draws 3:2.
 */
export type Shape = "og" | "3:2";

/** 1200×800: the 3:2 picture's height. */
export const TALL_HEIGHT = (CARD_WIDTH * 2) / 3;

/** The shape a request for a card's image asks for: `ar=3x2` gives "3:2", anything else the card itself. */
export function shapeOf(query: URLSearchParams): Shape {
  return query.get("ar") === "3x2" ? "3:2" : "og";
}

/** The card as SVG, then PNG at 1200×630, or 1200×800 for "3:2". */
export async function renderCard(model: CardModel, shape: Shape = "og"): Promise<Uint8Array> {
  const card = <Card model={model} target="png" family={FAMILY} marks={marksOnce()} />;
  const tall = shape === "3:2";
  const svg = await satori(
    tall ? (
      <div style={{ width: CARD_WIDTH, height: TALL_HEIGHT, display: "flex", alignItems: "center", backgroundColor: model.dark ? INK : PAPER }}>{card}</div>
    ) : (
      card
    ),
    {
      width: CARD_WIDTH,
      height: tall ? TALL_HEIGHT : CARD_HEIGHT,
      fonts: fontsOnce(),
    },
  );
  // satori has already turned every glyph into a path, so resvg needs no font. Left to itself it
  // loads every font of the machine for each card: on a host with a few thousand fonts that was
  // ~130 ms of a ~140 ms render. Off, a card takes ~11 ms, with the same bytes on any host.
  const png = new Resvg(svg, { fitTo: { mode: "width", value: CARD_WIDTH }, font: { loadSystemFonts: false } }).render().asPng();
  return new Uint8Array(png);
}

/**
 * A memory of drawn cards in front of `draw` (the render pool), keyed by the card's model and shape:
 * the model is everything the card depends on (words, terms, theme, language) and nothing else, so
 * two addresses that draw the same card share one entry, and a card whose Hand changed on chain
 * gets a new model and so a new entry. Least recently used out first, at most `entries` cards and
 * `bytes` bytes (a card is 25 to 40 kB). A card being drawn is shared by every request that asks
 * for it meanwhile. When `draw` refuses (every renderer busy, queue full) the answer is undefined.
 */
export function cardCache(
  draw: (model: CardModel, shape: Shape) => Promise<Uint8Array> | undefined,
  limits: { entries?: number; bytes?: number } = {},
) {
  const cache = new Lru<Promise<Uint8Array>>(limits.entries ?? 2_048, limits.bytes ?? 32 * 1024 * 1024);
  return (model: CardModel, shape: Shape = "og"): Promise<Uint8Array> | undefined => {
    const key = JSON.stringify([shape, model]);
    const found = cache.get(key);
    if (found) return found;
    const drawn = draw(model, shape);
    if (!drawn) return undefined;
    cache.set(key, drawn);
    drawn.then(
      (png) => cache.weigh(key, drawn, png.byteLength),
      () => cache.delete(key, drawn),
    );
    return drawn;
  };
}
