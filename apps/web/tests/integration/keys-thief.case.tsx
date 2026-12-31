/**
 * What somebody who has an account's present keys can do about their change (store/turn.ts), and what a
 * device must not lose on the way. Run by copies.test.ts in a process of its own (account-fixture.ts).
 */
import { answered, asked, book, by, comeIn, config, copies, db, device, given, hands, helped, keys, me, nowOpen, page, person, raised, relaysUp, setRelays, show, sign, signed, stored, until } from "./account-fixture";

import { newBlobSigner, openCopy, publicKeyOf, readCopies, readWords, sealBlob, sealCopy, storeBlobs, type NostrEvent } from "@ahand/deliver";
import { copySecretsOf, handCopyKeys, inboxSecretOf, keysText, masterOfText, movedKeysOf, movedSignerOf, movedText, replySecretOf, rootSeedOf } from "@ahand/sdk";
import { expect, spyOn, test } from "bun:test";
import { toHex, type Hex } from "viem";
import { setSignEntropy } from "viem/accounts";

import { secretsOf } from "../../src/screens/my/session";
import { ownPasses } from "../../src/screens/shake/own";
import { tendWord } from "../../src/store/turn";
import { CHAIN, CORE } from "./relay-fixture";

const { askMoved, changeAccountKeys, keysChanging, latestKeys, ringOf, setSync } = copies;
const now = () => Math.floor(Date.now() / 1000);
const masterAt = async (turn: number) => masterOfText(await me.signMessage({ message: keysText(keys.KEYS_HOST, signed, turn) }), keys.KEYS_HOST, signed, turn);
const saidAt = async (turn: number) => (await me.signMessage({ message: movedText(keys.KEYS_HOST, signed, turn) })).toLowerCase() as Hex;
/** The word that the keys went to a later turn, as the device that changed them leaves it; with `as`, as one who has the earlier keys posts it again. */
async function leaveWord(before: Hex, turn: number, { as, lifetime = 86_400 * 365 }: { as?: Hex; lifetime?: number } = {}): Promise<void> {
  const [first, later] = [await copySecretsOf(before), await copySecretsOf(await masterAt(turn))];
  for (const side of ["raised", "given"] as const) {
    const place = await movedKeysOf(first[side]);
    const word = sealBlob({ sign: as ?? (await movedSignerOf(later[side])), rcpt: place.rcpt, conversation: place.conversation }, `${turn}:${await saidAt(turn)}`, { lifetime });
    expect((await storeBlobs(config.relays, [word], { as: place.rcpt })).ok).toBe(true);
  }
}
/** Does something so much later (ms). */
async function later(ms: number, run: () => Promise<void>): Promise<void> {
  const real = Date.now;
  const clock = spyOn(Date, "now").mockImplementation(() => real() + ms);
  await run().finally(() => clock.mockRestore());
}
const theirsOf = async () => copySecretsOf(nowOpen().master!);
const turns = (secret: Hex) => ringOf(secret, Array.from({ length: 25 }, (_, n) => ({ rootKey: toHex(n, { size: 20 }) })));
/** What lies on the helper's shelf of these keys. */
const under = async (secret: Hex): Promise<string[]> =>
  [...(await readCopies(config.relays, [...(await turns(secret)).values()], { toTheEnd: true })).found.values()].flatMap((one) => one.records as { id: string; r: { entry?: { envelope: { text: string } } } }[]).map((one) => one.r.entry?.envelope.text ?? one.id);

/** So many events, newer than any other, at the place where a word that the keys changed is looked for, as anyone who knows its key may put there. */
async function flood(urls: readonly string[], secret: Hex, n: number): Promise<void> {
  const place = await movedKeysOf(secret);
  const events = Array.from({ length: n }, (_, i) => sealBlob({ sign: newBlobSigner(), rcpt: place.rcpt, conversation: place.conversation }, `x${i}`, { now: now() + 3 * 86_400, fromCreated: true, lifetime: 86_400 * 300 }));
  for (const url of urls) {
    const socket = new WebSocket(url);
    await new Promise((resolve) => (socket.onopen = resolve));
    await new Promise<void>((resolve) => {
      let taken = 0;
      socket.onmessage = () => void (++taken === n && resolve());
      for (const event of events) socket.send(JSON.stringify(["EVENT", event]));
    });
    socket.close();
  }
}

/** A relay kept in this process. `noCopies`: it answers for words and refuses copies. `lag`: it looks a request up so long after it came (ms). `busy`: it takes a word only when asked a second time. `not`: the keys it takes nothing for. */
function relayOf({ noCopies = false, lag = 0, busy = false, not = new Set<string>() } = {}): string {
  const events = new Map<string, NostrEvent>();
  const turnedAway = new Set<string>();
  type Filter = { ids?: string[]; authors?: string[]; "#p"?: string[]; until?: number; limit?: number };
  const server = Bun.serve({
    port: 0,
    fetch: (request, self) => (self.upgrade(request) ? undefined : new Response("", { status: 400 })),
    websocket: {
      message(socket, data) {
        const [kind, a, filter] = JSON.parse(String(data)) as [string, NostrEvent & string, Filter];
        const send = (message: unknown) => void socket.send(JSON.stringify(message));
        if (kind === "EVENT") {
          const copy = a.pubkey === a.tags[0]![1];
          if (busy && !copy && !turnedAway.has(a.id)) return turnedAway.add(a.id), send(["OK", a.id, false, "rate-limited: too many requests"]);
          const refused = (noCopies && copy) || not.has(a.tags[0]![1]!);
          if (!refused) events.set(a.id, a);
          return send(["OK", a.id, !refused, ""]);
        }
        if (kind !== "REQ") return;
        if (noCopies && filter.authors) return send(["CLOSED", a, "busy"]);
        setTimeout(() => {
          const fits = [...events.values()].filter((one) => (!filter.ids || filter.ids.includes(one.id)) && (!filter.authors || filter.authors.includes(one.pubkey)) && (!filter["#p"] || filter["#p"].includes(one.tags[0]![1]!)) && (filter.until === undefined || one.created_at <= filter.until));
          for (const one of fits.sort((x, y) => y.created_at - x.created_at).slice(0, filter.limit ?? 500)) send(["EVENT", a, one]);
          send(["EOSE", a]);
        }, lag);
      },
    },
  });
  return `ws://127.0.0.1:${server.port}`;
}

show();

test("a flood where the word is looked for neither hides the change nor stops it", async () => {
  setRelays(relaysUp(6));
  device("jam-b");
  await comeIn(true);
  const first = await theirsOf();
  await flood(config.relays, first.raised, 120);
  await flood(config.relays, first.given, 120);

  // Nothing is raised or given under keys nobody can vouch for, on this device or on one that never saw the account.
  for (const name of ["jam-b", "jam-new"]) {
    device(name);
    await comeIn(true);
    await until("the flood to be seen", () => page.state === "jammed");
    expect(await latestKeys()).toBe("jammed");
    await answered(`written under a flood on ${name}`);
    await Bun.sleep(300);
    expect(await under(first.given)).toEqual([]);
  }

  // The change needs no look: it goes on from there, and takes the answer over.
  asked.length = 0;
  expect(await changeAccountKeys(sign)).toEqual({ ok: true });
  expect(asked).toEqual(["aHandKeys2", "aHandMoved2"]);
  await until("sync to go on", () => page.state === "open");
  expect(await latestKeys()).toBe("latest");
  const second = await theirsOf();
  await until("the answer under the later keys", async () => (await under(second.given)).length === 1);
  expect(await under(first.given)).toEqual([]);

  // Another device under the same flood goes over the same way: the next turn is one for all.
  device("jam-b");
  await comeIn();
  await until("the flood on the other device", () => page.state === "jammed");
  expect(await changeAccountKeys(sign)).toEqual({ ok: true });
  expect(nowOpen().turn).toBe(2);
  await until("both answers", () => given().length === 1 && page.state === "open");
}, 60_000);

test("a device that knows of the change gives nothing more under the earlier keys, and one with sync off is still asked before a raise", async () => {
  setRelays([relayOf(), relayOf(), relayOf({ noCopies: true }), relayOf({ noCopies: true })]);
  device("knows");
  await comeIn(true);
  // Another test left the account at a later turn; this store has never heard of it.
  const first = await theirsOf();
  await answered("before");
  await until("the answer before the change", async () => (await under(first.given)).join() === "before");
  const after = await copySecretsOf(await masterAt(2));
  await leaveWord(nowOpen().master!, 2);
  person.no = true;
  const real = Date.now;
  const clock = spyOn(Date, "now").mockImplementation(() => real() + 45_000);
  try {
    // Known a moment ago to be the latest: something new is about to go, so it is asked again.
    await answered("after");
    await until("the word", () => page.state === "waiting" || page.state === "refused");
    await Bun.sleep(300);
    expect(await under(first.given)).toEqual(["before"]);
    expect(await latestKeys()).toBe("changed");
    await setSync(false);
    asked.length = 0;
    expect(await latestKeys()).toBe("changed");
    expect(asked).toEqual(["aHandKeys2"]);
    person.no = false;
    expect(await latestKeys()).toBe("latest");
    expect(nowOpen().turn).toBe(2);
    await setSync(true);
    await until("both under the later keys", async () => (await under(after.given)).sort().join() === "after,before");
  } finally {
    person.no = false;
    clock.mockRestore();
  }
}, 60_000);

test("a copy planted under another record's name takes nothing's place, and one with a record this build passes over stays", async () => {
  setRelays(relaysUp(2));
  device("lost");
  await comeIn(true);
  const first = await theirsOf();
  const thread = await answered("honest");
  await until("the answer on the relays", () => stored(`given:${by}`, 1));
  const honest = (await db.copiesOf(`given:${by}`))[0]!;
  const [mine, next] = [...(await turns(first.given)).values()];

  device("left");
  await comeIn(true);
  await until("the answer on another device", () => given().join() === "honest");
  const [record] = openCopy(mine!, honest.event) as object[];
  let junk: NostrEvent;
  do junk = sealCopy(mine!, [{ id: `given:${thread}`, k: "given", r: { junk: 1 } }]);
  while (junk.id < honest.id);
  const mixed = sealCopy(next!, [record!, { id: "later:1", k: "later", r: { words: "of a newer build" } }]);
  expect((await storeBlobs(config.relays, [junk], { as: mine!.rcpt })).ok).toBe(true);
  expect((await storeBlobs(config.relays, [mixed], { as: next!.rcpt })).ok).toBe(true);

  device("left");
  await comeIn();
  await until("all three here", async () => (await db.copiesOf(`given:${by}`)).length === 3);
  expect(await changeAccountKeys(sign)).toEqual({ ok: true });
  await until("the answer to go over", () => stored(`given:${by}#2`, 1));
  await until("the earlier one to go", async () => (await db.copiesOf(`given:${by}`)).length === 2);
  expect(given()).toEqual(["honest"]);
  expect(await under(first.given)).toContain("later:1");
  device("fresh");
  await comeIn();
  await until("the change", () => page.state === "waiting");
  expect(await copies.askMoved()).toBe(true);
  await until("the answer on a new device", () => given().join() === "honest");
}, 60_000);

test("what a relay no longer answers with is missed only with the person's word", async () => {
  const all = relaysUp(4);
  setRelays(all);
  device("silent");
  await comeIn(true);
  await until("an early whole read", () => copies.shelfSettled(by) === "read" && copies.shelfSettled(`given:${by}`) === "read");
  setRelays([...all.slice(0, 2), "ws://127.0.0.1:9", "ws://127.0.0.1:9/b"]);
  asked.length = 0;
  expect(await changeAccountKeys(sign)).toEqual({ ok: false, reason: "unread" });
  expect(asked).toEqual([]);
}, 60_000);

test("a device's own copy that comes back shows nothing of whether the account answers the same each time", async () => {
  setRelays([relayOf({ lag: 200 }), relayOf({ lag: 200 })]);
  device("differs");
  await answered("mine");
  setSignEntropy(true);
  try {
    expect((await comeIn()).once).toBe(true);
    await until("the answer on the relays", () => stored(`given:${by}`, 1));
    await Bun.sleep(800);
    expect(nowOpen().once).toBe(true);
    asked.length = 0;
    expect((await comeIn(true)).master).toBeUndefined();
    expect(asked).toEqual(["aHandKeys1"]);
  } finally {
    setSignEntropy("0x");
  }
}, 60_000);

test("a raise asks again whether the keys changed, even minutes after they were known to be the latest", async () => {
  setRelays(relaysUp(6));
  device("minutes");
  await comeIn(true);
  await until("sync", () => page.state === "open");
  expect(await latestKeys()).toBe("latest");
  await leaveWord(nowOpen().master!, 2);
  person.no = true;
  await later(5 * 60_000, async () => expect(await latestKeys()).toBe("changed")).finally(() => (person.no = false));
}, 60_000);

test("a Hand's record that carries less than the honest one neither takes its place nor has it deleted", async () => {
  setRelays(relaysUp(2));
  hands.length = 0;
  device("seedless-from");
  await comeIn(true);
  const first = nowOpen().master!;
  await raised(first, 0, "Honest", 1);
  await until("the Hand on the relays", () => stored(by, 1));
  const honest = (await db.copiesOf(by))[0]!;
  const under = await handCopyKeys((await copySecretsOf(first)).raised, hands[0]!.rootKey);
  const [record] = openCopy(under, honest.event) as { id: string; r: object }[];
  let planted: NostrEvent;
  // Newer than the honest one, so a relay gives it first.
  do planted = sealCopy(under, [{ id: record!.id, k: "raised", r: { ...record!.r, n: 77, inboxSecret: await inboxSecretOf(first, book, 0), replySecret: await replySecretOf(first, book, 0) } }]);
  while (planted.created_at <= honest.event.created_at);
  expect((await storeBlobs(config.relays, [planted], { as: under.rcpt })).ok).toBe(true);
  const seed = await rootSeedOf(first, book, 0);
  const linkOf = async () => (await secretsOf((await db.handsOf(me.address))[0]!, nowOpen())).seed;

  device("seedless-new");
  await comeIn();
  await until("both copies", async () => (await db.copiesOf(by)).length === 2);
  expect(await linkOf()).toBe(seed);
  expect(await changeAccountKeys(sign)).toEqual({ ok: true });
  await until("the Hand to go over", () => stored(`${by}#2`, 1));
  device("seedless-third");
  await comeIn();
  await until("the change", () => page.state === "waiting");
  expect(await askMoved()).toBe(true);
  await until("the Hand on a third device", async () => (await db.handsOf(me.address)).length === 1);
  expect(await linkOf()).toBe(seed);
  hands.length = 0;
}, 60_000);

test("an answer planted under its own name neither hides the one the account signed nor has it deleted", async () => {
  setRelays(relaysUp(2));
  device("words-from");
  await comeIn(true);
  const first = await theirsOf();
  await answered("honest words");
  await until("the answer on the relays", () => stored(`given:${by}`, 1));
  const honest = (await db.copiesOf(`given:${by}`))[0]!;
  const [mine] = [...(await turns(first.given)).values()];
  const [record] = openCopy(mine!, honest.event) as { r: { entry: { envelope: { text: string } }; held: { hook: string } } }[];
  const altered = structuredClone(record!);
  altered.r.entry.envelope.text = altered.r.held.hook = "other words";
  let planted: NostrEvent;
  do planted = sealCopy(mine!, [altered]);
  while (planted.created_at <= honest.event.created_at || planted.id > honest.event.id);
  expect((await storeBlobs(config.relays, [planted], { as: mine!.rcpt })).ok).toBe(true);

  device("words-new");
  await comeIn();
  await until("both copies", async () => (await db.copiesOf(`given:${by}`)).length === 2);
  await until("the signed one", () => given().join() === "honest words");
  expect(await changeAccountKeys(sign)).toEqual({ ok: true });
  await until("the answer to go over", () => stored(`given:${by}#2`, 1));
  expect(await under((await theirsOf()).given)).toEqual(["honest words"]);
}, 60_000);

test("one relay that lies and one that is gone stop neither a raise nor sync for good", async () => {
  const liar = Bun.serve({
    port: 0,
    fetch: (request, self) => (self.upgrade(request) ? undefined : new Response("", { status: 400 })),
    websocket: {
      message(socket, data) {
        const [kind, a, filter] = JSON.parse(String(data));
        if (kind === "EVENT") return void socket.send(JSON.stringify(["OK", a.id, true, ""]));
        if (kind !== "REQ") return;
        if (filter["#p"] && !filter.authors) for (let i = 0; i < 60; i++) socket.send(JSON.stringify(["EVENT", a, { id: `junk${i}`, content: "" }]));
        socket.send(JSON.stringify(["EOSE", a]));
      },
    },
  });
  setRelays([...relaysUp(4), `ws://127.0.0.1:${liar.port}`, "ws://127.0.0.1:9"]);
  device("liar");
  await comeIn(true);
  expect(await latestKeys()).toBe("latest");
  expect(page.state).toBe("open");
  await liar.stop(true);
}, 60_000);

test("a repost of the word under another key keeps no word from being left anew, and where it is alone a device still goes over", async () => {
  setRelays(relaysUp(4));
  const [first, second] = [await masterAt(1), await masterAt(2)];
  const [before, present] = [await copySecretsOf(first), await copySecretsOf(second)];
  const thief = newBlobSigner();
  await leaveWord(first, 2, { lifetime: 86_400 * 10 });
  await leaveWord(first, 2, { as: thief, lifetime: 86_400 * 3650 });
  await tendWord({ turn: 2, said: await saidAt(2) }, present.raised, [before.raised]);
  const ours = publicKeyOf(await movedSignerOf(present.raised)).slice(-64);
  expect((await readWords(config.relays, await movedKeysOf(before.raised))).found.filter(({ event }) => event.pubkey === ours)).toHaveLength(2);

  setRelays(relaysUp(4));
  await leaveWord(first, 2, { as: thief, lifetime: 86_400 * 3650 });
  device("repost");
  await comeIn(true);
  await until("the word", () => page.state === "waiting");
  asked.length = 0;
  expect(await askMoved()).toBe(true);
  expect(asked).toEqual(["aHandKeys2", "aHandKeys2"]);
  expect(nowOpen().turn).toBe(2);
}, 60_000);

test("a change this device was told of is known on its next visit too, with sync off or no relay in reach", async () => {
  setRelays(relaysUp(4));
  device("told");
  await comeIn(true);
  await leaveWord(nowOpen().master!, 2);
  device("told");
  await comeIn();
  await until("the word", () => page.state === "waiting");
  setRelays(["ws://127.0.0.1:9", "ws://127.0.0.1:9/b", "ws://127.0.0.1:9/c"]);
  for (const on of [true, false]) {
    device("told");
    await setSync(on);
    await comeIn();
    person.no = true;
    expect(await latestKeys()).toBe("changed");
    person.no = false;
  }
  expect(await latestKeys()).toBe("latest");
  expect(nowOpen().turn).toBe(2);
}, 60_000);

test("relays that turn a word away for asking too often are asked again, and the change is told", async () => {
  setRelays([relayOf(), relayOf(), ...Array.from({ length: 4 }, () => relayOf({ busy: true }))]);
  device("busy-a");
  await comeIn(true);
  const first = await theirsOf();
  expect(await changeAccountKeys(sign)).toEqual({ ok: true });
  for (const side of ["raised", "given"] as const) {
    const { found } = await readWords(config.relays, await movedKeysOf(first[side]));
    expect(found.length).toBe(1);
    expect(found[0]!.relays.length).toBeGreaterThanOrEqual(4);
  }
}, 60_000);

test("a pass planted under its own name with other links neither hides those the honest one names nor has it deleted", async () => {
  const hand = db.handKey(CHAIN, CORE, 7n);
  const [first, second, here, theirs] = ["1", "2", "3", "4"].map((digit) => `0x${digit.repeat(40)}`) as [string, string, string, string];
  const pass = (...made: string[]) => ({ id: `${hand}:1`, hand, chainId: CHAIN, core: CORE, handId: "7", position: 1, by: me.address.toLowerCase(), made: made.map((key) => ({ key })) });
  const links = async () => new Set((await ownPasses({ chainId: CHAIN, core: CORE, handId: 7n })).map((one) => one.key));
  for (const planted of [[second], [theirs, second]]) {
    setRelays(relaysUp(2));
    const name = `links-${planted.length}`;
    device(name);
    await comeIn(true);
    const before = await theirsOf();
    const [mine] = [...(await turns(before.given)).values()];
    const id = `shaken:${hand}:1:${second}`;
    const honest = sealCopy(mine!, [{ id, k: "shaken", r: pass(first, second) }]);
    let other: NostrEvent;
    // Read first from the device's store, which gives them by their ids.
    do other = sealCopy(mine!, [{ id, k: "shaken", r: pass(...planted) }]);
    while (other.id > honest.id);
    expect((await storeBlobs(config.relays, [honest, other], { as: mine!.rcpt })).ok).toBe(true);
    // This device passed the Hand on at the same place too.
    await db.put("shaken", pass(here));
    device(name);
    await comeIn(true);
    await until("both copies", async () => (await db.copiesOf(`given:${by}`)).some((copy) => copy.id === honest.id) && (await db.copiesOf(`given:${by}`)).some((copy) => copy.id === other.id));
    expect(await changeAccountKeys(sign)).toEqual({ ok: true });
    await until("the passes to go over", () => stored(`given:${by}#2`, 2));
    await until("this device's earlier one to go", async () => (await db.copiesOf(`given:${by}`)).every((copy) => copy.id === honest.id || copy.id === other.id));
    await Bun.sleep(200);
    if (planted.length === 1) expect(await links()).toEqual(new Set([first, second, here]));
    // What stands in the new one's place does not name the first link: the honest one stays.
    else expect((await db.copiesOf(`given:${by}`)).map((copy) => copy.id)).toContain(honest.id);
  }
}, 60_000);

test("an answer planted with the account's own words, but as one whose details went, does not take the honest one's place", async () => {
  setRelays(relaysUp(2));
  device("details-from");
  await comeIn(true);
  const first = await theirsOf();
  const thread = await answered("signed words");
  await until("the answer on the relays", () => stored(`given:${by}`, 1));
  const honest = (await db.copiesOf(`given:${by}`))[0]!;
  const [mine] = [...(await turns(first.given)).values()];
  const [record] = openCopy(mine!, honest.event) as { r: { held: { sent?: number; reply?: Hex } } }[];
  const altered = structuredClone(record!);
  altered.r.held.sent = 1_800_000_100;
  delete altered.r.held.reply;
  let planted: NostrEvent;
  do planted = sealCopy(mine!, [altered]);
  while (planted.created_at <= honest.event.created_at || planted.id > honest.event.id);
  expect((await storeBlobs(config.relays, [planted], { as: mine!.rcpt })).ok).toBe(true);

  device("details-new");
  await comeIn(true);
  await until("both copies", async () => (await db.copiesOf(`given:${by}`)).length === 2);
  await until("the honest one", () => helped.arrivedHeld(thread)?.reply !== undefined);
  expect(helped.arrivedHeld(thread)?.sent).toBeUndefined();
  expect(await changeAccountKeys(sign)).toEqual({ ok: true });
  await until("the answer to go over", () => stored(`given:${by}#2`, 1));
  await until("the earlier ones to go", async () => (await db.copiesOf(`given:${by}`)).length === 0);
  const held = helped.arrivedHeld(thread);
  expect([held?.sent, held?.reply]).toEqual([undefined, record!.r.held.reply]);
}, 60_000);

test("the earlier keys' copies go with the change also where more links were made at one place than a pass keeps", async () => {
  setRelays(relaysUp(2));
  device("many-links");
  await comeIn(true);
  const hand = db.handKey(CHAIN, CORE, 7n);
  const made = Array.from({ length: db.MADE_KEPT * 2 + 5 }, (_, n) => ({ key: toHex(n + 1, { size: 20 }) }));
  for (let n = 1; n <= made.length; n++) {
    await db.put("shaken", { id: `${hand}:1`, hand, chainId: CHAIN, core: CORE, handId: "7", position: 1, by: me.address.toLowerCase(), made: made.slice(0, n).slice(-db.MADE_KEPT) });
    await until(`link ${n} on the relays`, () => stored(`given:${by}`, n));
  }
  expect(await changeAccountKeys(sign)).toEqual({ ok: true });
  await until("the passes to go over", () => stored(`given:${by}#2`, made.length));
  await until("the earlier ones to go", async () => (await db.copiesOf(`given:${by}`)).length === 0);
}, 60_000);

/** Another device changes the keys, having read `planted` alone; the one that holds `honest` read that under the new keys, was shut, and is opened again. */
async function heldAlone(name: string, honest: { id: string }, planted: { id: string }): Promise<void> {
  const put = async (record: { id: string }) => {
    setRelays(relaysUp(2));
    expect((await storeBlobs(config.relays, [sealCopy(mine!, [record])], { as: mine!.rcpt })).ok).toBe(true);
  };
  setRelays(relaysUp(2));
  device(`${name}-holds`);
  await comeIn(true);
  const [mine] = [...(await turns((await theirsOf()).given)).values()];
  await put(honest);
  device(`${name}-holds`);
  await comeIn(true);
  await until("the honest one", async () => (await db.copiesOf(`given:${by}`)).length === 1);
  // Whoever has the keys can have the relays delete it, and put their own there.
  await put(planted);
  device(`${name}-new`);
  await comeIn(true);
  await until("the planted one", async () => (await db.copiesOf(`given:${by}`)).length === 1);
  expect(await changeAccountKeys(sign)).toEqual({ ok: true });
  await until("it to go over", () => stored(`given:${by}#2`, 1));
  const under = await db.copiesOf(`given:${by}#2`);
  device(`${name}-holds`);
  for (const copy of under) await db.keepCopy(copy);
  await comeIn(true);
  await until("the change", () => page.state === "waiting");
  expect(await askMoved()).toBe(true);
  helped.giveAnswers();
  await Bun.sleep(500);
  device(`${name}-holds`);
  await comeIn();
  await until("this device to go on", () => page.state === "open" && given().length + helped.arrivedShaken().length === 1);
  await Bun.sleep(200);
}

test("a pass one device alone holds stays there while a planted one with fewer links stands under the new keys", async () => {
  const hand = db.handKey(CHAIN, CORE, 7n);
  const [first, second] = ["1", "2"].map((digit) => `0x${digit.repeat(40)}`) as [string, string];
  const pass = (...made: string[]) => ({ id: `shaken:${hand}:1:${second}`, k: "shaken", r: { id: `${hand}:1`, hand, chainId: CHAIN, core: CORE, handId: "7", position: 1, by: me.address.toLowerCase(), made: made.map((key) => ({ key })) } });
  await heldAlone("pass", pass(first, second), pass(second));
  expect((await ownPasses({ chainId: CHAIN, core: CORE, handId: 7n })).map((one) => one.key).sort()).toEqual([first, second]);
}, 60_000);

test("an answer one device alone holds stays there while a planted one whose details went stands under the new keys", async () => {
  setRelays(relaysUp(2));
  device("answer-from");
  await comeIn(true);
  const thread = await answered("kept words");
  await until("the answer on the relays", () => stored(`given:${by}`, 1));
  const [mine] = [...(await turns((await theirsOf()).given)).values()];
  const [honest] = openCopy(mine!, (await db.copiesOf(`given:${by}`))[0]!.event) as { id: string; r: { held: { sent?: number; reply?: Hex } } }[];
  const planted = structuredClone(honest!);
  planted.r.held.sent = 1_800_000_100;
  delete planted.r.held.reply;
  await heldAlone("answer", honest!, planted);
  expect([helped.arrivedHeld(thread)?.sent, helped.arrivedHeld(thread)?.reply]).toEqual([undefined, honest!.r.held.reply]);
}, 60_000);

test("a change this device hears of from its own word, while the rest is still being told, is said to be made", async () => {
  const not = new Set<string>();
  setRelays(Array.from({ length: 4 }, () => relayOf({ not })));
  device("own-word");
  await comeIn(true);
  await until("sync", () => page.state === "open");
  const first = await theirsOf();
  const [raisedAt, givenAt] = await Promise.all([first.raised, first.given].map(movedKeysOf));
  not.add(publicKeyOf(givenAt!.rcpt).slice(-64));
  const change = changeAccountKeys(sign);
  await until("the word on one side", async () => (await readWords(config.relays, raisedAt!)).found.some((one) => one.relays.length === 4));
  await later(45_000, async () => expect(await latestKeys()).toBe("latest"));
  expect(nowOpen().turn).toBe(2);
  not.clear();
  expect(await change).toEqual({ ok: true });
  expect(nowOpen().turn).toBe(2);
}, 60_000);

test("a change whose window never answered goes with the account: back in, or with another one in, the keys can be changed", async () => {
  setRelays(relaysUp(2));
  device("no-answer");
  await comeIn(true);
  let opened = false;
  const silent = { text: () => new Promise(() => void (opened = true)), typed: () => new Promise(() => undefined) } as never;
  void changeAccountKeys(silent);
  expect(keysChanging()).toBeDefined();
  await until("the window", () => opened);
  device("no-answer");
  expect(keysChanging()).toBeUndefined();
  await comeIn(true);
  expect(await changeAccountKeys(sign)).toEqual({ ok: true });
  expect(keysChanging()).toBeUndefined();
}, 60_000);

// The last one: a device that went over leaves its word again on whatever relays the next test has.
test("a raise goes over to the latest keys, not to those a device had heard of before they changed once more", async () => {
  setRelays(relaysUp(4));
  await leaveWord(await masterAt(1), 2);
  device("twice");
  await comeIn(true);
  await until("the first word", async () => (await db.toldHere(me.address, by))?.turn === 2);
  for (const turn of [1, 2]) await leaveWord(await masterAt(turn), 3);
  asked.length = 0;
  expect(await latestKeys()).toBe("latest");
  expect(nowOpen().turn).toBe(3);
  expect(asked).toEqual(["aHandKeys2", "aHandKeys3"]);
}, 60_000);
