/**
 * The mod's share: the mod serves an answer only on a route whose first pass is to its J_id and
 * keeps at least MOD_SHARE_BPS, so Core pays it at the thank. An answer on the root link, or on a
 * link passed on to someone else first, is dropped as a route that is not this Hand's. Real links
 * and signatures (SDK, offline), a fake chain, code only.
 */
import { describe, expect, test } from "bun:test";

import {
  answerData,
  answerSalt,
  domain,
  encodeGive,
  encodeGuardedLive,
  encodeLive,
  guardedWords,
  keyOfSeed,
  MOD_SHARE_BPS,
  newSeed,
  openLink,
  shake,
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
import { keysWith } from "../src/keys.ts";
import { keepsModShare, Mod, type Config, type ServedHand } from "../src/main.ts";
import { sealTo } from "../src/nostr.ts";
import { publicOf } from "../src/rule.ts";
import type { Tee } from "../src/tee.ts";

const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const CHAIN = 84532;
const BPS = 10_000;

async function stand() {
  const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
  const seed = newSeed();
  const guard = privateKeyToAddress(generatePrivateKey());
  const hand: Hand = { handId: 7n, raiser: guard, token: CORE, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK: 250, minClaimBps: 8000, dataHash: zeroHash };
  const dom = domain(CHAIN, CORE);
  const options = { canonicalCore: CORE, siteChain: CHAIN };
  const getHand = async () => hand;
  /** The root link, as the raiser holds it. */
  const root = await encodeLive({ domain: dom, hand, signedShakes: [], seed }, options);
  /** The link a guarded Hand is published with. */
  const published = await encodeGuardedLive({ domain: dom, hand, seed, jId: keys.jid.address }, options);
  /** `link` passed on once more, to `payee`, which keeps `marginBps`. */
  const passOn = async (link: Uint8Array, payee: Address, marginBps: number) => {
    const opened = await openLink(link, getHand, options);
    return (await shake(opened, { payee, nextClaimBps: opened.end.claimBps - marginBps }, options)).link;
  };
  const chain = { now: async () => ({ block: 100n, timestamp: 1_000 }), signerCodeSays: async () => false };
  const config = { mode: "operator", model: "stub", chain: { chainId: CHAIN, rpcs: [], core: CORE, factory: CORE, usdc: CORE }, relays: [], port: 0, revealAfter: "safe" } as unknown as Config;
  const engine = coreEngine({ transport: null, now: () => 1_000 });
  const mod = new Mod(config, keys, chain as unknown as ModChain, {} as Tee, engine);
  const rule: Rule = { v: 2, question: "Find Aigerim", checks: [{ id: "c1", text: "Says how to reach her" }], slots: [{ id: "h1", label: "The cat's name?", kind: "name", value: "Barsik", variants: [] }], reveal: keys.n, deadline: 2_000, autoAward: true };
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

  /** One helper's answer to the live link `live`, sealed to the mod and taken in. */
  const answer = async (live: Uint8Array, text = "It is me, Aigerim, call +7 701 555 12 34") => {
    const helper = privateKeyToAccount(generatePrivateKey());
    const opened = await openLink(live, getHand, options);
    const fields = { h1: "Barsik" };
    const salt = answerSalt() as Hex;
    const give: Give = { signer: helper.address, payee: helper.address, claimBps: opened.end.claimBps, routeHash: opened.end.routeHash, dataHash: answerData(guardedWords(text, fields), salt).dataHash };
    const signedGive = { give, keySig: await signGiveWithKey(opened.linkKey!, dom, hand, give), giverSig: await signGive(helper, "key", dom, hand, give) };
    const link = toText(await encodeGive({ domain: dom, hand, signedShakes: opened.signedShakes, signedGive }, options));
    const chat = newChatKey();
    const env: GuardedGive = { v: 1, kind: "give", hand: { chainId: CHAIN, core: CORE, handId: "7" }, giveLink: link, text, fields, salt, replyTo: chat.pub };
    const { wrap } = sealTo(keys.n, env, chat.secret.slice(2));
    mod.take({ id: wrap.id, size: 0, wrap });
    await mod.settled();
    return { claimBps: opened.end.claimBps };
  };
  return { mod, h, keys, root, published, passOn, answer };
}

describe("the mod's share", () => {
  test("an answer on the published link is held, and its Give claims what is left after the share", async () => {
    const { h, published, answer } = await stand();
    const { claimBps } = await answer(published);
    expect(claimBps).toBe(BPS - MOD_SHARE_BPS);
    expect(h.answers.size).toBe(1);
    expect(h.counts.dropped.route).toBe(0);
  });

  test("an answer on the root link is dropped as a route, and nothing of it is kept", async () => {
    const { mod, h, root, answer } = await stand();
    const { claimBps } = await answer(root);
    expect(claimBps).toBe(BPS);
    expect(h.counts).toEqual({ received: 1, dropped: { size: 0, route: 1, commit: 0, dup: 0, late: 0, junk: 0 } });
    expect([h.answers.size, h.links.size, mod.held.size]).toEqual([0, 0, 0]);
  });

  test("a link first passed on to someone else is dropped, whatever that pass keeps", async () => {
    const { h, root, passOn, answer } = await stand();
    const stranger = privateKeyToAddress(generatePrivateKey());
    await answer(await passOn(root, stranger, MOD_SHARE_BPS));
    expect(h.counts.dropped.route).toBe(1);
    expect(h.answers.size).toBe(0);
  });

  test("a first pass to J_id that keeps less than the share is dropped", async () => {
    const { h, keys, root, passOn, answer } = await stand();
    await answer(await passOn(root, keys.jid.address, MOD_SHARE_BPS - 1));
    await answer(await passOn(root, keys.jid.address, 0), "It is me again, call +7 701 555 12 35");
    expect(h.counts.dropped.route).toBe(2);
    expect(h.answers.size).toBe(0);
  });

  test("the mod's pass later in the route does not count: it must be the first", async () => {
    const { h, keys, root, passOn, answer } = await stand();
    const stranger = privateKeyToAddress(generatePrivateKey());
    await answer(await passOn(await passOn(root, stranger, 0), keys.jid.address, MOD_SHARE_BPS));
    expect(h.counts.dropped.route).toBe(1);
    expect(h.answers.size).toBe(0);
  });

  test("the published link passed on by people is held", async () => {
    const { h, published, passOn, answer } = await stand();
    const passer = privateKeyToAddress(generatePrivateKey());
    const { claimBps } = await answer(await passOn(published, passer, 1_000));
    expect(claimBps).toBe(BPS - MOD_SHARE_BPS - 1_000);
    expect(h.answers.size).toBe(1);
    expect(h.counts.dropped.route).toBe(0);
  });

  test("keepsModShare reads only the first Shake: its payee and what it keeps", () => {
    const jid = privateKeyToAddress(generatePrivateKey());
    const other = privateKeyToAddress(generatePrivateKey());
    const pass = (payee: Address, claimBps: number, nextClaimBps: number) => ({ shake: { nextKey: other, payee, claimBps, nextClaimBps, dataHash: zeroHash }, keySig: "0x" as Hex });
    expect(keepsModShare([], jid)).toBe(false);
    expect(keepsModShare([pass(jid, BPS, BPS - MOD_SHARE_BPS)], jid)).toBe(true);
    expect(keepsModShare([pass(jid, BPS, BPS - 500)], jid)).toBe(true);
    expect(keepsModShare([pass(jid, BPS, BPS - MOD_SHARE_BPS + 1)], jid)).toBe(false);
    expect(keepsModShare([pass(other, BPS, BPS - MOD_SHARE_BPS)], jid)).toBe(false);
    expect(keepsModShare([pass(other, BPS, BPS), pass(jid, BPS, BPS - MOD_SHARE_BPS)], jid)).toBe(false);
  });
});
