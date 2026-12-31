import { COMMENT_MAX, textCommitOf } from "@ahand/sdk";

import type { Kept, Post } from "./watch.ts";

/** A comment under a post, as its author signed it. */
export interface Said {
  id: string;
  publication: Record<string, unknown>;
  /** The raiser's mark that came with it (`signRaiserMark` of the SDK): whoever reads it checks it. */
  raiser?: string;
  /** The 👎 its words are the why of: its transaction and the place of its `Down` there. Whoever reads it checks it again. */
  down?: DownPlace;
  /** Taken out by the keeper or by its author. */
  gone?: true;
}

export interface Talk extends Kept {
  /** By the post's CID, in the order they came. */
  comments?: Record<string, Said[]>;
  /** The keeper closed comments everywhere. */
  quiet?: boolean;
}

/** Comments one post takes. */
export const MOST = 500;

/** One Hand of the board. The words are not here: a reader takes them from the address, which Core's dataHash answers for. */
export interface Listed {
  /** `<chain>/<core>/<number>`. */
  hand: string;
  /** The post's CID. */
  post: string;
  /** Its link without the site. */
  link: string;
  /** Its own address without the site, with the public words in it. */
  address: string;
  comments: number;
}

const shown = (talk: Talk, cid: string) => (talk.comments?.[cid] ?? []).filter((said) => !said.gone);
const path = (link: string) => link.slice(new URL(link).origin.length);

/** The Hands of the community that stand so in Core, the newest first. */
export function boardOf(talk: Talk, state: "open" | "thanked" = "open"): Listed[] {
  return Object.entries(talk.posts)
    .flatMap(([hand, post]) => (post.state === state && post.address ? [{ hand, post: post.cid, link: path(post.link), address: post.address, comments: shown(talk, post.cid).length }] : []))
    .reverse();
}

export type Thread = { listed: false } | { listed: true; post: string; open: boolean; comments: Pick<Said, "id" | "publication" | "raiser" | "down">[] };

/** Where a 👎 stands on the chain: its transaction and the place of its `Down` among the block's logs. */
export interface DownPlace {
  tx: string;
  log: number;
}

/** A 👎's why, as a comment says it: 👎, a space, the words (the site's screens/down/why.ts). */
export const WHY_MARK = "👎 ";
/**
 * Whatever draws as nothing before the words, none of which hides a 👎 from this check: every
 * character that is not a letter, a number, a symbol or a punctuation mark (format and control
 * marks, spaces, combining marks and variation selectors), and the letters and the symbol drawn blank.
 */
const LEAD = /^(?:[^\p{L}\p{N}\p{S}\p{P}]|[\u115F\u1160\u3164\uFFA0\u2800])+/u;
const isWhy = (content: unknown) => typeof content === "string" && content.replace(LEAD, "").startsWith("👎");

/** A 👎 as its `Down` names it, where it was found. */
export interface DownRead {
  handId: bigint;
  textHash: string;
}

/**
 * Whether a comment's words are the why of this 👎: a `Down` of the post's Hand (`<chain>/<core>/<number>`)
 * whose `textHash` is the bare hash of the words after the mark, as a public Hand's are committed to.
 */
export function whyHolds(down: DownRead | undefined, hand: string, content: unknown): boolean {
  if (!down || typeof content !== "string" || !content.startsWith(WHY_MARK)) return false;
  const words = content.slice(WHY_MARK.length);
  return hand.split("/")[2] === down.handId.toString() && down.textHash !== `0x${"0".repeat(64)}` && textCommitOf(words).toLowerCase() === down.textHash.toLowerCase();
}

/** A 👎's place as one word: its transaction, in small letters, and its log. */
export const placeKey = (place: DownPlace): string => `${place.tx.toLowerCase()}:${place.log}`;

/**
 * Whether a comment under the post already says the why of the 👎 at this place, or one is on its
 * way into the community (`going`, by `placeKey`): one why a 👎, however often its words come again,
 * and copies sent at once among them.
 */
export function whySaid(talk: Talk, cid: unknown, place: DownPlace, going: ReadonlySet<string> = new Set()): boolean {
  if (going.has(placeKey(place))) return true;
  return (talk.comments?.[String(cid)] ?? []).some((said) => said.down !== undefined && said.down.tx.toLowerCase() === place.tx.toLowerCase() && said.down.log === place.log);
}

/** The Hand a post stands for, by its CID. */
export function handAt(talk: Talk, cid: unknown): string | undefined {
  return Object.entries(talk.posts).find(([, post]) => post.cid === cid)?.[0];
}

/** What is said under a Hand's post; not listed when the community has no such post or its keeper took it out. */
export function threadOf(talk: Talk, hand: string): Thread {
  const post = Object.hasOwn(talk.posts, hand) ? talk.posts[hand] : undefined;
  if (!post || post.state === "removed") return { listed: false };
  return { listed: true, post: post.cid, open: post.state === "open" && !talk.quiet, comments: shown(talk, post.cid).map(({ id, publication, raiser, down }) => ({ id, publication, ...(raiser ? { raiser } : {}), ...(down ? { down } : {}) })) };
}

const postAt = (talk: Talk, cid: unknown): Post | undefined => Object.values(talk.posts).find((post) => post.cid === cid);

/**
 * Why a comment is not taken, or undefined when it is: words alone, short, under an open Hand's post.
 * The why of a 👎 comes only after the Hand's end, so under a thanked, refunded or ended Hand's post a
 * comment is still taken when it is `proven` (`whyHolds`), and under no post that was taken out. A
 * comment that begins with 👎 and is not proven is taken nowhere: on this list 👎 is a 👎's words.
 */
export function whyNotSaid(talk: Talk, comment: Record<string, unknown> | undefined, proven = false): string | undefined {
  const post = postAt(talk, comment?.postCid);
  if (!comment || !post) return "no-such-post";
  if (talk.quiet || post.state === "removed") return "comments-closed";
  if (isWhy(comment.content) && !proven) return "down-unproven";
  if (post.state !== "open" && !proven) return "comments-closed";
  if (typeof comment.content !== "string" || comment.content.trim() === "") return "no-words";
  if (comment.content.length > COMMENT_MAX) return "too-long";
  if (["title", "link", "gallery", "crosspost"].some((field) => comment[field] !== undefined)) return "words-only";
  if ((talk.comments?.[post.cid]?.length ?? 0) >= MOST) return "thread-full";
  return undefined;
}

/** Writes a taken comment down once, whichever way it came. */
export function keepSaid(talk: Talk, id: string, publication: Record<string, unknown>): void {
  const under = ((talk.comments ??= {})[String(publication.postCid)] ??= []);
  if (!under.some((said) => said.id === id)) under.push({ id, publication });
}

export function saidOf(talk: Talk, id: string | undefined): Said | undefined {
  return Object.values(talk.comments ?? {})
    .flat()
    .find((said) => said.id === id);
}
