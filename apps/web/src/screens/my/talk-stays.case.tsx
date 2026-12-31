import "fake-indexeddb/auto";

import { newChatKey, type HandRef, type OutboxEntry } from "@ahand/deliver";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { i18n } from "@lingui/core";
import { plugin } from "bun";
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";

/**
 * A conversation that is being read stays drawn while the device reads it again. The card and the
 * giver's readings are the real ones over the real store; every state the page goes through after
 * something happened to the account's keys, or came from another device, is written down in turn,
 * so one that stood for a frame only is seen too. Run by talk-stays.test.ts in a process of its own.
 */
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${JSON.stringify({ ...JSON.parse(readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8")), relays: [] })};`, loader: "js" }));
  },
});

const db = await import("../../store/db");
const { tellCopies } = await import("../../store/copies");
const { config } = await import("../../config");
const { AnswerCard } = await import("./Answer");
const { useNotesTo, useRepliesReady, useThreadSent } = await import("../give/deliver");
const { hear, useHeard } = await import("../give/heard");
const { TID } = await import("../../testids");
const { Ambient } = await import("../../ui/ambient");
const { createRoot } = await import("react-dom/client");

const CORE = config.cores.canonical!;
const RAISER = "0x00000000000000000000000000000000000000a1";
const by = db.ownerKey(config.chain.id, CORE, RAISER);
const keyOf = (n: number) => db.importStoreKey(`0x${n.toString(16).padStart(64, "0")}`);
const moment = () => new Promise<void>((resolve) => setImmediate(resolve));

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18306/my/raised/7" });
  const { compileCatalogue } = await import("../../i18n/catalogue");
  i18n.load("en", compileCatalogue({ ...(await import("../../i18n/common/en")).default, ...(await import("../give/en")).default, ...(await import("./en")).default }));
  i18n.activate("en");
});
afterAll(() => GlobalRegistrator.unregister());

let shut: (() => void) | undefined;
afterEach(async () => {
  shut?.();
  shut = undefined;
  db.dropStoreKeysOf(RAISER);
  await Bun.sleep(20);
});

let made = 100;
/** A Hand this device raised, its answer, `parts` messages of the helper's and `replies` of the raiser's, all sealed with the account's store key `key`. */
async function talk(key: CryptoKey, parts = 2, replies = parts) {
  const ref: HandRef = { chainId: config.chain.id, core: CORE, handId: String(++made) };
  const hand = db.handKey(ref.chainId, ref.core, BigInt(ref.handId));
  const helper = newChatKey();
  const inbox = newChatKey();
  const thread = `${hand}|${helper.pub.toLowerCase()}`;
  await db.put("hands", { intent: `i${ref.handId}`, hand, chainId: ref.chainId, core: ref.core, raiser: RAISER, handId: ref.handId, status: "up" } as never);
  db.setStoreKey(by, key);
  const theirs = (n: number) => db.put("heard", { id: `${thread}:${n}`, thread, text: `Theirs ${n}.`, at: n * 10, pos: n * 10_000 });
  const own = (n: number) =>
    db.outboxStore<OutboxEntry>().set(`${ref.handId}-${n}`, {
      key: `${ref.handId}-${n}`,
      to: helper.pub,
      envelope: { v: 1, kind: "note", hand: ref, text: `Mine ${n}.`, replyTo: inbox.pub },
      at: n * 10 + 5,
      ms: n * 10_000 + 5_000,
      wrap: {},
      relays: {},
      acks: 1,
      of: 1,
      tries: 1,
      deliveredAt: 1,
    } as never);
  for (let n = 1; n <= Math.max(parts, replies); n++) await Promise.all([n <= parts && theirs(n), n <= replies && own(n)]);
  // The tab's outbox, once open, hears of what was written past it.
  tellCopies();
  await Bun.sleep(60);
  return { ref, hand, helper, inbox, thread, theirs, own };
}

/**
 * Draws what `look` reads. `first` has every state the page went through until it was open, and
 * `after(act, end)` those from the act on until it came to `end` and stood so, each once. `during` is done while it opens.
 */
async function open(node: ReactNode, look: (page: HTMLElement) => string, end: string, during: () => unknown = () => undefined) {
  const page = document.createElement("div");
  document.body.append(page);
  const root = createRoot(page);
  root.render(node);
  shut = () => (root.unmount(), page.remove());
  const states: string[] = [];
  const note = () => {
    const now = look(page);
    if (states.at(-1) !== now) states.push(now);
  };
  const pass = async (moments: number) => {
    for (let n = 0; n < moments; n++) {
      for (let m = 0; m < 12; m++) (await Promise.resolve(), note());
      await moment();
      note();
    }
  };
  const settle = async (last: string) => {
    await pass(40);
    for (let n = 0; n < 1000 && states.at(-1) !== last; n++) await pass(40);
    await Bun.sleep(20);
    await pass(40);
  };
  void during();
  await settle(end);
  const after = async (act: () => unknown, last: string): Promise<string[]> => {
    states.length = 0;
    note();
    const done = act();
    await settle(last);
    await done;
    return [...states];
  };
  return { first: [...states], after };
}

type Talk = Awaited<ReturnType<typeof talk>>;
const cardOf = (at: Talk) => (
  <Ambient lang="en" lens={false}>
    <AnswerCard read={{ record: { id: "0x01", hand: at.hand, giveLink: "x", firstSeen: 1, words: "I can", replyTo: at.helper.pub, accepted: true } }} handKey={at.hand} ref_={at.ref} reward={5_000_000n} decimals={6} listed open inboxSecret={at.inbox.secret} />
  </Ambient>
);
/** What the card says: the messages in their order, and how many are locked. */
const said = (page: HTMLElement) => {
  const by = (id: string) => page.querySelector(`[data-testid="${id}"]`);
  const lines = (by(TID.my.thread)?.textContent ?? "").match(/I can|(Theirs|Mine) \d+(?=\.)/g) ?? [];
  const locked = by(TID.my.threadLocked)?.getAttribute("data-value");
  return [...lines, ...(locked ? [`${locked} locked`] : [])].join(", ");
};
const whole = (parts: number, replies = parts) => ["I can", ...Array.from({ length: Math.max(parts, replies) }, (_, n) => [...(n < parts ? [`Theirs ${n + 1}`] : []), ...(n < replies ? [`Mine ${n + 1}`] : [])]).flat()].join(", ");
const WHOLE = whole(2);

test("the account's key comes while the device is read for the first time: nothing is drawn of the conversation before the whole of it", async () => {
  const key = await keyOf(1);
  const at = await talk(key, 30);
  db.dropStoreKeysOf(RAISER);
  // The tab's outbox opens once: this is the file's first test, and the key comes in the middle of its first reading.
  const { first } = await open(cardOf(at), said, whole(30), async () => {
    for (let n = 0; n < 25; n++) await moment();
    db.setStoreKey(by, key);
  });
  expect(first.filter((state) => state !== "" && state !== "I can, 60 locked")).toEqual([whole(30)]);
});

test("one more key of the account, or another in the place of its first: the conversation stands as it was", async () => {
  const at = await talk(await keyOf(1));
  const { after } = await open(cardOf(at), said, WHOLE);
  expect(await after(async () => db.addSpareKey(by, await keyOf(2)), WHOLE)).toEqual([WHOLE]);
  expect(await after(async () => db.setStoreKey(by, await keyOf(3), [await keyOf(1)]), WHOLE)).toEqual([WHOLE]);
});

test("records of another device come: what is shown stays, a new line takes its place, and one let go of goes", async () => {
  const at = await talk(await keyOf(1));
  const { after } = await open(cardOf(at), said, WHOLE);
  expect(await after(tellCopies, WHOLE)).toEqual([WHOLE]);
  expect(await after(() => at.own(3).then(tellCopies), `${WHOLE}, Mine 3`)).toEqual([WHOLE, `${WHOLE}, Mine 3`]);
  expect(await after(() => db.outboxStore().delete(`${at.ref.handId}-3`).then(tellCopies), WHOLE)).toEqual([`${WHOLE}, Mine 3`, WHOLE]);
});

test("the account leaves while its words are being read again: they are gone at once, and it comes back to the whole of them", async () => {
  const key = await keyOf(1);
  const at = await talk(key);
  const { after } = await open(cardOf(at), said, WHOLE);
  const spare = await keyOf(2);
  const leave = () => {
    db.addSpareKey(by, spare);
    tellCopies();
    db.dropStoreKeysOf(RAISER);
    tellCopies();
  };
  // "I can" is the card's own, given to it by the page.
  expect(await after(leave, "I can, 4 locked")).toEqual([WHOLE, "", "I can, 4 locked"]);
  expect(await after(() => (db.setStoreKey(by, key), db.addSpareKey(by, spare)), WHOLE)).toEqual(["I can, 4 locked", "", WHOLE]);
});

test("the account leaves at any moment of that reading: not a word is drawn after it", async () => {
  const key = await keyOf(1);
  const at = await talk(key, 1, 23);
  const { after } = await open(cardOf(at), said, whole(1, 23));
  for (let wait = 0; wait < 200; wait += 10) {
    const spare = await keyOf(1000 + wait);
    const leave = async () => {
      db.addSpareKey(by, spare);
      for (let n = 0; n < wait; n++) await moment();
      db.dropStoreKeysOf(RAISER);
    };
    expect(await after(leave, "I can, 24 locked"), `${wait} moments`).toEqual([whole(1, 23), "", "I can, 24 locked"]);
    await after(() => db.setStoreKey(by, key), whole(1, 23));
  }
}, 60_000);

test("a key in the place of the first that does not open what was sealed: what is shown and what is counted as locked are never the same message", async () => {
  const at = await talk(await keyOf(1));
  const { after } = await open(cardOf(at), said, WHOLE);
  // In this tab only: its answer has not come, so the device has not been given it.
  const here = () => hear(at.thread, { id: "3", text: "Theirs 3.", at: 30, live: true }, false);
  expect((await after(here, `${WHOLE}, Theirs 3`)).at(-1)).toBe(`${WHOLE}, Theirs 3`);
  expect((await after(async () => db.setStoreKey(by, await keyOf(4)), "I can, Theirs 3, 4 locked")).at(-1)).toBe("I can, Theirs 3, 4 locked");
  expect((await after(async () => db.addSpareKey(by, await keyOf(1)), `${WHOLE}, Theirs 3`)).at(-1)).toBe(`${WHOLE}, Theirs 3`);
});

test("the number of messages on a row of the list stays while they are read again", async () => {
  const at = await talk(await keyOf(1));
  const Row = () => `${useHeard(at.thread).length} heard, ${useNotesTo(at.helper.pub, at.ref).length} sent`;
  const shown = "2 heard, 2 sent";
  const { after } = await open(<Row />, (page) => page.textContent ?? "", shown);
  expect(await after(async () => db.addSpareKey(by, await keyOf(2)), shown)).toEqual([shown]);
  expect(await after(tellCopies, shown)).toEqual([shown]);
});

test("the helper's side: a conversation that came from their other device stands while the account's keys are read again, and goes with the account", async () => {
  const helper = newChatKey();
  const thread = helper.pub.toLowerCase();
  db.onThreadOwner(thread, by);
  db.setStoreKey(by, await keyOf(1));
  for (const n of [1, 2]) await db.put("heard", { id: `${thread}:${n}`, thread, text: `Theirs ${n}`, at: n * 10, pos: n * 10_000 });
  const Talk = () => {
    const replies = useHeard(thread);
    useThreadSent(helper.secret);
    return useRepliesReady(helper.secret) ? replies.map((line) => line.text).join(", ") : "";
  };
  const shown = "Theirs 1, Theirs 2";
  const { after } = await open(<Talk />, (page) => page.textContent ?? "", shown);
  expect(await after(async () => db.addSpareKey(by, await keyOf(2)), shown)).toEqual([shown]);
  expect(await after(() => db.dropStoreKeysOf(RAISER), "")).toEqual([shown, ""]);
});
