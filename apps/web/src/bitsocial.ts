import { bitsocialAuthorOf, signHandPost } from "@ahand/sdk";
import type { Hex } from "viem";

import type { BitsocialListConfig } from "./config/schema";
import type { HandWords, Listing, Offered } from "./lists";

/**
 * The Bitsocial kind of open list (lists.ts): a community and the node that takes its posts. The
 * raiser's own post key for the Hand (`postSecretOf` of the SDK, list "bitsocial") signs the post
 * here, so the raiser is its author; the community's node takes it at `POST /relay`, checks that its
 * link opens a live public Hand whose words are these, and passes it on unchanged. The node cannot
 * change a word of it, and holds no key of the raiser's.
 *
 * The link is the Hand's open short link (`<site>/<open key>`), so a reader of the community sees
 * the Hand's card and opens it on this site.
 */

/** A configured community as a list. */
export function bitsocialListing(config: BitsocialListConfig): Listing {
  return { kind: "bitsocial", name: "Bitsocial", offer: (words, secret) => offerHandPost(config, secret, words) };
}

/** How long the page waits for the node before it says the post was not taken. */
export const POST_MS = 20_000;

/** Signs the Hand's post with its post secret and hands it to the community's node. */
export async function offerHandPost(
  config: Pick<BitsocialListConfig, "node" | "community" | "name">,
  secret: Hex,
  words: HandWords,
  ports: { fetch?: typeof fetch; now?: () => number } = {},
): Promise<Offered> {
  const publication = signHandPost(secret, {
    communityPublicKey: config.community,
    communityName: config.name,
    title: words.title,
    content: words.content,
    link: words.link,
    timestamp: Math.floor((ports.now ?? Date.now)() / 1000),
  });
  // AbortSignal.timeout is not in every Safari the app serves.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), POST_MS);
  let response: Response;
  try {
    response = await (ports.fetch ?? fetch)(`${config.node}/relay`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ publication }),
      signal: abort.signal,
    });
  } catch (error) {
    return {
      ok: false,
      reason: "unreachable",
      detail: String((error as Error)?.message ?? error).slice(0, 200),
    };
  } finally {
    clearTimeout(timer);
  }
  const answer = (await response.json().catch(() => undefined)) as
    | {
        ok?: boolean;
        cid?: string;
        reason?: string;
        errors?: Record<string, string>;
      }
    | undefined;
  if (!response.ok || answer?.ok !== true || typeof answer.cid !== "string") {
    const detail = answer?.reason ?? Object.values(answer?.errors ?? {})[0];
    return {
      ok: false,
      reason:
        response.status >= 500 || answer === undefined
          ? "unreachable"
          : "refused",
      ...(detail ? { detail: String(detail).slice(0, 200) } : {}),
    };
  }
  return {
    ok: true,
    id: answer.cid,
    author: bitsocialAuthorOf(secret).address,
  };
}
