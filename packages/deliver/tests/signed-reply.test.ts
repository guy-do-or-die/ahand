import { describe, expect, test } from "bun:test";
import { decrypt, getConversationKey } from "nostr-tools/nip44";
import type { NostrEvent } from "nostr-tools/pure";

import { checkEnvelope, newChatKey, unwrapEnvelope, wrapEnvelope, type Envelope } from "../src/index.ts";
import { secretBytes } from "../src/envelope.ts";
import { checkEnvelope as checkBefore } from "./fixtures/envelope-before-signed-reply.ts";
import { HAND } from "./helpers.ts";

const inbox = newChatKey();
const giver = newChatKey();
const sig = `0x${"ab".repeat(64)}1b` as const;

const reply = (extra: Partial<Envelope> & Record<string, unknown> = {}): Envelope =>
  ({ v: 1, kind: "note", hand: { ...HAND }, text: "Tell me more, please.", replyTo: inbox.pub, signedReply: { sig, reward: "25000000" }, ...extra }) as Envelope;

/** The rumor's content as a reader decrypts it, before any check of its shape. */
function rawContent(wrap: NostrEvent, secret: string): unknown {
  const sk = secretBytes(secret);
  const seal = JSON.parse(decrypt(wrap.content, getConversationKey(sk, wrap.pubkey))) as NostrEvent;
  const rumor = JSON.parse(decrypt(seal.content, getConversationKey(sk, seal.pubkey))) as NostrEvent;
  return JSON.parse(rumor.content);
}

describe("a signed reply", () => {
  test("rides in a note and comes out of the wrap as it went in", () => {
    const { wrap } = wrapEnvelope(giver.pub, reply(), inbox.secret);
    const opened = unwrapEnvelope(wrap, giver.secret);
    expect(opened.envelope.signedReply).toEqual({ sig, reward: "25000000" });
    expect(opened.envelope.text).toBe("Tell me more, please.");
  });

  test("a reader built before it drops it silently and reads the note as before", () => {
    const { wrap } = wrapEnvelope(giver.pub, reply(), inbox.secret);
    const raw = rawContent(wrap, giver.secret);
    expect((raw as Envelope).signedReply).toBeDefined();
    const before = checkBefore(raw);
    expect("signedReply" in before).toBe(false);
    expect(before).toEqual({ v: 1, kind: "note", hand: { ...HAND }, text: "Tell me more, please.", replyTo: inbox.pub });
  });

  test("a note without one, as an earlier raiser sends it, reads with no signed reply", () => {
    const { signedReply: _none, ...plain } = reply();
    const { wrap } = wrapEnvelope(giver.pub, plain, inbox.secret);
    const opened = unwrapEnvelope(wrap, giver.secret);
    expect(opened.envelope.signedReply).toBeUndefined();
    expect(opened.envelope.text).toBe("Tell me more, please.");
  });

  test("a give written by this reader still opens in a reader built before it", () => {
    const give: Envelope = { v: 1, kind: "give", hand: { ...HAND }, giveLink: "http://127.0.0.1:18300/#abc", text: "I know where.", replyTo: giver.pub };
    const { wrap } = wrapEnvelope(inbox.pub, give, giver.secret);
    expect(checkBefore(rawContent(wrap, inbox.secret))).toEqual(give);
  });

  test.each([
    ["a short signature", { sig: "0x1234", reward: "1" }],
    ["a signature that is not hex", { sig: `0x${"zz".repeat(65)}`, reward: "1" }],
    ["a reward that is not digits", { sig, reward: "0x10" }],
    ["a reward as a number", { sig, reward: 1 }],
    ["not an object", "signedReply"],
  ])("one that is malformed (%s) is dropped and the note stays", (_what, signedReply) => {
    const clean = checkEnvelope(reply({ signedReply: signedReply as never }));
    expect(clean.signedReply).toBeUndefined();
    expect(clean.text).toBe("Tell me more, please.");
  });

  test("only a note carries one: on a give it is dropped", () => {
    const clean = checkEnvelope({ v: 1, kind: "give", hand: HAND, giveLink: "http://x/#a", replyTo: giver.pub, signedReply: { sig, reward: "1" } });
    expect(clean.signedReply).toBeUndefined();
  });

  test("is written in one form: the signature in lower case, the reward without leading zeros", () => {
    const clean = checkEnvelope(reply({ signedReply: { sig: sig.toUpperCase().replace("0X", "0x") as `0x${string}`, reward: "0025" } }));
    expect(clean.signedReply).toEqual({ sig, reward: "25" });
  });
});
