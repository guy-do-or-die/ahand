import { describe, expect, test } from "bun:test";

import { answerData, isAnswerOf, type SignedShake } from "@ahand/sdk";
import { unwrapEnvelope } from "@ahand/deliver";
import { encrypt, getConversationKey } from "nostr-tools/nip44";
import { hexToBytes } from "nostr-tools/utils";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import type { Rule } from "../src/api.ts";
import { keysWith } from "../src/keys.ts";
import { configFrom, guardedGive, guardedWords, Mod, type Config } from "../src/main.ts";
import { MODELS } from "../src/model.ts";
import type { ModChain } from "../src/chain.ts";
import type { Tee } from "../src/tee.ts";
import { httpAuth, newNostrKey, openPayload, openWrap, sealPayload, sealTo } from "../src/nostr.ts";
import { CARDS_PLAIN_BYTES, authorizedBy, paddedCards, route } from "../src/http.ts";
import { revealEnvelope } from "../src/award.ts";
import { coreEngine, type EngineHand } from "../src/engine.ts";
import { metModel } from "./fixture.ts";

const ADDR = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const SALT = `0x${"11".repeat(32)}` as Hex;

describe("config", () => {
  const env = { MOD_MODE: "tee", CHAIN_ID: "84532", RPCS: "https://sepolia.base.org,https://base-sepolia-rpc.publicnode.com", CORE: ADDR, GUARD_FACTORY: ADDR, USDC: ADDR, RELAYS: "wss://a.example,wss://b.example" };
  test("reads the compose's literals", () => {
    const c = configFrom(env);
    expect(c.mode).toBe("tee");
    expect(c.relays.length).toBe(2);
    expect(c.ens).toBeUndefined();
    expect(c.chain.rpcs.length).toBe(2);
    expect(configFrom({ ...env, ENS: "on", ENS_CHECK: "warn" }).ens?.check).toBe("warn");
    expect(configFrom({ ...env, ENS: "on" }).ens?.check).toBe("strict");
  });
  test("MODEL_ID names the model of MODEL=aci: a known one, the first when unset, and no start for another", () => {
    expect(configFrom(env).modelSpec).toBe(MODELS.stub);
    expect(configFrom({ ...env, MODEL_ID: "openai/gpt-oss-120b" }).modelSpec).toBe(MODELS.stub);
    expect(configFrom({ ...env, MODEL: "aci" }).modelSpec).toBe(MODELS.gemma4_31b);
    expect(configFrom({ ...env, MODEL: "aci", MODEL_ID: "qwen/qwen4-35b-a3b" }).modelSpec).toBe(MODELS.qwen4_35b);
    expect(() => configFrom({ ...env, MODEL: "aci", MODEL_ID: "meta/llama-9" })).toThrow("MODEL_ID");
  });
  test("refuses a missing mode, address or relay", () => {
    expect(() => configFrom({ ...env, MOD_MODE: "dev" })).toThrow();
    expect(() => configFrom({ ...env, CORE: "0x12" })).toThrow();
    expect(() => configFrom({ ...env, RELAYS: "https://not-a-relay" })).toThrow();
    expect(() => configFrom({ ...env, RPCS: "" })).toThrow();
    expect(() => configFrom({ ...env, CHAIN_ID: undefined as unknown as string })).toThrow();
  });
  test("REVEAL_AFTER: the safe head when unset or safe, else a whole number of blocks from 1, else no start", () => {
    expect(configFrom(env).revealAfter).toBe("safe");
    expect(configFrom({ ...env, REVEAL_AFTER: "safe" }).revealAfter).toBe("safe");
    expect(configFrom({ ...env, REVEAL_AFTER: "30" }).revealAfter).toBe(30);
    for (const bad of ["0", "-1", "1.5", "30 ", "latest", "", "1000000"]) expect(() => configFrom({ ...env, REVEAL_AFTER: bad })).toThrow("REVEAL_AFTER");
  });
});

describe("the guarded give", () => {
  const good = { v: 1, kind: "give", hand: { chainId: 84532, core: ADDR, handId: "07" }, giveLink: "https://x/h/#abc", text: "hi", fields: { h1: "Barsik" }, salt: SALT, replyTo: SALT };
  test("is read field by field", () => {
    const g = guardedGive(good)!;
    expect(g.hand.handId).toBe("7");
    expect(g.fields).toEqual({ h1: "Barsik" });
    expect(guardedGive({ ...good, fields: { x: "1" } })).toBeUndefined();
    expect(guardedGive({ ...good, salt: "0x12" })).toBeUndefined();
    expect(guardedGive({ ...good, kind: "note" })).toBeUndefined();
    expect(guardedGive({ ...good, fields: undefined })?.fields).toEqual({});
  });
  test("words: normalised text, a blank line, the slots by id", () => {
    expect(guardedWords("  Café\r\nnext  ", { h2: " 12 ", h1: "Barsik" })).toBe("Café\nnext\n\n[h1] Barsik\n[h2] 12");
    expect(guardedWords(" just text \r\n", {})).toBe("just text");
    const words = guardedWords("It is me", { h1: "Барсик" });
    expect(isAnswerOf(answerData(words, SALT).dataHash, guardedWords("It is me", { h1: "Барсик" }), SALT)).toBe(true);
  });
});

describe("nostr", () => {
  test("a wrap to N opens with N only; R gets invalid MAC", () => {
    const n = newNostrKey();
    const r = newNostrKey();
    const sender = newNostrKey();
    const { wrap } = sealTo(n.pub, { hello: 1 }, sender.secret);
    expect(openWrap(wrap, n.secret).content).toEqual({ hello: 1 });
    expect(() => openWrap(wrap, r.secret)).toThrow();
  });
  test("payloads over HTTP", () => {
    const a = newNostrKey();
    const b = newNostrKey();
    expect(openPayload(b.secret, a.pub, sealPayload(a.secret, b.pub, { x: "y" }))).toEqual({ x: "y" });
  });
});

describe("the reveal", () => {
  const n = newNostrKey();
  const r = newNostrKey();
  const helper = newNostrKey();
  const given = (fields: Record<string, string>) =>
    guardedGive({ v: 1, kind: "give", hand: { chainId: 84532, core: ADDR, handId: "7" }, giveLink: "https://x/h/#abc", text: "It is me", fields, salt: SALT, replyTo: helper.pub })!;
  test("opens with deliver's own unwrapEnvelope under R, words, salt and link unchanged, the helper still reachable", () => {
    const g = given({ h1: "Barsik", h2: "12" });
    const { wrap } = sealTo(r.pub, revealEnvelope(g, n.pub), n.secret);
    const opened = unwrapEnvelope(wrap, r.secret);
    expect(opened.from).toBe(n.pub);
    expect(opened.envelope.replyTo).toBe(n.pub);
    expect(opened.envelope.giveLink).toBe(g.giveLink);
    expect(opened.envelope.text).toBe(g.text);
    expect(opened.envelope.fields).toEqual({ h1: "Barsik", h2: "12" });
    expect(opened.envelope.salt).toBe(SALT);
    expect(isAnswerOf(answerData(guardedWords(g.text, g.fields), SALT).dataHash, guardedWords(opened.envelope.text!, opened.envelope.fields ?? {}), opened.envelope.salt!)).toBe(true);
    // deliver's reader drops what it does not know yet; the raw reveal carries the helper's key
    expect((openWrap(wrap, r.secret).content as { helper: string }).helper).toBe(helper.pub);
  });
  test("a give with no slot leaves fields out, which deliver would refuse empty", () => {
    const g = given({});
    const { wrap } = sealTo(r.pub, revealEnvelope(g, n.pub), n.secret);
    const opened = unwrapEnvelope(wrap, r.secret);
    expect(opened.envelope.fields).toBeUndefined();
    expect(opened.envelope.text).toBe("It is me");
  });
  test("the helper's envelope sealed as is would be refused (the bug)", () => {
    const { wrap } = sealTo(r.pub, given({ h1: "Barsik" }), n.secret);
    expect(() => unwrapEnvelope(wrap, r.secret)).toThrow(/replyTo/);
  });
});

describe("the core, its hidden facts by code", () => {
  const rule: Rule = {
    v: 2,
    question: "Find Aigerim",
    checks: [{ id: "c1", text: "Says how to reach her" }],
    slots: [
      { id: "h1", label: "The dog's name?", kind: "name", value: "Жұлдыз", variants: ["Juldyz"] },
      { id: "h2", label: "The flat's number?", kind: "number", value: "12", variants: [] },
    ],
    reveal: SALT,
    deadline: 1,
    autoAward: true,
  };
  const base = { text: "It is me, call +7 701 555 12 34", giveHash: SALT, hops: 0, seq: 1, copies: 1 };
  const verdict = async (h: EngineHand, fields: Record<string, string>) => ((await h.mod({ ...base, fields })) as { verdict: string }).verdict;
  test("all right is checked (any script), one wrong fails, none cannot be checked, partial fails", async () => {
    const engine = coreEngine({ transport: metModel(), now: () => 1 });
    const h = engine.newHand({ rule, handId: 1n, rewardUsd: 5 });
    expect(await verdict(h, { h1: "Zhuldyz", h2: "12" })).toBe("checked");
    expect(await verdict(h, { h1: "Juldyz", h2: "12" })).toBe("checked");
    expect(await verdict(h, { h1: "Tuzik", h2: "12" })).toBe("fail");
    expect(await verdict(h, {})).toBe("cant_verify");
    expect(await verdict(h, { h1: "Zhuldyz" })).toBe("fail");
    expect(h.wrongGuesses()).toBe(1);
    expect(h.mode()).toBe("model");
  });
  test("without a model, the facts right are a can't verify, checked by code only", async () => {
    const engine = coreEngine({ transport: null, now: () => 1 });
    const h = engine.newHand({ rule, handId: 1n, rewardUsd: 5 });
    expect(await verdict(h, { h1: "Zhuldyz", h2: "12" })).toBe("cant_verify");
    expect(await verdict(h, { h1: "Tuzik", h2: "12" })).toBe("fail");
    expect(h.mode()).toBe("code-only");
  });
});

describe("hops on a card", () => {
  test("count the people who passed the link on, not the raise's own pass to J_id", () => {
    const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
    const mod = new Mod({} as Config, keys, {} as ModChain, {} as Tee, coreEngine({ transport: null, now: () => 1 }));
    const pass = (payee: Hex) => ({ shake: { payee } }) as SignedShake;
    const someone = privateKeyToAccount(generatePrivateKey()).address;
    expect(mod.passers([])).toBe(0);
    expect(mod.passers([pass(keys.jid.address)])).toBe(0);
    expect(mod.passers([pass(keys.jid.address), pass(someone), pass(someone)])).toBe(2);
    // a route that does not start with the mod's share counts every pass
    expect(mod.passers([pass(someone), pass(keys.jid.address)])).toBe(2);
  });
});

describe("http", () => {
  const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
  const mod = { keys, hands: new Map(), held: new Map(), served: () => undefined, config: { chain: { chainId: 84532 } } } as unknown as Mod;
  const handle = route(mod);
  test("404 unsigned, CORS only for ahand.in and localhost", async () => {
    const r = await handle(new Request("http://x/v1/held/0x" + "00".repeat(32), { headers: { origin: "https://am.ahand.in" } }));
    expect(r.status).toBe(404);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://am.ahand.in");
    const evil = await handle(new Request("http://x/v1/nothing", { headers: { origin: "https://ahand.in.evil.com" } }));
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  });
  test("a bad nonce is a bad request", async () => {
    const r = await handle(new Request("http://x/v1/attest?nonce=0x12"));
    expect(r.status).toBe(400);
  });
});

describe("cards: no oracle in their length or for outsiders (REVIEW-1 #1, #15)", () => {
  const r = newNostrKey();
  const other = newNostrKey();
  const path = "/v1/hands/84532/7/cards";
  const url = `https://mod.example${path}`;
  const req = (auth?: string, method = "GET") => new Request(url, { method, headers: auth ? { authorization: auth } : {} });
  test("only R's NIP-98 token for this path and method opens them", () => {
    expect(authorizedBy(req(httpAuth(r.secret, url)), r.pub, path)).toBe(true);
    expect(authorizedBy(req(), r.pub, path)).toBe(false);
    expect(authorizedBy(req(httpAuth(other.secret, url)), r.pub, path)).toBe(false);
    expect(authorizedBy(req(httpAuth(r.secret, "https://mod.example/v1/hands/84532/8/cards")), r.pub, path)).toBe(false);
    expect(authorizedBy(req(httpAuth(r.secret, url, "POST")), r.pub, path)).toBe(false);
  });
  test("a pass and a fail seal to the same length", async () => {
    const rule: Rule = { v: 2, question: "Find Aigerim", checks: [{ id: "c1", text: "Says how to reach her" }], slots: [{ id: "h1", label: "The flat's number?", kind: "number", value: "47", variants: [] }], reveal: SALT, deadline: 1, autoAward: true };
    const engine = coreEngine({ transport: metModel(), now: () => 1 });
    const h = engine.newHand({ rule, handId: 1n, rewardUsd: 5 });
    const cards: import("../src/api.ts").Card[] = [];
    const lengths: number[] = [];
    for (let i = 40; i <= 50; i++) {
      const c = await h.mod({ text: "call +7 701 555 12 34", fields: { h1: String(i) }, giveHash: `0x${i.toString(16).padStart(64, "0")}`, hops: 0, seq: i, copies: 1 });
      if (!("drop" in c)) cards.push(c);
      const text = paddedCards(engine.cardsPlain(cards, h));
      expect(Buffer.byteLength(text)).toBe(CARDS_PLAIN_BYTES);
      lengths.push(encrypt(text, getConversationKey(hexToBytes(other.secret), r.pub.slice(2))).length);
    }
    expect(new Set(lengths).size).toBe(1);
    expect(JSON.parse(paddedCards(engine.cardsPlain(cards, h))).cards[0].verdict).toBe("checked");
  });
});

describe("pick refuses outsiders the same way (REVIEW-1 #16)", () => {
  test("a non-owner learns nothing about what is published; the owner does", async () => {
    const { pick } = await import("../src/award.ts");
    const { guardDomain, THANK_TYPES } = await import("@ahand/sdk");
    const owner = privateKeyToAccount(generatePrivateKey());
    const stranger = privateKeyToAccount(generatePrivateKey());
    const guard = privateKeyToAccount(generatePrivateKey()).address;
    const published = `0x${"aa".repeat(32)}` as Hex;
    const unknown = `0x${"bb".repeat(32)}` as Hex;
    const give = `0x${"cc".repeat(32)}` as Hex;
    const h = { chainId: 84532, handId: 7n, guard, owner: owner.address, published: new Set([published]), answers: new Map() };
    const mod = { served: () => h, chain: { signerCodeSays: async () => false } } as unknown as Mod;
    const sign = (who: typeof owner, cardsHash: Hex) =>
      who.signTypedData({ domain: guardDomain(84532, guard), types: THANK_TYPES, primaryType: "Thank", message: { handId: 7n, giveHash: give, cardsHash } });
    const ask = async (who: typeof owner, cardsHash: Hex) =>
      (await pick(mod, { chainId: 84532, handId: "7", giveHash: give, cardsHash, sig: await sign(who, cardsHash) })) as { refused?: string };
    expect((await ask(stranger, published)).refused).toBe("bad-sig");
    expect((await ask(stranger, unknown)).refused).toBe("bad-sig");
    expect((await ask(owner, unknown)).refused).toBe("unknown-cards");
    expect((await ask(owner, published)).refused).toBe("unknown-give");
  });
});
