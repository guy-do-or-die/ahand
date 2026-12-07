import { metaOf, WORDS, type Lang } from "@ahand/card";

import { factsOf, type Preview } from "./preview.ts";
import { imageQuery, siteCardOf, type Card } from "./tags.ts";

export { oneLine } from "@ahand/card";
export { escapeHtml, metaTags, miniAppEmbed, miniAppImage, withCard, withSiteCard, type Card } from "./tags.ts";

/**
 * What the preview tags say for an address, in the reader's language: the shared card's title
 * and description (packages/card `metaOf`), the very lines the raise screen shows under its card.
 */
export function cardOf(preview: Preview, site: string, lang: Lang, dark: boolean, pathname = "/"): Card {
  const text = metaOf(factsOf(preview, lang), lang);
  if (preview.kind === "site") return siteCardOf(site, lang, dark, pathname);
  if (preview.kind === "generic") {
    return {
      ...text,
      image: `${site}/og/generic.png${imageQuery(undefined, dark, lang)}`,
      url: `${site}${pathname}`,
      lang,
      button: WORDS[lang].open.hand,
    };
  }
  const titled = preview.title !== undefined;
  return {
    ...text,
    image: `${site}/og${preview.path}.png${imageQuery(preview.d, dark, lang)}`,
    url: `${site}${preview.path}${preview.d ? `?d=${preview.d}` : ""}`,
    lang,
    button: WORDS[lang].open.hand,
    ...(titled ? { pageTitle: `${text.title} · aHand` } : {}),
  };
}
