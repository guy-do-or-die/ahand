/**
 * What somebody who has an account's present keys can do about their change (store/turn.ts), and what a
 * device must not lose on the way. Run by copies.test.ts in a process of its own (account-fixture.ts).
 */
import { answered, asked, by, comeIn, config, copies, db, device, given, keys, me, nowOpen, page, person, relaysUp, setRelays, show, sign, signed, stored, until } from "./account-fixture";

import { newBlobSigner, openCopy, readCopies, sealBlob, sealCopy, storeBlobs, type NostrEvent } from "@ahand/deliver";
import { copySecretsOf, keysText, masterOfText, movedKeysOf, movedSignerOf, movedText } from "@ahand/sdk";
import { expect, spyOn, test } from "bun:test";
import { toHex, type Hex } from "viem";
import { setSignEntropy } from "viem/accounts";

const { changeAccountKeys, latestKeys, ringOf, setSync } = copies;
const now = () => Math.floor(Date.now() / 1000);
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

/** A relay kept in this process. `noCopies`: it answers for words and refuses copies. `lag`: it looks a request up so long after it came (ms). */
function relayOf({ noCopies = false, lag = 0 } = {}): string {
  const events = new Map<string, NostrEvent>();
  type Filter = { ids?: string[]; authors?: string[]; "#p"?: string[]; until?: number; limit?: number };
  const server = Bun.serve({
    port: 0,
    fetch: (request, self) => (self.upgrade(request) ? undefined : new Response("", { status: 400 })),
    websocket: {
      message(socket, data) {
        const [kind, a, filter] = JSON.parse(String(data)) as [string, NostrEvent & string, Filter];
        const send = (message: unknown) => void socket.send(JSON.stringify(message));
        if (kind === "EVENT") {
          const refused = noCopies && a.pubkey === a.tags[0]![1];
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
  const later = await copySecretsOf(await masterOfText(await me.signMessage({ message: keysText(keys.KEYS_HOST, signed, 2) }), keys.KEYS_HOST, signed, 2));
  const said = (await me.signMessage({ message: movedText(keys.KEYS_HOST, signed, 2) })).toLowerCase();
  for (const side of ["raised", "given"] as const) {
    const place = await movedKeysOf(first[side]);
    const word = sealBlob({ sign: await movedSignerOf(later[side]), rcpt: place.rcpt, conversation: place.conversation }, `2:${said}`, { lifetime: 86_400 * 365 });
    expect((await storeBlobs(config.relays, [word], { as: place.rcpt, need: 4 })).ok).toBe(true);
  }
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
    await until("both under the later keys", async () => (await under(later.given)).sort().join() === "after,before");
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
