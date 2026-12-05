import { describe, expect, test } from "bun:test";

import { answerData, isAnswerOf } from "@ahand/sdk";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import type { Rule } from "../src/api.ts";
import { keysWith } from "../src/keys.ts";
import { configFrom, guardedGive, guardedWords, type Judge } from "../src/main.ts";
import { newNostrKey, openPayload, openWrap, sealPayload, sealTo } from "../src/nostr.ts";
import { route } from "../src/http.ts";
import { foldValue, ruleHashOf, stubEngine } from "../src/stub.ts";

const ADDR = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const SALT = `0x${"11".repeat(32)}` as Hex;

describe("config", () => {
  const env = { JUDGE_MODE: "tee", CHAIN_ID: "84532", BASE_RPC: "https://sepolia.base.org", CORE: ADDR, GUARD_FACTORY: ADDR, USDC: ADDR, RELAYS: "wss://a.example,wss://b.example" };
  test("reads the compose's literals", () => {
    const c = configFrom(env);
    expect(c.mode).toBe("tee");
    expect(c.relays.length).toBe(2);
    expect(c.ens).toBeUndefined();
    expect(configFrom({ ...env, ENS_RPC: "https://x", ENS_CHECK: "warn" }).ens?.check).toBe("warn");
  });
  test("refuses a missing mode, address or relay", () => {
    expect(() => configFrom({ ...env, JUDGE_MODE: "dev" })).toThrow();
    expect(() => configFrom({ ...env, CORE: "0x12" })).toThrow();
    expect(() => configFrom({ ...env, RELAYS: "https://not-a-relay" })).toThrow();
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

describe("the stand-in core", () => {
  const rule: Rule = {
    v: 1,
    question: "q",
    public: [],
    slots: [
      { id: "h1", template: "pet_name", value: "Жұлдыз", variants: ["Juldyz"] },
      { id: "h2", template: "apartment_number", value: "12", variants: [] },
    ],
    reveal: SALT,
    deadline: 1,
    autoAward: true,
  };
  const base = { rule, text: "call +7 701 555 12 34", giveHash: SALT, hops: 0, seq: 1, copies: 1 };
  test("folds scripts: Жұлдыз = Zhuldyz", () => expect(foldValue("Жұлдыз")).toBe(foldValue("Zhuldyz")));
  test("all right passes, one wrong fails, none cannot be checked, partial fails", async () => {
    const h = stubEngine.newHand(rule);
    expect(((await stubEngine.judge({ ...base, fields: { h1: "zhuldyz", h2: "12" } }, h)) as { verdict: string }).verdict).toBe("pass");
    expect(((await stubEngine.judge({ ...base, fields: { h1: "Juldyz", h2: "12" } }, h)) as { verdict: string }).verdict).toBe("pass");
    expect(((await stubEngine.judge({ ...base, fields: { h1: "Tuzik", h2: "12" } }, h)) as { verdict: string }).verdict).toBe("fail");
    expect(((await stubEngine.judge({ ...base, fields: {} }, h)) as { verdict: string }).verdict).toBe("cant_verify");
    expect(((await stubEngine.judge({ ...base, fields: { h1: "Zhuldyz" } }, h)) as { verdict: string }).verdict).toBe("fail");
    expect(h.wrongGuesses()).toBe(1);
  });
  test("the rule hash covers the salt and the exact text", () => {
    expect(ruleHashOf(SALT, "a")).not.toBe(ruleHashOf(SALT, "a "));
  });
});

describe("http", () => {
  const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
  const judge = { keys, hands: new Map(), held: new Map(), served: () => undefined, config: { chain: { chainId: 84532 } } } as unknown as Judge;
  const handle = route(judge);
  test("404 unsigned, CORS only for ahand.in and localhost", async () => {
    const r = await handle(new Request("http://x/v1/held/0x" + "00".repeat(32), { headers: { origin: "https://sealed-reader.ahand.in" } }));
    expect(r.status).toBe(404);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://sealed-reader.ahand.in");
    const evil = await handle(new Request("http://x/v1/nothing", { headers: { origin: "https://ahand.in.evil.com" } }));
    expect(evil.headers.get("access-control-allow-origin")).toBeNull();
  });
  test("a bad nonce is a bad request", async () => {
    const r = await handle(new Request("http://x/v1/attest?nonce=0x12"));
    expect(r.status).toBe(400);
  });
});
