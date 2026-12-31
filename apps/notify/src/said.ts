import { isRaiserMark, readDescriptionOf, readHand, readHandComment, viewOf } from "@ahand/sdk";
import { createPublicClient, fallback, http, isAddressEqual, type Address, type PublicClient } from "viem";

/**
 * Reads a comment under a public Hand from the open list it stands in (docs/app.md "Open Hands").
 * The list's node says that one came. It is not taken at its word: the comment counts when its
 * author's signature holds, and whom to tell is the inbox key in the Hand's own address, whose
 * words Core's dataHash answers for.
 */
export interface ListPlace {
  /** The node's origin. */
  node: string;
  /** The community's public key, and its name when it has one. */
  community: string;
  name?: string;
}

export interface SaidUnder {
  /** The Hand's inbox key: its raiser is the one to tell. */
  to: string;
  /** Written by the raiser. */
  own: boolean;
  /** Seconds, by the author's clock. */
  at: number;
  /** The ids of the Hand's comments, in the order they came. */
  ids: string[];
}

/** A Hand as a list names it, `<chain>/<core>/<number>`, and a comment's id there. Undefined when no list has it. Throws when a list or the chain did not answer. */
export type ReadSaid = (hand: string, id: string) => Promise<SaidUnder | undefined>;

export const HAND_KEY = /^[0-9]{1,15}\/0x[0-9a-f]{40}\/[0-9]{1,78}$/;
export const COMMENT_ID = /^[A-Za-z0-9]{10,128}$/;
/** How long a list's node has to answer. */
const NODE_MS = 3_000;

export function saidIn(lists: readonly ListPlace[], rpcs: readonly string[], chainId: number, cores: readonly Address[], fetchFn: typeof fetch = fetch): ReadSaid {
  const client = createPublicClient({ transport: fallback(rpcs.map((rpc) => http(rpc, { timeout: 2_000, retryCount: 0 })), { retryCount: 1 }) }) as PublicClient;
  const ask = async (url: string): Promise<Record<string, unknown>> => {
    const answer = await fetchFn(url, { signal: AbortSignal.timeout(NODE_MS), redirect: "error" });
    if (!answer.ok) throw new Error(`a list answered ${answer.status}`);
    return (await answer.json()) as Record<string, unknown>;
  };

  async function inboxOf(address: string, core: Address, handId: bigint) {
    let raiser: Address | undefined;
    const { seen, hand, publicPart } = await viewOf(
      `https://ahand.in${address}`,
      async (named) => {
        if (named.chainId !== chainId || !named.core || !isAddressEqual(named.core, core) || named.handId !== handId) throw new Error("the address names another Hand");
        const read = await readHand(client, core, handId);
        raiser = read.coreHand.raiser;
        return read.hand;
      },
      { canonicalCore: core, siteChain: chainId },
    );
    if (seen.shape !== "described" || !hand || !publicPart || !raiser) return undefined;
    const read = readDescriptionOf(hand, publicPart);
    return read.status === "attached" && read.inbox ? { inbox: read.inbox, raiser } : undefined;
  }

  return async (key, id) => {
    const [chain, core, number] = key.split("/") as [string, Address, string];
    if (Number(chain) !== chainId || !cores.some((one) => isAddressEqual(one, core))) return undefined;
    for (const list of lists) {
      const thread = await ask(`${list.node}/comments?hand=${encodeURIComponent(key)}`);
      const comments = (Array.isArray(thread.comments) ? thread.comments : []) as { id?: unknown; publication?: unknown; raiser?: unknown }[];
      const one = comments.find((comment) => comment?.id === id);
      if (thread.listed !== true || typeof thread.post !== "string" || !one) continue;
      const said = readHandComment(one.publication, { communityPublicKey: list.community, ...(list.name ? { communityName: list.name } : {}), postCid: thread.post });
      if (!said) continue;
      const { hands } = await ask(`${list.node}/hands`);
      const listed = (Array.isArray(hands) ? hands : []).find((hand: Record<string, unknown>) => hand?.hand === key) as { address?: unknown } | undefined;
      if (typeof listed?.address !== "string" || !/^\/(?![/\\])/.test(listed.address)) continue;
      const found = await inboxOf(listed.address, core, BigInt(number));
      if (!found) continue;
      const own = isRaiserMark(one.raiser, found.inbox, { chainId, core, handId: BigInt(number), author: said.author }) || (said.wallet !== undefined && isAddressEqual(said.wallet, found.raiser));
      return { to: found.inbox.slice(2).toLowerCase(), own, at: said.timestamp, ids: comments.map((comment) => String(comment?.id)) };
    }
    return undefined;
  };
}
