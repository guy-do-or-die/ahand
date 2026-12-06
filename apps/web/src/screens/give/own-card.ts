import { httpAuth, openSealed } from "@ahand/deliver";
import type { Address, Hex } from "viem";

import { CardsRefused, ModRefused, cardOf, verifyBody, type Card, type Fetch } from "../guarded/mod";

/**
 * The helper's own card (the mod's GET /v1/mine, apps/mod/src/mine.ts): what the mod found in the
 * answer they wrote, read with the answer's chat key and checked as the raiser's page checks its
 * cards. K signs the body for this Hand, the plaintext opens only with the chat key, and it must
 * name the answer asked about. Pure: no React, no network but the `fetch` the caller hands in.
 */

/** Where the helper's answer went: the mod the check before sealing found, and the Hand. */
export interface HintTarget {
  endpoint: string;
  k: Address;
  chainId: number;
  handId: bigint;
}

export interface Hint {
  giveHash: Hex;
  /** checking: held, no card yet. checked: `card` is there. junk: the mod could not read it as words. */
  state: "checking" | "checked" | "junk";
  /** The answer's own card, as the raiser's page reads one: no order, copies or hops (all zero). */
  card?: Card;
  /** open: no revision was sent yet. used: one was (this answer is it, or `revisedBy` names it). */
  revision: "open" | "used";
  revisedBy?: Hex;
}

const BYTES32 = /^0x[0-9a-fA-F]{64}$/;
const XONLY = /^(0x)?[0-9a-fA-F]{64}$/;

export function hintUrl(target: HintTarget, giveHash: Hex): string {
  return `${target.endpoint}/v1/mine/${target.chainId}/${target.handId}?give=${giveHash.toLowerCase()}`;
}

/** Opens a verified body with the answer's chat key; throws when it is not this answer's. */
export function openHint(body: Record<string, unknown>, chatKey: Hex, giveHash: Hex): Hint {
  const ask = giveHash.toLowerCase();
  if (typeof body.giveHash !== "string" || body.giveHash.toLowerCase() !== ask) throw new ModRefused("other-hand");
  const { n, sealed } = body;
  if (typeof n !== "string" || !XONLY.test(n) || typeof sealed !== "string" || sealed.length > 1 << 16) throw new CardsRefused("malformed");
  let text: string;
  try {
    text = openSealed(sealed, chatKey, n);
  } catch {
    throw new CardsRefused("not-yours");
  }
  let plain: Record<string, unknown>;
  try {
    plain = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new CardsRefused("malformed");
  }
  if (!plain || typeof plain !== "object" || typeof plain.giveHash !== "string" || plain.giveHash.toLowerCase() !== ask) throw new CardsRefused("malformed");
  const state = plain.state === "checked" || plain.state === "junk" ? plain.state : "checking";
  const hint: Hint = { giveHash: ask as Hex, state, revision: plain.revision === "open" ? "open" : "used" };
  if (state === "checked") {
    if (!plain.card || typeof plain.card !== "object") throw new CardsRefused("malformed");
    hint.card = cardOf({ ...(plain.card as object), giveHash: ask });
  }
  if (typeof plain.revisedBy === "string" && BYTES32.test(plain.revisedBy)) hint.revisedBy = plain.revisedBy.toLowerCase() as Hex;
  return hint;
}

/** The helper's card for `giveHash`, asked with its chat key's NIP-98 header; undefined while the mod does not hold it. */
export async function readHint(go: Fetch, target: HintTarget, chatKey: Hex, giveHash: Hex, signal?: AbortSignal): Promise<Hint | undefined> {
  const url = hintUrl(target, giveHash);
  const response = await go(url, { headers: { authorization: await httpAuth(url, "GET", chatKey) }, ...(signal ? { signal } : {}) });
  if (response.status === 404) return undefined;
  if (response.status === 401) throw new CardsRefused("not-yours");
  if (!response.ok) throw new Error(`mod answered ${response.status}`);
  return openHint(await verifyBody(await response.json(), target.k, target), chatKey, giveHash);
}

/**
 * Answers this tab opened the form again for: Back to such an answer's page offers no second
 * revision while the card it read before still says one is left. Kept for the life of the tab.
 */
const revised = new Set<string>();

export function markRevising(giveHash: Hex): void {
  revised.add(giveHash.toLowerCase());
}

export function revisingFrom(giveHash: Hex): boolean {
  return revised.has(giveHash.toLowerCase());
}

/**
 * Whether the answer can be improved: no revision sent yet, and a check of the raiser's not met or
 * unclear, the contact code looks for not found, or nothing the mod could read as words. An answer
 * the mod could not check by its model (its budget, a split) is not: improving it changes nothing.
 */
export function improvable(hint: Hint): boolean {
  if (hint.revision !== "open") return false;
  if (hint.state === "junk") return true;
  const card = hint.card;
  if (!card || card.verdict !== "checked") return false;
  return card.checks.some((check) => check.state !== "met") || card.contact === false;
}
