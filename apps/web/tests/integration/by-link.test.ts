/**
 * Answers carried by a link from device to device (store/by-link.ts): it brings what was here as it
 * was made and nothing later, a record that is not what it says is not taken, and nothing a link
 * brought goes any further.
 */
import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { newChatKey, packCopies, publicKeyOf, readCopies, sealCopy, storeBlobs, type OutboxEntry } from "@ahand/deliver";
import { copySecretOfCode, handCopyKeys, newCopyCode } from "@ahand/sdk";
import { toHex, type Address, type Hex } from "viem";

import { answerWith, CHAIN, client, CORE, relay } from "./relay-fixture";
import { all, configureDb, loadPrefs, outboxStore, put, type HeldRecord } from "../../src/store/db";

const { config } = (await import("../../src/config/index.ts")) as unknown as { config: { relays: string[] } };
const { clientOf } = await import("../../src/chain");
const { dropBrought, shareByCode, stopCode, takeCode } = await import("../../src/store/by-link");
const { answers, isShared } = await import("../../src/store/helped");
const { resolve } = await import("../../src/routes");

const chain = clientOf(CHAIN) as unknown as { readContract: unknown };
const real = chain.readContract;
const relays = config.relays;
beforeEach(() => {
  config.relays = [relay.url];
  chain.readContract = client.readContract;
});
afterEach(() => void (chain.readContract = real));
afterAll(() => void (config.relays = relays));

let devices = 0;
const device = () => configureDb({ name: `by-link-${process.pid}-${++devices}` });
const place = { chainId: CHAIN, core: CORE };
const box = () => outboxStore<OutboxEntry>();
const entries = async () => Promise.all((await box().keys()).map(async (key) => (await box().get(key))!));

/** An answer as /give leaves it on the device: hook sent, gist held back. */
async function answered(hook: string, gist = "", over: { signer?: Address; confirmKey?: Hex } = {}): Promise<{ entry: OutboxEntry; held: HeldRecord }> {
  const { giveLink, signer, salt } = await answerWith(gist ? `${hook}\n\n${gist}` : hook, over.confirmKey);
  const chat = newChatKey();
  const hand = { ...place, handId: "7" };
  const entry = { key: crypto.randomUUID(), to: newChatKey().pub, envelope: { v: 1, kind: "give", hand, giveLink, text: hook, replyTo: chat.pub }, chatKey: chat.secret, at: 1_800_000_000, id: "ab".repeat(32), relays: {}, acks: 1, of: 1, tries: 1, answerSalt: salt, deliveredAt: 1_800_000_001 } as OutboxEntry;
  return { entry, held: { id: chat.pub.toLowerCase(), hand, giveLink, giver: over.signer ?? signer, nobodyIn: true, hook, ...(gist ? { gist } : {}), at: 1_800_000_000 } };
}
async function write(one: { entry: OutboxEntry; held: HeldRecord }): Promise<void> {
  await box().set(one.entry.key, one.entry);
  await put("held", one.held);
}
const keysOf = async (code: Hex) => handCopyKeys(await copySecretOfCode(code), toHex(0, { size: 20 }));
/** A link somebody else made, with whatever they put under it. */
async function planted(records: unknown[]): Promise<Hex> {
  const code = newCopyCode();
  const keys = await keysOf(code);
  expect((await storeBlobs(config.relays, packCopies(records).groups.map((group) => sealCopy(keys, group, undefined, 3600)))).ok).toBe(true);
  return code;
}
const given = (r: unknown) => ({ id: "given:x", k: "given", r });

test("a link carries what is here as it is made, marked where it comes, and what the next person answers on this browser is not under it", async () => {
  device();
  const mine = await answered("I mend cameras", "Bring it on Monday");
  await write(mine);
  const link = await shareByCode();
  const later = await answered("The next person's words");
  await write(later);
  await Bun.sleep(700);
  expect(JSON.stringify(await loadPrefs())).not.toContain(link.code.slice(2));
  expect((await readCopies(config.relays, [await keysOf(link.code)], { toTheEnd: true })).found.size).toBe(1);

  device();
  expect(await takeCode(link.code)).toBe("here");
  expect((await entries()).map((entry) => [entry.envelope.text, entry.chatKey])).toEqual([["I mend cameras", mine.entry.chatKey!]]);
  expect(await all("held")).toMatchObject([{ id: mine.held.id, gist: "Bring it on Monday", byLink: "brought" }]);
  expect(await isShared(mine.held.id)).toBe(true);
  // Its page opens like any other answer's.
  expect(resolve({ path: `/my/given/${(await entries())[0]!.key}`, search: "", state: null }).name).toBe("my");
  // Neither an account that signed it nor a link made here takes it further.
  expect(await answers(place, mine.held.giver)).toEqual([]);
  expect(await answers(place, undefined)).toEqual([]);
  expect(shareByCode()).rejects.toThrow();
  expect(await takeCode(link.code)).toBe("here");
  expect(await entries()).toHaveLength(1);
  expect(await dropBrought(mine.held.id)).toHaveLength(1);
  expect([await entries(), await all("held")]).toEqual([[], []]);
});

test("a removed link opens nothing for whoever opens it afterwards", async () => {
  device();
  await write(await answered("I mend cameras"));
  const link = await shareByCode();
  expect(await stopCode(link)).toBe(true);
  device();
  expect(await takeCode(link.code)).toBe("nothing");
  expect(await entries()).toEqual([]);
});

test("no link is shown that the relays did not keep, and none that cannot be read is called empty", async () => {
  device();
  await write(await answered("I mend cameras"));
  config.relays = ["ws://127.0.0.1:9"];
  expect(shareByCode()).rejects.toThrow();
  expect(await takeCode(newCopyCode())).toBe("failed");
}, 15_000);

test("what a stranger's link brings is taken only when the Give in it says the same", async () => {
  device();
  const good = await answered("Mine");
  const stranger = newChatKey();
  const [words, signer, forged, other] = [await answered("A"), await answered("B"), await answered("C", "", { confirmKey: `0x${"7".repeat(64)}` }), await answered("D")];
  const code = await planted([
    null,
    { id: "given:y", k: "given" },
    given({ entry: { ...words.entry, envelope: { ...words.entry.envelope, text: "Other words" } }, held: { ...words.held, hook: "Other words" } }),
    given({ entry: signer.entry, held: { ...signer.held, giver: "0x2222222222222222222222222222222222222222" } }),
    given(forged),
    given({ entry: { ...other.entry, chatKey: stranger.secret }, held: other.held }),
    given({ entry: { ...other.entry, at: 1e18 }, held: other.held }),
    given({ entry: { ...other.entry, envelope: { ...other.entry.envelope, hand: { ...place, handId: "9" } } }, held: other.held }),
    given({ entry: { ...other.entry, envelope: { ...other.entry.envelope, giveLink: other.entry.envelope.giveLink!.replace("http://127.0.0.1:18300", "https://evil.example") } }, held: other.held }),
    given({ entry: { ...other.entry, envelope: { v: 1, kind: "note", hand: other.held.hand, text: "I will thank you tonight", replyTo: other.entry.envelope.replyTo } }, held: other.held }),
    given({ entry: other.entry }),
    { id: "line:z", k: "line", r: other.entry },
    given(good),
  ]);
  expect(await takeCode(code)).toBe("here");
  expect((await entries()).map((entry) => entry.envelope.text)).toEqual(["Mine"]);
  expect((await all("held")).map((one) => one.id)).toEqual([good.held.id]);
});

test("a link takes the place of nothing that is here: neither an answer nor its words", async () => {
  device();
  const mine = await answered("My own");
  await write(mine);
  const theirs = await answered("Theirs");
  const code = await planted([given({ entry: { ...theirs.entry, key: mine.entry.key }, held: { ...theirs.held, id: mine.held.id, gist: "words I never wrote" } })]);
  await takeCode(code);
  expect(await box().get(mine.entry.key)).toEqual(mine.entry);
  expect((await all("held")).find((one) => one.id === mine.held.id)).toEqual(mine.held);
});

test("an answer written with nobody in and carried nowhere is on no other device", async () => {
  device();
  const mine = await answered("I mend cameras");
  await write(mine);
  expect(await isShared(mine.held.id)).toBe(false);
  expect(publicKeyOf(mine.entry.chatKey!).toLowerCase()).toBe(mine.held.id);
});
