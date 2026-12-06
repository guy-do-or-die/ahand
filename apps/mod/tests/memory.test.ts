/**
 * A flood of answers does not grow the mod's memory without end (attack 12 of the mod review):
 * counted by the items the mod keeps, not by the process's memory. Real links and signatures
 * (SDK, offline), a fake chain, code only.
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
import { newChatKey, wrapEnvelope } from "@ahand/deliver";
import { zeroHash, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from "viem/accounts";

import type { GuardedGive, Rule } from "../src/api.ts";
import { settle } from "../src/award.ts";
import type { ModChain } from "../src/chain.ts";
import { coreEngine } from "../src/engine.ts";
import { publicOf } from "../src/rule.ts";
import { keysWith } from "../src/keys.ts";
import { LIMITS, Mod, type Config, type ServedHand } from "../src/main.ts";
import { sealTo } from "../src/nostr.ts";
import type { Tee } from "../src/tee.ts";

const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const CHAIN = 84532;

async function stand() {
  const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
  const seed = newSeed();
  const guard = privateKeyToAddress(generatePrivateKey());
  const hand: Hand = { handId: 7n, raiser: guard, token: CORE, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK: 250, minClaimBps: 8000, dataHash: zeroHash };
  const dom = domain(CHAIN, CORE);
  const options = { canonicalCore: CORE, siteChain: CHAIN };
  const live = await encodeGuardedLive({ domain: dom, hand, seed, jId: keys.jid.address }, options);
  const chain = {
    state: "open",
    now: async () => ({ block: 100n, timestamp: 1_000 }),
    signerCodeSays: async () => false,
    hand: async () => ({ state: chain.state }),
  };
  const config = { mode: "operator", model: "stub", chain: { chainId: CHAIN, rpcs: [], core: CORE, factory: CORE, usdc: CORE }, relays: [], port: 0, revealAfter: "safe" } as unknown as Config;
  const engine = coreEngine({ transport: null, now: () => 1_000 });
  const mod = new Mod(config, keys, chain as unknown as ModChain, {} as Tee, engine);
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

  /** A give link for `text` and `fields`; `forged`: the giver's signature is by another account, so it fails S4. */
  const give = async (text: string, fields: Record<string, string>, forged = false) => {
    const helper = privateKeyToAccount(generatePrivateKey());
    const opened = await openLink(live, async () => hand, options);
    const salt = answerSalt() as Hex;
    const g: Give = { signer: helper.address, payee: helper.address, claimBps: opened.end.claimBps, routeHash: opened.end.routeHash, dataHash: answerData(guardedWords(text, fields), salt).dataHash };
    const giver = forged ? privateKeyToAccount(generatePrivateKey()) : helper;
    const signedGive = { give: g, keySig: await signGiveWithKey(opened.linkKey!, dom, hand, g), giverSig: await signGive(giver, "key", dom, hand, g) };
    return { link: toText(await encodeGive({ domain: dom, hand, signedShakes: opened.signedShakes, signedGive }, options)), salt };
  };
  /** The wrap that carries one answer, its give link in `address` (`{link}` stands for the link). */
  const wrap = (text: string, fields: Record<string, string>, link: string, salt: Hex, address = "{link}") => {
    const chat = newChatKey();
    const env: GuardedGive = { v: 1, kind: "give", hand: { chainId: CHAIN, core: CORE, handId: "7" }, giveLink: address.replace("{link}", link), text, fields, salt, replyTo: chat.pub };
    const { wrap: w } = sealTo(keys.n, env, chat.secret.slice(2));
    return { id: w.id, size: 0, wrap: w };
  };
  const answer = async (text: string, fields: Record<string, string>) => {
    const g = await give(text, fields);
    return wrap(text, fields, g.link, g.salt);
  };
  return { mod, h, chain, give, wrap, answer };
}

/** Every item a Hand keeps that grows with what arrives, and the bytes of the links it keeps. */
const stored = (mod: Mod, h: ServedHand) => ({
  answers: h.answers.size,
  links: h.links.size,
  linkChars: [...h.links].reduce((n, l) => n + l.length, 0),
  exact: h.exact.size,
  held: mod.held.size,
});

describe("a Hand's memory", () => {
  test("the default cap is 2 000 answers and links per Hand", async () => {
    const { mod } = await stand();
    expect(LIMITS.perHand).toBe(2_000);
    expect(mod.perHand).toBe(2_000);
  });

  test("a flood past the cap keeps nothing more: answers, links and receipts stop at the cap", async () => {
    const { mod, h, answer } = await stand();
    mod.perHand = 5;
    for (let i = 0; i < 12; i++) mod.take(await answer(`It is me, number ${i}, call +1 416 555 01${String(i).padStart(2, "0")}`, { h1: `Rex${i}` }));
    await mod.allChecked(h);
    expect(stored(mod, h)).toMatchObject({ answers: 5, links: 5, exact: 5, held: 5 });
    expect(h.counts.received).toBe(12);
    expect(h.counts.dropped.size).toBe(7);
  }, 30_000);

  test("one valid give link sent in many addresses is kept once, as a digest, and counted as copies", async () => {
    const { mod, h, give, wrap } = await stand();
    const text = "It is me, call +1 416 555 0134";
    const g = await give(text, { h1: "Leon" });
    for (let i = 0; i < 40; i++) mod.take(wrap(text, { h1: "Leon" }, g.link, g.salt, `https://ahand.in/h/${"x".repeat(i)}#{link}`));
    await mod.allChecked(h);
    const s = stored(mod, h);
    expect(s).toMatchObject({ answers: 1, links: 1, exact: 1, held: 1 });
    expect(s.linkChars).toBeLessThan(64);
    expect(h.counts.dropped.dup).toBe(39);
  }, 30_000);

  test("links whose signatures fail are not kept at all", async () => {
    const { mod, h, give, wrap } = await stand();
    for (let i = 0; i < 20; i++) {
      const text = `forged ${i}, call +1 416 555 0134`;
      const g = await give(text, { h1: "Leon" }, true);
      mod.take(wrap(text, { h1: "Leon" }, g.link, g.salt));
    }
    await mod.allChecked(h);
    expect(stored(mod, h)).toMatchObject({ answers: 0, links: 0, exact: 0, held: 0 });
    expect(h.counts.dropped.route).toBe(20);
  }, 30_000);

  test("an answer at the Give screen's 1 000 characters in Cyrillic with a 1 000-character give link is heard, not dropped for its size", async () => {
    const { mod, h, give, wrap } = await stand();
    const cyrillic = (s: string) => Array.from(s.repeat(40)).slice(0, 1000).join("");
    const url = ("https://maps.example.org/place/" + "rua-augusta-12-sao-paulo/".repeat(60)).slice(0, 1000);
    const sizes: number[] = [];
    for (const text of [cyrillic("Это я, Мартина. Мы жили на Руа Аугуста 12 до 2015 года. "), cyrillic("Я её сестра, она теперь живёт у моря, пишите мне. "), url]) {
      expect(Array.from(text).length).toBe(1000);
      const g = await give(text, { h1: "Леон" });
      // the link as a site address, padded to 1 000 characters as a route of many passes makes it
      const address = `https://ahand.in/h/${"x".repeat(1000 - 20 - g.link.length)}#{link}`;
      const w = wrap(text, { h1: "Леон" }, g.link, g.salt, address);
      expect((w.wrap as unknown as { kind: number }).kind).toBe(1059);
      sizes.push(new TextEncoder().encode(JSON.stringify(w.wrap)).length);
      mod.take(w);
    }
    // the old 8 KiB dropped the Cyrillic ones unheard
    expect(sizes[0]).toBeGreaterThan(8 * 1024);
    expect(sizes[1]).toBeGreaterThan(8 * 1024);
    await mod.allChecked(h);
    expect(mod.loose.size).toBe(0);
    expect(h.counts.dropped.size).toBe(0);
    expect(stored(mod, h)).toMatchObject({ answers: 3 });
  }, 30_000);

  test("the heaviest honest answer fits the wrap limit with room: 1 000 four-byte characters, the longest give link and both facts", () => {
    // the Give screen's MAX_WORDS (apps/web/src/screens/give/flow.ts) at four bytes a character fits the text limit
    expect(1000 * 4).toBeLessThanOrEqual(LIMITS.textBytes);
    const chat = newChatKey();
    const env: GuardedGive = {
      v: 1, kind: "give", hand: { chainId: CHAIN, core: CORE, handId: "7" },
      giveLink: "h".repeat(LIMITS.giveLinkChars), text: "𝔸".repeat(1000), fields: { h1: "Ж".repeat(LIMITS.fieldChars), h2: "Ж".repeat(LIMITS.fieldChars) },
      salt: `0x${"11".repeat(32)}`, replyTo: chat.pub, consent: { sig: `0x${"22".repeat(65)}` },
    };
    expect(new TextEncoder().encode(env.text).length).toBeLessThanOrEqual(LIMITS.textBytes);
    const { wrap: w } = wrapEnvelope(newChatKey().pub, env as Parameters<typeof wrapEnvelope>[1], chat.secret);
    const bytes = new TextEncoder().encode(JSON.stringify(w)).length;
    expect(bytes).toBeLessThanOrEqual(LIMITS.wrapBytes - 2 * 1024);
  });

  test("a Hand refunded or expired drops its answers and the Held receipts the mod served for them", async () => {
    for (const state of ["refunded", "expired"]) {
      const { mod, h, chain, answer } = await stand();
      for (let i = 0; i < 3; i++) mod.take(await answer(`It is me ${i}, call +1 416 555 0134`, { h1: i === 0 ? "Leon" : `Rex${i}` }));
      await mod.allChecked(h);
      expect(stored(mod, h)).toMatchObject({ answers: 3, held: 3 });
      chain.state = state;
      await settle(mod, h);
      expect(h.erased).toBe(true);
      expect(stored(mod, h)).toMatchObject({ answers: 0, links: 0, exact: 0, held: 0 });
    }
  }, 30_000);
});
