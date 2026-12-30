import type { HandRef } from "@ahand/deliver";
import { bitsocialAuthorOf, bitsocialWalletOf, bitsocialWalletProofText, handPostContent, isRaiserMark, readHandComment, signHandComment, signHandPost, signRaiserMark } from "@ahand/sdk";
import { isAddress, type Address, type Hex } from "viem";

import type { BitsocialListConfig } from "./config/schema";
import { refKey, type Claim, type Comment, type HandWords, type ListedHand, type Listing, type Offered, type Thread, type Voice, type WhyPlace } from "./lists";

/**
 * The Bitsocial kind of open list (lists.ts): a community and the node that takes its posts. The
 * raiser's own post key for the Hand (`postSecretOf` of the SDK, list "bitsocial") signs the post
 * here, so the raiser is its author; the community's node takes it at `POST /relay`, checks that its
 * link opens a live public Hand whose words are these, and passes it on unchanged. The node cannot
 * change a word of it, and holds no key of the raiser's.
 *
 * The link is an open short link of the Hand (`<site>/<open key>`), so a reader of the community sees
 * the Hand's card and opens it on this site.
 *
 * The same node gives the community's open Hands (`GET /hands`) and what is said under one
 * (`GET /comments`), and takes a comment signed here (`POST /comment`). The page speaks to it over
 * HTTP and carries none of Bitsocial's own peer-to-peer code.
 */

/** A configured community as a list. */
export function bitsocialListing(config: BitsocialListConfig): Listing {
  const at = config.name ?? config.community;
  return {
    kind: "bitsocial",
    name: "Bitsocial",
    offer: (words, secret) => offerHandPost(config, secret, words),
    elsewhere: { name: "Seedit", at, url: `https://seedit.app/#/s/${at}` },
    ...(config.shaker ? { shaker: config.shaker } : {}),
    hands: () => listedHands(config),
    thread: (hand, inbox) => threadOf(config, hand, inbox),
    claim: claimOf,
    say: (hand, entry, text, voice, down) => sayComment(config, hand, entry, text, voice, {}, down),
  };
}

type Place = Pick<BitsocialListConfig, "node" | "community" | "name">;
type Ports = { fetch?: typeof fetch; now?: () => number };

/** How long the page waits for the node before it says the post was not taken. */
export const POST_MS = 20_000;

/** The node's answer to one request, given up after `POST_MS`. */
async function ask(url: string, ports: Ports, init: RequestInit = {}): Promise<Response> {
  // AbortSignal.timeout is not in every Safari the app serves.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), POST_MS);
  try {
    return await (ports.fetch ?? fetch)(url, { ...init, signal: abort.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** Hands a signed publication to the node, and reads what became of it. */
async function hand(url: string, body: unknown, author: string, ports: Ports): Promise<Offered> {
  let response: Response;
  try {
    response = await ask(url, ports, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (error) {
    return { ok: false, reason: "unreachable", detail: String((error as Error)?.message ?? error).slice(0, 200) };
  }
  const answer = (await response.json().catch(() => undefined)) as { ok?: boolean; cid?: string; reason?: string; errors?: Record<string, string> } | undefined;
  if (!response.ok || answer?.ok !== true || typeof answer.cid !== "string") {
    const detail = answer?.reason ?? Object.values(answer?.errors ?? {})[0];
    return { ok: false, reason: response.status >= 500 || answer === undefined ? "unreachable" : "refused", ...(detail ? { detail: String(detail).slice(0, 200) } : {}) };
  }
  return { ok: true, id: answer.cid, author };
}

/** Signs the Hand's post with its post secret and hands it to the community's node. Its text begins with the Hand's terms: a reader there sees no card. */
export async function offerHandPost(config: Place, secret: Hex, words: HandWords, ports: Ports = {}): Promise<Offered> {
  const publication = signHandPost(secret, {
    communityPublicKey: config.community,
    communityName: config.name,
    title: words.title,
    content: handPostContent(words.content, words.terms),
    link: words.link,
    ...(words.by ? { author: { displayName: words.by } } : {}),
    timestamp: Math.floor((ports.now ?? Date.now)() / 1000),
  });
  return hand(`${config.node}/relay`, { publication }, bitsocialAuthorOf(secret).address, ports);
}

/** A path of this site and nothing else: a node cannot lead a reader away. */
const isPath = (path: unknown): path is string => typeof path === "string" && /^\/(?![\/\\])/.test(path);

async function read(url: string, ports: Ports): Promise<Record<string, unknown>> {
  const response = await ask(url, ports);
  if (!response.ok) throw new Error(`the list answered ${response.status}`);
  return (await response.json()) as Record<string, unknown>;
}

/** The community's Hands as its node names them: the open ones, then the thanked ones, which an older node does not give. */
export async function listedHands(config: Place, ports: Ports = {}): Promise<ListedHand[]> {
  const { hands, thanked } = await read(`${config.node}/hands`, ports);
  return [...listedOf(hands), ...listedOf(thanked).map((one) => ({ ...one, thanked: true as const }))];
}

function listedOf(hands: unknown): ListedHand[] {
  return (Array.isArray(hands) ? hands : []).flatMap((one: Record<string, unknown>) => {
    const [chain, core, handId, ...more] = String(one?.hand).split("/");
    if (more.length > 0 || !/^[0-9]{1,15}$/.test(chain ?? "") || !isAddress(core ?? "") || !/^[0-9]{1,78}$/.test(handId ?? "") || !isPath(one.link) || !isPath(one.address)) return [];
    return [{ hand: { chainId: Number(chain), core: core as Address, handId: handId! }, link: one.link, address: one.address, comments: Number.isSafeInteger(one.comments) ? (one.comments as number) : 0 }];
  });
}

/** What is said under a Hand's post: only comments whose authors signed these words for this post, in the order they were written. */
export async function threadOf(config: Place, hand: HandRef, inbox: Hex | undefined, ports: Ports = {}): Promise<Thread | undefined> {
  const thread = await read(`${config.node}/comments?hand=${encodeURIComponent(refKey(hand))}`, ports);
  if (thread.listed !== true || typeof thread.post !== "string") return undefined;
  const at = { communityPublicKey: config.community, ...(config.name ? { communityName: config.name } : {}), postCid: thread.post };
  const all = Array.isArray(thread.comments) ? thread.comments : [];
  const last = (all.at(-1) as { id?: unknown } | undefined)?.id;
  const comments = all.flatMap(({ id, publication, raiser, down }: Record<string, unknown>): Comment[] => {
    const said = readHandComment(publication, at);
    if (!said || typeof id !== "string") return [];
    const mark = { chainId: hand.chainId, core: hand.core, handId: BigInt(hand.handId), author: said.author };
    const place = placeOf(down);
    return [{ id, author: said.author, publicKey: said.publicKey, ...(said.wallet ? { account: said.wallet } : {}), raiser: inbox !== undefined && isRaiserMark(raiser, inbox, mark), ...(place ? { down: place } : {}), text: said.content, at: said.timestamp }];
  });
  return { entry: thread.post, open: thread.open === true, count: all.length, ...(typeof last === "string" ? { last } : {}), comments: comments.sort((a, b) => a.at - b.at) };
}

/** A 👎's place as the node names it, or undefined for anything that is not one. */
function placeOf(down: unknown): WhyPlace | undefined {
  const { tx, log } = (down ?? {}) as { tx?: unknown; log?: unknown };
  return typeof tx === "string" && /^0x[0-9a-f]{64}$/.test(tx) && Number.isSafeInteger(log) && (log as number) >= 0 ? { tx: tx as Hex, log: log as number } : undefined;
}

/** BSIP-22: the account signs a fixed text that names the comment key, itself and the time. */
export function claimOf(secret: Hex, account: Address, now: () => number = Date.now): Claim {
  const { address } = bitsocialAuthorOf(secret);
  const timestamp = Math.floor(now() / 1000);
  return { text: bitsocialWalletProofText(address, account, timestamp), read: (signature) => bitsocialWalletOf(address, account, timestamp, signature) };
}

/** Signs a comment and hands it to the node, with the raiser's mark when the raiser writes, and with the 👎 its words are the why of. */
export async function sayComment(config: Place, to: HandRef, entry: string, text: string, voice: Voice, ports: Ports = {}, down?: WhyPlace): Promise<Offered> {
  const { address: author } = bitsocialAuthorOf(voice.secret);
  const publication = signHandComment(voice.secret, {
    communityPublicKey: config.community,
    ...(config.name ? { communityName: config.name } : {}),
    postCid: entry,
    content: text,
    ...(voice.name || voice.wallet ? { author: { ...(voice.name ? { displayName: voice.name } : {}), ...(voice.wallet ? { wallets: { eth: voice.wallet } } : {}) } } : {}),
    timestamp: Math.floor((ports.now ?? Date.now)() / 1000),
  });
  const raiser = voice.inboxSecret ? signRaiserMark(voice.inboxSecret, { chainId: to.chainId, core: to.core, handId: BigInt(to.handId), author }) : undefined;
  return hand(`${config.node}/comment`, { publication, ...(raiser ? { raiser } : {}), ...(down ? { down } : {}) }, author, ports);
}
