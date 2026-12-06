/**
 * The helper sees their own card (docs/guard.md, "The helper sees their own card").
 *
 * GET /v1/mine/:chain/:id?give=<giveHash> with a NIP-98 header signed by the answer's chat key,
 * `replyTo` in its sealed envelope (revise.ts says why that key is the helper's). The body is K's,
 * its plaintext sealed to that key and padded to one size, and it carries only what the mod found
 * in this answer's own words (api.ts `MineCard`): nothing about any other answer, never a hidden
 * value. A request without a good header is 401, whatever it names; a Give that is not held, or
 * that another key wrote, is the same 404, so a stranger cannot tell one from the other.
 */
import { encrypt, getConversationKey } from "nostr-tools/nip44";
import { verifyEvent } from "nostr-tools/pure";
import { hexToBytes } from "nostr-tools/utils";
import type { Hex } from "viem";

import type { Card, CheckId, MineBody, MineCard, MinePlain } from "./api.ts";
import type { Mod } from "./main.ts";
import { bareKey, helpersOf } from "./revise.ts";
import { isJunk } from "./sieve.ts";

/** Every MinePlain is padded to this many bytes: its length says nothing about the card. */
export const MINE_PLAIN_BYTES = 1024;
/** How far a NIP-98 token's time may be from this machine's (as for the raiser's cards). */
const AUTH_SKEW_SECONDS = 120;
const HTTP_AUTH_KIND = 27235;
const HEX32 = /^0x[0-9a-fA-F]{64}$/;

/** The part of a card its writer reads, keys in the order of `MineCard`. */
export function mineCard(c: Card): MineCard {
  return {
    verdict: c.verdict,
    ...(c.checks ? { checks: Object.fromEntries((Object.keys(c.checks) as CheckId[]).sort().map((id) => [id, c.checks![id]])) } : {}),
    ...(c.met !== undefined ? { met: c.met } : {}),
    ...(c.contact !== undefined ? { contact: c.contact } : {}),
    ...(c.facts !== undefined ? { facts: c.facts } : {}),
    reasons: [...c.reasons],
    mode: c.mode,
  };
}

/** MinePlain's JSON padded with trailing spaces (JSON.parse ignores them) to MINE_PLAIN_BYTES. */
export function paddedMine(plain: MinePlain): string {
  const text = JSON.stringify(plain);
  return text + " ".repeat(Math.max(0, MINE_PLAIN_BYTES - Buffer.byteLength(text)));
}

/**
 * The x-only key (bare hex) that signed `req`'s NIP-98 header for exactly this path, query and
 * method, within two minutes of now; undefined for anything else.
 */
export function nip98Signer(req: Request, url: URL): string | undefined {
  const m = /^Nostr ([A-Za-z0-9+/=_-]{1,4096})$/.exec(req.headers.get("authorization") ?? "");
  if (!m) return undefined;
  let event: { kind?: unknown; pubkey?: unknown; created_at?: unknown; tags?: unknown };
  try {
    event = JSON.parse(Buffer.from(m[1]!, "base64").toString("utf8"));
  } catch {
    return undefined;
  }
  if (!event || event.kind !== HTTP_AUTH_KIND || typeof event.pubkey !== "string" || !/^[0-9a-f]{64}$/.test(event.pubkey)) return undefined;
  if (typeof event.created_at !== "number" || Math.abs(event.created_at - Date.now() / 1000) > AUTH_SKEW_SECONDS) return undefined;
  const tags = Array.isArray(event.tags) ? (event.tags as unknown[][]) : [];
  const tag = (name: string) => tags.find((t) => Array.isArray(t) && t[0] === name)?.[1];
  const u = tag("u");
  if (typeof u !== "string" || tag("method") !== req.method) return undefined;
  try {
    const signed = new URL(u);
    if (signed.pathname.replace(/\/+$/, "") !== url.pathname.replace(/\/+$/, "") || signed.search !== url.search) return undefined;
  } catch {
    return undefined;
  }
  try {
    return verifyEvent(event as Parameters<typeof verifyEvent>[0]) ? event.pubkey : undefined;
  } catch {
    return undefined;
  }
}

export type MineAnswer = { body: MineBody } | { status: 400 | 401 | 404; error: "bad-request" | "unauthorized" | "not-found" };

/** GET /v1/mine/:chain/:id?give=…: the card of the answer the request's own key wrote. */
export function mine(mod: Mod, req: Request, url: URL, chainId: number, handId: bigint): MineAnswer {
  const signer = nip98Signer(req, url);
  if (!signer) return { status: 401, error: "unauthorized" };
  const give = url.searchParams.get("give") ?? "";
  if (!HEX32.test(give)) return { status: 400, error: "bad-request" };
  const notFound = { status: 404, error: "not-found" } as const;
  const h = mod.served(chainId, handId);
  if (!h || h.erased) return notFound;
  // A Hand with a control question shows no writer their card: whether a card exists or what it
  // says would tell a guesser, one fresh key per guess, whether the hidden fact was right.
  if (h.rule.slots.length > 0) return notFound;
  const key = give.toLowerCase();
  const helpers = helpersOf(h);
  const live = h.answers.get(key);
  const gone = live ? undefined : helpers.replaced.get(key);
  const owner = live ? bareKey(live.envelope.replyTo) : gone?.replyTo;
  if (!owner || owner !== signer) return notFound;
  let plain: MinePlain;
  if (live) {
    const card = live.card;
    const junk = !card && isJunk(live.envelope.text, live.envelope.fields as Record<string, string>);
    plain = {
      giveHash: live.giveHash,
      state: card ? "checked" : junk ? "junk" : "checking",
      ...(card ? { card: mineCard(card) } : {}),
      revision: helpers.byKey.get(owner)?.revision ? "used" : "open",
    };
  } else {
    plain = {
      giveHash: give as Hex,
      state: gone!.card ? "checked" : gone!.junk ? "junk" : "checking",
      ...(gone!.card ? { card: mineCard(gone!.card) } : {}),
      revision: "used",
      revisedBy: gone!.by,
    };
  }
  const conversation = getConversationKey(hexToBytes(mod.keys.nSecret), owner);
  return { body: { chainId, handId: handId.toString(), giveHash: plain.giveHash, n: mod.keys.n, sealed: encrypt(paddedMine(plain), conversation) } };
}
