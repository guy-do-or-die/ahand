import { bitsocialAuthorOf, signHandPost } from "@ahand/sdk";
import type { Hex } from "viem";

import type { BitsocialConfig } from "./config/schema";

/**
 * A Public Hand's post in the configured Bitsocial community (`config.bitsocial`). The raiser's own
 * post key for the Hand (`postSecretOf` of the SDK, from the same master as the Hand's inbox key)
 * signs it here, so the raiser is its author; the community's node takes it at `POST /relay`, checks
 * that its link opens a live Public Hand whose words are these, and passes it on unchanged. The node
 * cannot change a word of it, and holds no key of the raiser's.
 *
 * Only the Hand's title, details and link leave the page, the same words its public address already
 * carries in `d`; the link is the Hand's open short link (`<site>/<open key>`), so a reader of the
 * community sees the Hand's card and opens it on this site. The post is a copy for readers there:
 * the Hand lives in Core and in its link, and a build without `bitsocial` offers no post at all.
 */

/** How long the page waits for the node before it says the post was not taken. */
export const POST_MS = 20_000;

/** What became of the offered post. */
export type Posted =
  | { ok: true; cid: string; author: string }
  | { ok: false; reason: "refused" | "unreachable"; detail?: string };

/** The words and link of the post: the Hand's own. */
export interface HandWords {
  title: string;
  content: string;
  link: string;
}

/** Signs the Hand's post with its post secret and hands it to the community's node. */
export async function offerHandPost(
  config: BitsocialConfig,
  secret: Hex,
  words: HandWords,
  ports: { fetch?: typeof fetch; now?: () => number } = {},
): Promise<Posted> {
  const publication = signHandPost(secret, {
    communityPublicKey: config.community,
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
    cid: answer.cid,
    author: bitsocialAuthorOf(secret).address,
  };
}
