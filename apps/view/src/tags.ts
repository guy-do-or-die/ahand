import { metaOf, WORDS, type Lang } from "@ahand/card";

/**
 * The preview tags a page carries, and the site's own card: what a messenger's robot reads. Kept
 * apart from meta.ts (which reads Hands) so the app's build can write the site's card into
 * index.html without loading the reader (apps/web/vite.shared.ts `siteCard`).
 */

/** Text for an HTML attribute or element: the five characters that could end it are escaped. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export interface Card {
  title: string;
  description: string;
  /** Absolute address of the 1200×630 image. */
  image: string;
  imageAlt: string;
  /** Absolute address of the page, without any fragment. */
  url: string;
  lang: Lang;
  /** The page's own <title>, only when the Hand's title matched; otherwise the page keeps its own. */
  pageTitle?: string;
  /** The words on the one button a Farcaster cast draws under the card (`fc:miniapp`). */
  button: string;
}

/** The query the page passes on to its image: the matched `d`, the theme and the language. */
export function imageQuery(d: string | undefined, dark: boolean, lang: Lang): string {
  const parts: string[] = [];
  if (d) parts.push(`d=${d}`);
  if (dark) parts.push("th=d");
  if (lang !== "en") parts.push(`l=${lang}`);
  return parts.length > 0 ? `?${parts.join("&")}` : "";
}

/**
 * Whether a card image's query is one this server writes: `imageQuery`'s `d`, `th=d` and `l=ru`,
 * then `miniAppImage`'s `ar=3x2`, each at most once and in that order, and nothing else. Any other
 * query is a new address to a host's cache, and so a card drawn again for nothing.
 */
export function isImageQuery(rawQuery: string): boolean {
  if (rawQuery === "") return true;
  const order = ["d", "th", "l", "ar"];
  const allowed: Record<string, RegExp> = { d: /^[A-Za-z0-9_-]+$/, th: /^d$/, l: /^ru$/, ar: /^3x2$/ };
  let next = 0;
  for (const part of rawQuery.split("&")) {
    const eq = part.indexOf("=");
    const name = eq < 0 ? part : part.slice(0, eq);
    const at = order.indexOf(name);
    if (eq < 0 || at < next || !allowed[name]!.test(part.slice(eq + 1))) return false;
    next = at + 1;
  }
  return true;
}

/** The site's own card: its start page and every page that is not a Hand's. */
export function siteCardOf(site: string, lang: Lang, dark: boolean, pathname = "/"): Card {
  return { ...metaOf({ kind: "site" }, lang), image: `${site}/og/site.png${imageQuery(undefined, dark, lang)}`, url: `${site}${pathname}`, lang, button: WORDS[lang].open.site };
}

/**
 * The query a card's image takes to be drawn 3:2 (1200×800) rather than 1200×630: the same card,
 * centred on its own background. A Farcaster cast draws a mini app's card at 3:2 and crops anything else.
 */
export const MINIAPP_RATIO = "ar=3x2";

/** The address of a card's image drawn 3:2, for the `fc:miniapp` embed. */
export function miniAppImage(image: string): string {
  return `${image}${image.includes("?") ? "&" : "?"}${MINIAPP_RATIO}`;
}

/** The app's name as a Farcaster client shows it over the launched page (32 characters at most). */
export const MINIAPP_NAME = "aHand";

/** The lockup on the app's paper, 200×200 (apps/web/public/splash.png): the client's splash while the page loads. */
export const MINIAPP_SPLASH_IMAGE = "/splash.png";

/** The app's paper (apps/web/src/design/tokens.css), behind the client's splash while the page loads. */
export const MINIAPP_SPLASH = "#FAFAF7";

/**
 * The `fc:miniapp` embed (miniapps.farcaster.xyz/docs/specification, version "1"): the card drawn
 * 3:2 and one button that opens the page inside the client. The action names no `url`, so the
 * client opens the very address the cast carries, the text after `#` included, which this server
 * never sees. `type` is "launch_miniapp"; the `fc:frame` copy for older clients says "launch_frame".
 */
export function miniAppEmbed(card: Card, type: "launch_miniapp" | "launch_frame" = "launch_miniapp"): string {
  return JSON.stringify({
    version: "1",
    imageUrl: miniAppImage(card.image),
    button: { title: card.button, action: { type, name: MINIAPP_NAME, splashImageUrl: `${new URL(card.url).origin}${MINIAPP_SPLASH_IMAGE}`, splashBackgroundColor: MINIAPP_SPLASH } },
  });
}

/** The tags a messenger's preview robot reads (Open Graph and Twitter's), and a Farcaster cast's embed. */
export function metaTags(card: Card): string {
  const e = escapeHtml;
  const og = (property: string, content: string) => `<meta property="${property}" content="${e(content)}" />`;
  const tw = (name: string, content: string) => `<meta name="${name}" content="${e(content)}" />`;
  return [
    og("og:type", "website"),
    og("og:site_name", "aHand"),
    og("og:locale", card.lang === "ru" ? "ru_RU" : "en_GB"),
    og("og:url", card.url),
    og("og:title", card.title),
    og("og:description", card.description),
    og("og:image", card.image),
    og("og:image:type", "image/png"),
    og("og:image:width", "1200"),
    og("og:image:height", "630"),
    og("og:image:alt", card.imageAlt),
    tw("twitter:card", "summary_large_image"),
    tw("twitter:title", card.title),
    tw("twitter:description", card.description),
    tw("twitter:image", card.image),
    tw("twitter:image:alt", card.imageAlt),
    tw("description", card.description),
    tw("fc:miniapp", miniAppEmbed(card)),
    tw("fc:frame", miniAppEmbed(card, "launch_frame")),
  ].join("\n    ");
}

/**
 * index.html with the tags added before `</head>` and the page title set to the card's. Tags the
 * page already carries under the same names are removed first, so a robot never reads two.
 */
export function withCard(indexHtml: string, card: Card): string {
  const cleaned = indexHtml.replace(
    /\s*<meta\s+(?:property="(?:og|twitter):[^"]*"|name="(?:twitter:[^"]*|fc:[^"]*|description)")[^>]*>/gi,
    "",
  );
  const titled = card.pageTitle
    ? cleaned.replace(/<title>[\s\S]*?<\/title>/i, () => `<title>${escapeHtml(card.pageTitle!)}</title>`)
    : cleaned;
  const tags = `    ${metaTags(card)}\n  `;
  const at = titled.search(/<\/head>/i);
  return at < 0 ? `${tags}${titled}` : `${titled.slice(0, at)}${tags}${titled.slice(at)}`;
}

/**
 * index.html with the site's own card, in English: what the app's build writes into the page
 * itself, so a static host gives every page that is not a Hand's a preview without a server. A
 * server in front replaces it with the reader's language.
 */
export function withSiteCard(indexHtml: string, site: string): string {
  return withCard(indexHtml, siteCardOf(site, "en", false));
}
