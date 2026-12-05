import { describe, expect, test } from "bun:test";
import { decrypt, getConversationKey } from "nostr-tools/nip44";
import type { NostrEvent } from "nostr-tools/pure";

import { checkEnvelope, newChatKey, unwrapEnvelope, wrapEnvelope, type Envelope } from "../src/index.ts";
import { secretBytes } from "../src/envelope.ts";
import { checkEnvelope as checkBefore } from "./fixtures/envelope-before-signed-reply.ts";
import { HAND } from "./helpers.ts";

const mod = newChatKey();
const giver = newChatKey();
const salt = `0x${"5a".repeat(32)}` as const;

const guarded = (extra: Record<string, unknown> = {}): Envelope =>
  ({ v: 1, kind: "give", hand: { ...HAND }, giveLink: "http://127.0.0.1:18300/#abc", text: "He lives by the lake.", fields: { h1: "Zhuldyz", h2: "Barsik" }, salt, replyTo: giver.pub, ...extra }) as Envelope;

function rawContent(wrap: NostrEvent, secret: string): unknown {
  const sk = secretBytes(secret);
  const seal = JSON.parse(decrypt(wrap.content, getConversationKey(sk, wrap.pubkey))) as NostrEvent;
  const rumor = JSON.parse(decrypt(seal.content, getConversationKey(sk, seal.pubkey))) as NostrEvent;
  return JSON.parse(rumor.content);
}

describe("a guarded answer's fields and salt", () => {
  test("ride in a give and come out of the wrap as they went in", () => {
    const { wrap } = wrapEnvelope(mod.pub, guarded(), giver.secret);
    const opened = unwrapEnvelope(wrap, mod.secret);
    expect(opened.envelope.fields).toEqual({ h1: "Zhuldyz", h2: "Barsik" });
    expect(opened.envelope.salt).toBe(salt);
  });

  test("a reader built before them drops both and reads the give as before", () => {
    const { wrap } = wrapEnvelope(mod.pub, guarded(), giver.secret);
    const before = checkBefore(rawContent(wrap, mod.secret));
    expect("fields" in before || "salt" in before).toBe(false);
    expect(before.giveLink).toBe("http://127.0.0.1:18300/#abc");
  });

  test("a give without them reads with neither", () => {
    const { fields: _f, salt: _s, ...plain } = guarded();
    const clean = checkEnvelope(plain);
    expect(clean.fields).toBeUndefined();
    expect(clean.salt).toBeUndefined();
  });

  test("are written in one form: slots in order, the salt in lower case", () => {
    const clean = checkEnvelope(guarded({ fields: { h2: "b", h1: "a" }, salt: salt.toUpperCase().replace("0X", "0x") }));
    expect(Object.keys(clean.fields ?? {})).toEqual(["h1", "h2"]);
    expect(clean.salt).toBe(salt);
  });

  test.each([
    ["not an object", "Zhuldyz"],
    ["a list", ["Zhuldyz"]],
    ["empty", {}],
    ["a slot that is not one", { name: "Zhuldyz" }],
    ["an empty value", { h1: " " }],
    ["a value over 32 characters", { h1: "x".repeat(33) }],
    ["a value of two lines", { h1: "a\nb" }],
    ["a value that is not text", { h1: 7 }],
    ["nine slots", Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`h${i + 1}`, "x"]))],
  ])("are refused when the fields are %s", (_what, fields) => {
    expect(() => checkEnvelope(guarded({ fields }))).toThrow(/field/);
  });

  test("a value of 32 characters in any script passes", () => {
    expect(checkEnvelope(guarded({ fields: { h1: "Ж".repeat(32) } })).fields).toEqual({ h1: "Ж".repeat(32) });
  });

  test.each([["short", "0x1234"], ["not hex", `0x${"zz".repeat(32)}`], ["a number", 7]])("a salt that is %s is refused", (_what, bad) => {
    expect(() => checkEnvelope(guarded({ salt: bad }))).toThrow(/salt/);
  });

  test("only a give carries them", () => {
    expect(() => checkEnvelope({ v: 1, kind: "note", hand: HAND, text: "hi", replyTo: giver.pub, salt })).toThrow(/only a give/);
  });
});

describe("a guarded reveal's helper key", () => {
  // As the mod sends it after payment (apps/mod award.ts revealEnvelope): the helper's give
  // resealed by N to the asker's R, replyTo = N, and the helper's own chat key in `helper`.
  const r = newChatKey();
  const helper = newChatKey();
  const reveal = (extra: Record<string, unknown> = {}) =>
    ({ v: 1, kind: "give", hand: { ...HAND }, giveLink: "http://127.0.0.1:18300/#abc", text: "It is me", fields: { h1: "Barsik" }, salt, replyTo: mod.pub, helper: helper.pub, ...extra }) as Envelope;

  test("comes out of the mod's wrap under R with the words, and the helper still reachable", () => {
    const { wrap } = wrapEnvelope(r.pub, reveal(), mod.secret);
    const opened = unwrapEnvelope(wrap, r.secret);
    expect(opened.envelope.replyTo).toBe(mod.pub);
    expect(opened.envelope.helper).toBe(helper.pub);
    expect(opened.envelope.fields).toEqual({ h1: "Barsik" });
    expect(opened.envelope.salt).toBe(salt);
  });

  test("a reader built before it drops it and reads the reveal as a give", () => {
    const { wrap } = wrapEnvelope(r.pub, reveal(), mod.secret);
    const before = checkBefore(rawContent(wrap, r.secret));
    expect("helper" in before).toBe(false);
    expect(before.text).toBe("It is me");
  });

  test("is written in one form: 0x and lower case", () => {
    expect(checkEnvelope(reveal({ helper: helper.pub.slice(2).toUpperCase() })).helper).toBe(helper.pub);
  });

  test.each([["short", "0x1234"], ["not hex", `0x${"zz".repeat(32)}`], ["a number", 7]])("one that is %s is refused", (_what, bad) => {
    expect(() => checkEnvelope(reveal({ helper: bad }))).toThrow(/helper/);
  });

  test("only a give carries one", () => {
    expect(() => checkEnvelope({ v: 1, kind: "note", hand: HAND, text: "hi", replyTo: giver.pub, helper: helper.pub })).toThrow(/helper/);
  });

  test("carries the model's receipt id when the mod adds one; a malformed one, or one on a note, is dropped", () => {
    const { wrap } = wrapEnvelope(r.pub, reveal({ receipt: "rcpt_1-a" }), mod.secret);
    expect(unwrapEnvelope(wrap, r.secret).envelope.receipt).toBe("rcpt_1-a");
    expect("receipt" in checkEnvelope(reveal())).toBe(false);
    for (const bad of ["a b", "x".repeat(81), 7]) expect("receipt" in checkEnvelope(reveal({ receipt: bad }))).toBe(false);
    expect("receipt" in checkEnvelope({ v: 1, kind: "note", hand: HAND, text: "hi", replyTo: giver.pub, receipt: "rcpt_1" })).toBe(false);
  });
});

describe("a guarded answer's consent", () => {
  const sig = `0x${"ab".repeat(64)}1b` as const;
  test("rides in a give, written in lower case, and an older reader drops it", () => {
    const clean = checkEnvelope(guarded({ consent: { sig: sig.toUpperCase().replace("0X", "0x") } }));
    expect(clean.consent).toEqual({ sig });
    const { wrap } = wrapEnvelope(mod.pub, guarded({ consent: { sig } }), giver.secret);
    expect("consent" in checkBefore(rawContent(wrap, mod.secret))).toBe(false);
  });

  test("a longer signature from an account with code passes", () => {
    expect(checkEnvelope(guarded({ consent: { sig: `0x${"cd".repeat(300)}` } })).consent?.sig).toBe(`0x${"cd".repeat(300)}`);
  });

  test.each([["short", { sig: "0x1234" }], ["not an object", "0xab"], ["no sig", {}]])("one that is %s is refused", (_what, bad) => {
    expect(() => checkEnvelope(guarded({ consent: bad }))).toThrow(/consent/);
  });

  test("only a give carries one", () => {
    expect(() => checkEnvelope({ v: 1, kind: "note", hand: HAND, text: "hi", replyTo: giver.pub, consent: { sig } })).toThrow(/consent/);
  });
});
