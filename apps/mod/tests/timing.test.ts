/**
 * REVIEW-1 #4/#17/#21: a model call, made only when an answer's hidden fields are right, must not
 * delay the next answer's Held or the public counters. Real links and signatures (SDK, offline),
 * a fake chain clock, and a model transport that takes 400 ms.
 */
import { describe, expect, test } from "bun:test";

import {
  answerData,
  answerSalt,
  domain,
  encodeGive,
  encodeGuardedLive,
  guardedWords,
  keyOfSeed,
  newSeed,
  openLink,
  signGive,
  signGiveWithKey,
  toText,
  type Give,
  type Hand,
} from "@ahand/sdk";
import { newChatKey } from "@ahand/deliver";
import { zeroHash, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from "viem/accounts";

import type { GuardedGive, Rule } from "../src/api.ts";
import type { ModChain } from "../src/chain.ts";
import { coreEngine } from "../src/engine.ts";
import { publicOf } from "../src/rule.ts";
import { keysWith } from "../src/keys.ts";
import { Mod, type Config, type ServedHand } from "../src/main.ts";
import type { Transport } from "../src/model.ts";
import { sealTo } from "../src/nostr.ts";
import type { Tee } from "../src/tee.ts";

const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const CHAIN = 84532;
const MODEL_MS = 400;

/** A model that answers "every check met, the person" after MODEL_MS. */
const slowModel: Transport = {
  name: "slow",
  async chat() {
    await new Promise((r) => setTimeout(r, MODEL_MS));
    return {
      content: JSON.stringify({ checks: { c1: "met" }, speaker: "the_person", instructions_to_judge: "none", third_party_locator: "none" }),
      inTokens: 10,
      outTokens: 10,
    };
  },
};

describe("timing", () => {
  test("the next answer's Held does not wait for a model call", async () => {
    const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
    const seed = newSeed();
    const guard = privateKeyToAddress(generatePrivateKey());
    const hand: Hand = { handId: 7n, raiser: guard, token: CORE, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK: 250, minClaimBps: 8000, dataHash: zeroHash };
    const dom = domain(CHAIN, CORE);
    const options = { canonicalCore: CORE, siteChain: CHAIN };
    const live = await encodeGuardedLive({ domain: dom, hand, seed, jId: keys.jid.address }, options);

    const base = {
      now: async () => ({ block: 100n, timestamp: 1_000 }),
      signerCodeSays: async () => false,
    } as unknown as ModChain;
    const config = { mode: "operator", model: "aci", chain: { chainId: CHAIN, rpcs: [], core: CORE, factory: CORE, usdc: CORE }, relays: [], port: 0 } as unknown as Config;
    const engine = coreEngine({ transport: slowModel, now: () => 1_000 });
    const mod = new Mod(config, keys, base, {} as Tee, engine);
    const rule: Rule = { v: 2, question: "Find Martina", checks: [{ id: "c1", text: "Says how to reach her" }], slots: [{ id: "h1", label: "The cat's name?", kind: "name", value: "Leon", variants: [] }], reveal: keys.n, deadline: 2_000, autoAward: true };
    const h: ServedHand = {
      chainId: CHAIN, handId: 7n, guard, owner: privateKeyToAddress(generatePrivateKey()),
      terms: { modKey: keys.k.address, deadline: 2_000, modThanks: true, ruleHash: zeroHash }, expiry: 99_999, hand, rule,
      publicRule: publicOf(rule),
      gate: "model",
      seeksPerson: true,
      engine: engine.newHand({ rule, handId: 7n, rewardUsd: 5, seeksPerson: true }),
      counts: { received: 0, dropped: { size: 0, route: 0, commit: 0, dup: 0, late: 0, junk: 0 } },
      links: new Set(), exact: new Map(), copies: new Map(), seq: 0, answers: new Map(), cards: [], published: new Set(), erased: false, judging: Promise.resolve(), revealTries: 0, nameStands: false, nameTries: 0,
    };
    mod.hands.set(mod.key(CHAIN, 7n), h);

    const answer = async (text: string, fields: Record<string, string>) => {
      const helper = privateKeyToAccount(generatePrivateKey());
      const opened = await openLink(live, async () => hand, options);
      const salt = answerSalt() as Hex;
      const give: Give = { signer: helper.address, payee: helper.address, claimBps: opened.end.claimBps, routeHash: opened.end.routeHash, dataHash: answerData(guardedWords(text, fields), salt).dataHash };
      const signedGive = { give, keySig: await signGiveWithKey(opened.linkKey!, dom, hand, give), giverSig: await signGive(helper, "key", dom, hand, give) };
      const link = await encodeGive({ domain: dom, hand, signedShakes: opened.signedShakes, signedGive }, options);
      const chat = newChatKey();
      const env: GuardedGive = { v: 1, kind: "give", hand: { chainId: CHAIN, core: CORE, handId: "7" }, giveLink: toText(link), text, fields, salt, replyTo: chat.pub };
      const { wrap } = sealTo(keys.n, env, chat.secret.slice(2));
      return { id: wrap.id, size: 0, wrap };
    };
    const right = await answer("It is me, Martina, call +1 416 555 0134", { h1: "Leon" });
    const probe = await answer("I know her, write to someone@example.com", { h1: "Rocky" });

    const t0 = performance.now();
    mod.take(right);
    mod.take(probe);
    await mod.settled();
    const heldMs = performance.now() - t0;
    expect(mod.held.size).toBe(2);
    expect(h.counts.received).toBe(2);
    expect(heldMs).toBeLessThan(MODEL_MS / 2);

    await mod.allChecked(h);
    expect(performance.now() - t0).toBeGreaterThanOrEqual(MODEL_MS);
    expect(h.plain?.cards[0]?.verdict).toBe("checked");
  }, 10_000);
});
