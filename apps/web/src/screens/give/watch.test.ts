import { CHAIN, CORE, newInbox, relay, until } from "../../../tests/integration/relay-fixture";

import { nostrTransport, publicKeyOf, type OutboxEntry, type ThanksWatch } from "@ahand/deliver";
import { afterEach, expect, spyOn, test } from "bun:test";
import type { Hex } from "viem";

const db = await import("../../store/db");
const { listenFor } = await import("./deliver");
const { ANSWER_SECONDS, ANSWERS_MOST, watchAnswers } = await import("./watch");

const NOW = 1_900_000_000;
const THANKS: ThanksWatch = { chainId: 31337, core: CORE, handId: "1", signer: "0x1111111111111111111111111111111111111111", dataHash: `0x${"ab".repeat(32)}` };

const answer = (n: number, over: Partial<OutboxEntry> = {}): OutboxEntry => ({
  key: `e${n}`,
  to: `0x${"aa".repeat(32)}`,
  chatKey: `0x${n.toString(16).padStart(64, "0")}` as Hex,
  envelope: { v: 1, kind: "give", hand: { chainId: 31337, core: CORE, handId: String(n) }, giveLink: "x", replyTo: `0x${"bb".repeat(32)}` },
  at: NOW - n,
  relays: {},
  acks: 1,
  of: 5,
  tries: 1,
  ...over,
});

afterEach(() => db.closeDb());

test("the giver's latest answers are watched again, with the Give each waits to be paid for, none where its link holds none, and nothing said of it where the network does not say", async () => {
  const watched: [string, Hex, ThanksWatch | null | undefined][] = [];
  const ports = {
    watch: async (role: string, secret: Hex, options: { thanks?: ThanksWatch | null } = {}) => void watched.push([role, secret, options.thanks]),
    thanksFor: async (entry: OutboxEntry) => {
      if (entry.key === "e3") throw new Error("the network did not say");
      return entry.key === "e1" ? THANKS : null;
    },
  };
  const old = answer(9, { at: NOW - ANSWER_SECONDS });
  const keyless = { ...answer(8) };
  delete keyless.chatKey;
  await watchAnswers([answer(3), old, answer(1), keyless, answer(2)], NOW, ports);
  expect(watched).toEqual([
    ["giver", answer(1).chatKey!, THANKS],
    ["giver", answer(2).chatKey!, null],
    ["giver", answer(3).chatKey!, undefined],
  ]);

  watched.length = 0;
  await watchAnswers(Array.from({ length: ANSWERS_MOST + 5 }, (_, n) => answer(n + 1)), NOW, ports);
  expect(watched.length).toBe(ANSWERS_MOST);
});

test("the raiser's own word, read for the first time, lets the giver's bell ring again; a stranger's to the same key does not, nor the same word heard again", async () => {
  db.configureDb({ name: `give-read-${process.pid}` });
  const watched = spyOn(await import("../../notify"), "watchKey").mockResolvedValue(undefined);
  const hand = { chainId: CHAIN, core: CORE, handId: "7" } as const;
  const [chat, inbox, stranger] = [newInbox(), newInbox(), newInbox()];
  const wire = nostrTransport([relay.url]);
  const write = async (from: typeof inbox, text: string) => {
    const { wrap } = wire.wrap(chat.pub, { v: 1, kind: "note", hand, text }, from.secret);
    await wire.publish(wrap);
    return wrap.id;
  };
  const stop = listenFor(chat.secret, inbox.pub, hand);
  try {
    await write(stranger, "noise");
    const reply = await write(inbox, "Is it free in June?");
    await until(() => watched.mock.calls.length > 0, 5_000, "the read reply");
    listenFor(chat.secret, inbox.pub, hand)();
    await Bun.sleep(200);
    expect(watched.mock.calls).toEqual([["giver", chat.secret, { read: reply }]]);
    expect((await db.heardIn(publicKeyOf(chat.secret).toLowerCase())).map((record) => record.text)).toEqual(["Is it free in June?"]);
    stop();
    const again = listenFor(chat.secret, inbox.pub, hand);
    await Bun.sleep(300);
    again();
    expect(watched.mock.calls.length).toBe(1);
  } finally {
    stop();
    watched.mockRestore();
  }
});
