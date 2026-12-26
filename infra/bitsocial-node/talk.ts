import { COMMENT_MAX } from "@ahand/sdk";

import type { Kept, Post } from "./watch.ts";

/** A comment under a post, as its author signed it. */
export interface Said {
  id: string;
  publication: Record<string, unknown>;
  /** The raiser's mark that came with it (`signRaiserMark` of the SDK): whoever reads it checks it. */
  raiser?: string;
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

export type Thread = { listed: false } | { listed: true; post: string; open: boolean; comments: Pick<Said, "id" | "publication" | "raiser">[] };

/** What is said under a Hand's post; not listed when the community has no such post or its keeper took it out. */
export function threadOf(talk: Talk, hand: string): Thread {
  const post = Object.hasOwn(talk.posts, hand) ? talk.posts[hand] : undefined;
  if (!post || post.state === "removed") return { listed: false };
  return { listed: true, post: post.cid, open: post.state === "open" && !talk.quiet, comments: shown(talk, post.cid).map(({ id, publication, raiser }) => ({ id, publication, ...(raiser ? { raiser } : {}) })) };
}

const postAt = (talk: Talk, cid: unknown): Post | undefined => Object.values(talk.posts).find((post) => post.cid === cid);

/** Why a comment is not taken, or undefined when it is: words alone, short, under an open Hand's post. */
export function whyNotSaid(talk: Talk, comment: Record<string, unknown> | undefined): string | undefined {
  const post = postAt(talk, comment?.postCid);
  if (!comment || !post) return "no-such-post";
  if (talk.quiet || post.state !== "open") return "comments-closed";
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
