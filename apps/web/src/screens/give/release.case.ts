import "fake-indexeddb/auto";

import { newChatKey, publicKeyOf, type OutboxEntry } from "@ahand/deliver";
import { replyAddressOf } from "@ahand/sdk";
import { plugin } from "bun";
import { beforeEach, expect, mock, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { generatePrivateKey } from "viem/accounts";
import { zeroHash, type Hex } from "viem";

/**
 * When the details of an answer go by themselves, with the person's other devices in play. The
 * records, the replies and the check of a signed reply are the real ones; the outbox, the relays and
 * the chain are played. Run by release.test.ts in a process of its own: the played modules would
 * stand for other files too.
 */

const SIGNALS = "0x00000000000000000000000000000000000516a1" as const;
const example = JSON.stringify({ ...JSON.parse(readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8")), relays: ["ws://127.0.0.1:9"], signals: { address: SIGNALS, measure: "0x00000000000000000000000000000000000000cc" } });
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { config } = await import("../../config");
const hand = { chainId: config.chain.id, core: config.cores.canonical!.toLowerCase(), handId: "7" };
const GIVER = "0x00000000000000000000000000000000000b0b01" as const;
const GIST = "Ask for Rosa, 555 0100";
const REWARD = 5_000_000n;

/** The played outbox: what it holds, what another device's shelf would bring, what was sent, how often the shelf was asked, and who listens. */
const net = { box: [] as OutboxEntry[], elsewhere: [] as OutboxEntry[], sent: [] as { text?: string; at?: number }[], asked: 0, listening: 0 };
const note = (thread: Hex, text: string, at: number) => ({ key: `n${at}`, to: zeroHash, at, envelope: { v: 1, kind: "note", hand, replyTo: thread, text } }) as unknown as OutboxEntry;
mock.module("./deliver", () => ({
  outboxNow: async () => [...net.box],
  openGivenLines: async () => {
    net.asked++;
    net.box.push(...net.elsewhere.splice(0));
  },
  listenFor: () => (net.listening++, () => void net.listening--),
  sendToInbox: async (_to: Hex, envelope: { text: string }, chatKey: Hex, options: { at?: number }) => {
    net.sent.push({ text: envelope.text, ...options });
    net.box.push(note(publicKeyOf(chatKey).toLowerCase() as Hex, envelope.text, options.at ?? 9));
  },
}));
const sdk = { ...(await import("@ahand/sdk")) };
mock.module("@ahand/sdk", () => ({ ...sdk, chainNow: async () => ({ timestamp: 100 }), readHand: async () => ({ coreHand: { reward: REWARD, dataHash: zeroHash }, stateAt: () => "open" }) }));

const { configureDb } = await import("../../store/db");
const { hear } = await import("./heard");
const { afterReply, release, tendHeld } = await import("./release");
const { keepHeld, letGoHeld, heldOf, signedReplyFor } = await import("./signed-reply");

let run = 0;
beforeEach(() => {
  configureDb({ name: `ahand-release-${process.pid}-${run++}` });
  Object.assign(net, { box: [], elsewhere: [], sent: [], asked: 0, listening: 0 });
});

/** An answer whose details wait, and a signed reply to it when `replied` is called. */
async function answer() {
  const { secret } = newChatKey();
  const id = publicKeyOf(secret).toLowerCase() as Hex;
  const replySecret = generatePrivateKey();
  await keepHeld({ id, hand, giveLink: "https://ahand.test/#g", giver: GIVER, reply: replyAddressOf(replySecret), gist: GIST, at: 1 });
  net.box.push({ key: `g${id}`, to: zeroHash, at: 1, chatKey: secret, envelope: { v: 1, kind: "give", hand, replyTo: id, giveLink: "https://ahand.test/#g" } } as unknown as OutboxEntry);
  const replied = async (at: number) => {
    const measure = config.signals!.measure;
    const signedReply = await signedReplyFor(replySecret, { signals: config.signals!, measure, chainId: hand.chainId, handId: 7n, giver: GIVER, token: measure, reward: REWARD, dataHash: zeroHash, settled: true });
    await hear(id, { id: at.toString(16).padStart(64, "0"), text: "Which one?", at, live: true, signedReply: signedReply! }, true);
  };
  return { id, replied };
}
/** What goes by itself has gone by now, or does not go. */
const settled = () => Bun.sleep(150);

test("they go once, timed after the first signed reply, whichever device sends them", async () => {
  const { id, replied } = await answer();
  await tendHeld();
  await replied(50);
  await settled();
  await replied(60);
  await settled();
  expect(net.sent).toEqual([{ text: GIST, at: 51 }]);
  expect(afterReply([{ at: 60, signedReply: {} }, { at: 50, signedReply: {} }, { at: 10 }] as never)).toBe(51);
  expect((await heldOf(id))?.sent).toBeDefined();
  expect(net.listening).toBe(0);
});

test("the person has sent them from another device by hand: that device's line is read first, and nothing goes from here", async () => {
  const { id, replied } = await answer();
  net.elsewhere = [note(id, GIST, 40)];
  await tendHeld();
  await replied(50);
  await settled();
  expect(net.asked).toBeGreaterThan(0);
  expect(net.sent).toEqual([]);
  expect((await heldOf(id))?.sent).toBeDefined();
});

test("the person's own press asks no other device and goes at once", async () => {
  const { id } = await answer();
  expect(await release(id, true)).toBe(true);
  expect(net.asked).toBe(0);
  expect(net.sent).toEqual([{ text: GIST }]);
});

test("an answer let go of is waited for no longer", async () => {
  const { id, replied } = await answer();
  await tendHeld();
  expect(net.listening).toBe(1);
  letGoHeld(id);
  expect(net.listening).toBe(0);
  await replied(50);
  await settled();
  expect(net.sent).toEqual([]);
});
