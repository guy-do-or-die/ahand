import type { Hands } from "./check.ts";

/** A post the node keeps an eye on, by the Hand it is about. */
export interface Post {
  handId: string;
  cid: string;
  link: string;
  /** The Hand's own address without the site, its public words in it (`Hands.addressOf`). */
  address?: string;
  /** What the post says of its Hand; "removed" once a moderator took it out of the list. */
  state: string;
  expiry?: number;
}

export interface Kept {
  posts: Record<string, Post>;
  /** The last block whose events were read. */
  lastBlock?: string;
}

/** Blocks a public RPC gives events for in one call. */
export const WINDOW = 200n;
/** Reads of a Hand after its event: an RPC may name the event before its own state shows it. */
const TRIES = 30;
const FINAL = new Set(["thanked", "refunded", "removed"]);

/**
 * Follows the posted Hands in Core and closes a post when its Hand is thanked, refunded or out of
 * time. It reads Core's events, not every Hand; after a long stop, when reading the open Hands
 * themselves costs fewer calls than the events missed, it reads those. A post that could not be
 * closed is tried again on the next round.
 */
export function watcher(hands: Pick<Hands, "latest" | "now" | "events">, kept: Kept, close: (post: Post, now: { state: string; block: string }) => Promise<boolean>, save: () => void) {
  /** Hands to read, and how many more times. */
  const due = new Map<string, number>();
  let running = false;

  async function round(): Promise<void> {
    if (running) return;
    running = true;
    try {
      const latest = await hands.latest();
      const open = Object.entries(kept.posts).filter(([, post]) => !FINAL.has(post.state));
      kept.lastBlock ??= String(latest.number);
      const last = BigInt(kept.lastBlock);
      if ((latest.number - last) / WINDOW > BigInt(open.length + 1)) {
        for (const [key] of open) due.set(key, 1);
        kept.lastBlock = String(latest.number);
      } else {
        const keyOf = new Map(open.map(([key, post]) => [post.handId, key]));
        for (let from = last + 1n; from <= latest.number; from += WINDOW) {
          const to = from + WINDOW - 1n < latest.number ? from + WINDOW - 1n : latest.number;
          for (const event of await hands.events(from, to)) {
            const key = keyOf.get(event.handId);
            if (key === undefined) continue;
            if (event.event === "Extended") kept.posts[key]!.expiry = event.expiry;
            if (event.event === "Thanked" || event.event === "Refunded") due.set(key, TRIES);
          }
          kept.lastBlock = String(to);
        }
      }
      for (const [key, post] of open) if (post.state === "open" && post.expiry !== undefined && latest.timestamp >= post.expiry && !due.has(key)) due.set(key, 1);
      for (const [key, tries] of [...due]) {
        const post = kept.posts[key];
        if (!post || FINAL.has(post.state)) {
          due.delete(key);
          continue;
        }
        const now = await hands.now(post.handId);
        post.expiry = now.expiry;
        if (now.state === "open" || now.state === post.state) {
          if (tries <= 1) due.delete(key);
          else due.set(key, tries - 1);
        } else if (await close(post, now)) {
          // A moderator may have removed it meanwhile: that stays.
          if (!FINAL.has(post.state)) post.state = now.state;
          due.delete(key);
        }
      }
      save();
    } finally {
      running = false;
    }
  }

  return {
    round,
    /** A post just taken: its Hand is read once more, for what happened between the check and now. */
    added: (key: string) => void due.set(key, 1),
  };
}
