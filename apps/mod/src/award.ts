/**
 * Payment and reveal (READER.md §4.7–§4.10).
 *
 * - `pick`: the owner's EIP-712 Pick over a cardsHash this mod published; J_id relays
 *   `G.thankPicked` with the route and Give only the mod holds.
 * - `award`: after `terms.deadline`, if the Hand's autoAward stands, K signs `Award` for the earliest
 *   card with every check met, unless five or more wrong answers came before it or two such cards
 *   each say they are the person, and J_id sends `G.award`. Anyone may
 *   call it; only K's signature makes it pay.
 * - `watchPaid`: when Core shows the Hand thanked, the paid answer's envelope (words, fields, salt,
 *   give link) goes to R by NIP-17, and every answer and the rule's values are erased. A Hand closed
 *   without a thank is a refund. Unpaid answers are erased then too.
 */
import { encodeAbiParameters, hashTypedData, isAddressEqual, keccak256, recoverTypedDataAddress, zeroHash, type Hex } from "viem";
import { AWARD_TYPES, PICK_TYPES, THANK_TAG, guardDomain } from "@ahand/sdk";

import type { AwardBody, GuardedGive, PickBody, PickRequest } from "./api.ts";
import { AWARD_WRONG_BEFORE, conflictingIdentity } from "./cards.ts";
import { awardable } from "./ensname.ts";
import { errorCode, log } from "./log.ts";
import type { Answer, Mod, ServedHand } from "./main.ts";
import { publish, sealTo } from "./nostr.ts";
import { pointsAtOther } from "./observe.ts";
import { ensureName, nameDue } from "./spawn.ts";

const HEX32 = /^0x[0-9a-fA-F]{64}$/;
/** An owner's signature: 65 bytes from a key, longer from an account with code (ERC-1271), up to 2 KB as a consent's. */
const SIG = /^0x[0-9a-fA-F]{2,4096}$/;

export function thankTag(tag: string, cardsHash: Hex): Hex {
  return keccak256(encodeAbiParameters([{ type: "string" }, { type: "bytes32" }], [tag, cardsHash]));
}

/**
 * POST /v1/pick. The owner's signature is checked first, over the request's own giveHash and
 * cardsHash, and every refusal to anyone else is the same "bad-sig": nobody but the owner learns
 * whether a cardsHash was published or a Give is held (REVIEW-1 #16).
 */
export async function pick(mod: Mod, req: PickRequest): Promise<PickBody> {
  const scope = { chainId: req.chainId, handId: String(req.handId) };
  const h = mod.served(req.chainId, req.handId);
  if (!h) return { ...scope, refused: "unknown-give" };
  if (!HEX32.test(req.giveHash ?? "") || !HEX32.test(req.cardsHash ?? "") || typeof req.sig !== "string" || !SIG.test(req.sig)) {
    return { ...scope, refused: "bad-sig" };
  }
  const message = { handId: h.handId, giveHash: req.giveHash, cardsHash: req.cardsHash };
  const d = guardDomain(h.chainId, h.guard);
  let byOwner = false;
  try {
    const signer = await recoverTypedDataAddress({ domain: d, types: PICK_TYPES, primaryType: "Pick", message, signature: req.sig });
    byOwner = isAddressEqual(signer, h.owner);
  } catch {
    byOwner = false;
  }
  if (!byOwner) {
    // ERC-1271 / 7702: the guard checks with SignatureChecker; we ask the owner's code the same way.
    byOwner = await mod.chain.signerCodeSays(h.owner, hashTypedData({ domain: d, types: PICK_TYPES, primaryType: "Pick", message }), req.sig);
  }
  if (!byOwner) return { ...scope, refused: "bad-sig" };
  // From here on the caller is the owner, who may know what is published.
  if (!h.published.has(req.cardsHash.toLowerCase())) return { ...scope, refused: "unknown-cards" };
  const answer = h.answers.get(req.giveHash.toLowerCase());
  if (!answer) return { ...scope, refused: "unknown-give" };
  // On a rule that seeks a person, someone else's whereabouts are given only by that person: no
  // thank through the mod reveals them.
  if (locatesOther(answer, h.seeksPerson)) return { ...scope, refused: "third-party-locator" };
  try {
    const txHash = await mod.chain.thankPicked(h.guard, h.handId, answer.shakes, answer.give, req.cardsHash, req.sig);
    h.pick = { giveHash: req.giveHash, cardsHash: req.cardsHash, txHash };
    log("I_PICK", { hand: h.handId, tx: txHash });
    return { ...scope, txHash };
  } catch (error) {
    log("E_PICK", { hand: h.handId, kind: errorCode(error) });
    throw error;
  }
}

/**
 * On a rule that seeks a person (`seeksPerson`, recorded at the rule's acceptance), whether an
 * answer tells where a private person other than the writer can be found now: its card says so
 * (`third_party_locator`), or, on a card the model did not read (or none yet), code finds a contact
 * pointed at someone else. A checked card keeps the verdict that weighed who speaks. On any other
 * rule, never: a seller's or a mechanic's contact is what the request asked for.
 */
export function locatesOther(answer: Pick<Answer, "card" | "envelope">, seeksPerson: boolean): boolean {
  if (!seeksPerson) return false;
  const card = answer.card;
  if (card?.reasons.includes("third_party_locator")) return true;
  return card?.verdict !== "checked" && pointsAtOther(answer.envelope.text);
}

/**
 * POST /v1/award/:chain/:id. Concurrent calls share one signature and one transaction; the answers
 * held before the call are checked first, so the earliest card is chosen among all of them.
 */
export function award(mod: Mod, chainId: number, handId: bigint): Promise<AwardBody> {
  const h = mod.served(chainId, handId);
  if (!h) return awardOnce(mod, chainId, handId);
  if (h.awarding) return h.awarding;
  const run = awardOnce(mod, chainId, handId);
  h.awarding = run;
  // A refusal or a failed send may be tried again by a later call; a sent Award is kept.
  run.then((body) => {
    if (!("txHash" in body)) h.awarding = undefined;
  }, () => (h.awarding = undefined));
  return run;
}

async function awardOnce(mod: Mod, chainId: number, handId: bigint): Promise<AwardBody> {
  const scope = { chainId, handId: handId.toString() };
  const h = mod.served(chainId, handId);
  if (!h) return { ...scope, refused: "no-pass" };
  const now = await mod.chain.now();
  mod.chainTime = Math.max(mod.chainTime, now.timestamp);
  if (now.timestamp < h.terms.deadline) return { ...scope, refused: "too-early" };
  if (!h.terms.autoAward || h.engine.autoAwardOff()) return { ...scope, refused: "no-auto-award" };
  if (h.award) return { ...scope, ...h.award, awardSig: h.award.awardSig };
  // The guard pays an Award only for a Hand whose name names this K: name it first, or refuse.
  if (mod.spawner && !(await ensureName(mod, h))) return { ...scope, refused: "no-name" };
  await mod.allChecked(h);
  // C5a: on a rule that names a person, only an answer the person signed is awarded.
  const candidates = awardable(h.cards, h.rule.person);
  // Two who each say they are the person and both qualify: who speaks never picks between them.
  if (conflictingIdentity(candidates)) return { ...scope, refused: "conflicting-identity" };
  const best = mod.engine.awardCard(candidates);
  const answer = best && h.answers.get(best.giveHash.toLowerCase());
  if (!best || !answer || !h.plain) return { ...scope, refused: "no-pass" };
  // Guessing the hidden facts: past the limit before it, that card is not paid by K.
  if (best.wrongGuessesBefore >= AWARD_WRONG_BEFORE) return { ...scope, refused: "no-auto-award" };
  const cardsHash = h.plain.cardsHash;
  const awardSig = await mod.keys.k.signTypedData({
    domain: guardDomain(h.chainId, h.guard),
    types: AWARD_TYPES,
    primaryType: "Award",
    message: { handId: h.handId, giveHash: best.giveHash, cardsHash },
  });
  try {
    const txHash = await mod.chain.award(h.guard, h.handId, answer.shakes, answer.give, cardsHash, awardSig);
    h.award = { giveHash: best.giveHash, cardsHash, txHash, awardSig };
    log("I_AWARD", { hand: h.handId, tx: txHash });
    return { ...scope, txHash, giveHash: best.giveHash, cardsHash, awardSig };
  } catch (error) {
    log("E_AWARD", { hand: h.handId, kind: errorCode(error) });
    throw error;
  }
}

/**
 * The reveal R receives: the paid helper's give as the helper sent it (words, fields, salt, give
 * link unchanged), resealed by N. So that `@ahand/deliver`'s `unwrapEnvelope` takes it, its
 * `replyTo` is N, the seal's author; the helper's own chat key, where the asker's replies go after
 * payment, travels in `helper`. An empty `fields` is left out (`checkEnvelope` refuses one).
 * `receipt`: the model's receipt id for this answer, if the model checked it. It comes from the
 * model's gateway, which read the text, so it never rode on a card: only here, once R paid.
 */
export function revealEnvelope(
  given: GuardedGive,
  n: Hex,
  receipt?: string,
): Omit<GuardedGive, "fields"> & { fields?: GuardedGive["fields"]; helper: Hex; receipt?: string } {
  const hasFields = Object.values(given.fields).some((v) => v !== undefined);
  return {
    v: 1,
    kind: "give",
    hand: given.hand,
    giveLink: given.giveLink,
    text: given.text,
    ...(hasFields ? { fields: given.fields } : {}),
    salt: given.salt,
    replyTo: n,
    helper: given.replyTo,
    ...(receipt ? { receipt } : {}),
  };
}

/**
 * Erases what the Hand held: answers' words, fields and salts, the rule's hidden values, and the
 * core's state (compiled spellings, every wrong guess), and the Held receipts the mod serves for
 * its answers (`held`: the mod's map). Counters, cards (codes only) and outcome stay.
 */
export function erase(h: ServedHand, held?: Map<string, unknown>): void {
  if (held) for (const key of h.answers.keys()) held.delete(key);
  h.answers.clear();
  h.links.clear();
  h.exact.clear();
  h.copies.clear();
  for (const slot of h.rule.slots) {
    slot.value = "";
    slot.variants = [];
  }
  const wrong = h.engine.wrongGuesses();
  const mode = h.engine.mode();
  h.engine = { wrongGuesses: () => wrong, autoAwardOff: () => true, mode: () => mode, mod: async () => ({ drop: "junk" }) };
  h.erased = true;
}

/**
 * Where a thank must be read before its words are revealed, or undefined while the chain is not
 * yet N blocks long.
 *
 * "safe": the chain's safe head, whose blocks are in batches on Ethereum. On Base Sepolia it lags
 * the latest by 20 to 30 minutes, which a raiser would wait after saying thanks.
 *
 * N blocks: the latest head's number less N. A thank in the state there is at least N blocks
 * deep, and is still in the chain the RPC follows now; a thank that a reorg dropped is not there
 * and nothing is revealed. The limit, plainly: this trusts Base's sequencer not to reorg its
 * unsafe head. If a batch never reaches Ethereum within the sequencing window, the unsafe head is
 * replaced; a thank that was in it can vanish after its words went out, and the raiser keeps the
 * words unpaid.
 */
export async function revealAt(mod: Mod): Promise<"safe" | bigint | undefined> {
  const after = mod.config.revealAfter;
  if (after === "safe") return "safe";
  const { block } = await mod.chain.now();
  const depth = BigInt(after);
  return block < depth ? undefined : block - depth;
}

/** How many ticks a reveal that no relay acknowledged is tried again before the Hand is erased anyway (about an hour). */
export const MAX_REVEAL_TRIES = 900;

/**
 * Looks at one Hand on chain. Thanked: once the thank is in the chain's safe head (or REVEAL_AFTER
 * blocks under the latest, `revealAt`), the paid answer goes to R, and only after a relay took it
 * are the answers erased (a failed publish is tried again next tick, up to MAX_REVEAL_TRIES).
 * Refunded or expired unpaid: erased, nothing revealed.
 */
export async function settle(mod: Mod, h: ServedHand): Promise<void> {
  if (h.erased) return;
  const facts = await mod.chain.hand(h.handId);
  if (facts.state === "thanked") {
    // A thank seen at the latest block could still be reorged away: reveal only what is safe, or
    // what is REVEAL_AFTER blocks deep and still there.
    const at = await revealAt(mod);
    if (at === undefined) return;
    const deep = await mod.chain.thankAt(h.handId, at);
    if (deep.giveHash === zeroHash) return;
    const { giveHash, dataHash } = deep;
    const answer = h.answers.get(giveHash.toLowerCase());
    let by: "pick" | "award" = "pick";
    if (h.award && dataHash.toLowerCase() === thankTag(THANK_TAG.award, h.award.cardsHash).toLowerCase()) by = "award";
    const txHash = (by === "award" ? h.award?.txHash : h.pick?.txHash) ?? zeroHash;
    let revealed = false;
    if (answer) {
      const { wrap } = sealTo(h.rule.reveal, revealEnvelope(answer.envelope, mod.keys.n, h.engine.receiptOf?.(answer.giveHash)), mod.keys.nSecret);
      const answers = await publish(mod.config.relays, wrap);
      revealed = answers.some((a) => a.ok);
      log(revealed ? "I_REVEAL" : "W_REVEAL", { hand: h.handId, acks: answers.filter((a) => a.ok).length, tries: h.revealTries });
      if (!revealed && ++h.revealTries < MAX_REVEAL_TRIES) return;
    }
    h.outcome = { by, txHash, revealed };
    log("I_THANKED", { hand: h.handId, by: by === "award" ? "AWARD" : "PICK" });
    erase(h, mod.held);
  } else if (facts.state === "refunded") {
    h.outcome = { by: "refund", txHash: zeroHash, revealed: false };
    erase(h, mod.held);
  } else if (facts.state === "expired") {
    // Past expiry nothing can be thanked: unpaid answers are erased whether or not anyone refunds.
    erase(h, mod.held);
  }
}

/** Every few seconds, each served Hand with answers is looked at on chain. */
export function watchPaid(mod: Mod, everyMs = 4_000): { stop(): void } {
  let stopped = false;
  let running = false;
  let ticks = 0;
  const tick = async () => {
    if (stopped || running) return;
    running = true;
    ticks++;
    try {
      for (const h of mod.hands.values()) {
        if (h.erased) continue;
        try {
          // The Hand's name: tried until it stands (the guard awards only through it), then about
          // once a minute, so a name the owner cleared (a squatted label) is spawned again.
          if (nameDue(h, ticks)) await ensureName(mod, h);
          await settle(mod, h);
        } catch (error) {
          log("W_CHAIN", { hand: h.handId, kind: errorCode(error) });
        }
      }
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, everyMs);
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
