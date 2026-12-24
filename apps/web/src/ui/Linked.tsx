import { Fragment, useMemo } from "react";

import { config } from "../config";
import { originHere } from "../here";
import { linksIn } from "./links";

/** This site's origin: the page's own, or the configured site's where there is no page (a static draw). */
function here(): string {
  return typeof window === "undefined" ? new URL(config.site).origin : originHere();
}

/**
 * A person's words with the addresses in them made into links (ui/links.ts says which, and why
 * only those). One drawing for a Hand's details, a comment and a message.
 *
 * A link to another site opens a new tab and tells that site nothing: no referrer (a Hand's address
 * can carry its words and keys), no handle on this page, and no vouching for it to a search engine
 * (`nofollow ugc`: the words are a visitor's). A link to a screen of this site is ordinary navigation, in
 * place; one to a file of it opens as a link out does. `goesOn`: links.ts `linksIn`.
 */
export function Linked({ text, goesOn = false }: { text: string; goesOn?: boolean }) {
  const parts = useMemo(() => linksIn(text, here(), goesOn), [text, goesOn]);
  if (parts.length === 1 && typeof parts[0] === "string") return <>{text}</>;
  return (
    <>
      {parts.map((part, index) =>
        typeof part === "string" ? (
          <Fragment key={index}>{part}</Fragment>
        ) : (
          <a key={index} className="ah-words-link" href={part.href} data-own={part.own ? "" : undefined} {...(part.own ? {} : { target: "_blank", rel: "noopener noreferrer nofollow ugc" })}>
            {part.text}
          </a>
        ),
      )}
    </>
  );
}
