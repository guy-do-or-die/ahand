/**
 * A change of an account's keys (store/turn.ts) cut short: the account left in the middle of it, one
 * side's word alone on the relays, an unlock kept from before it. Run by copies.test.ts in a process
 * of its own (account-fixture.ts).
 */
import { answered, asked, by, comeIn, config, copies, db, device, hands, keys, me, nowOpen, page, person, raised, relaysUp, setRelays, show, sign, signed, stored, until } from "./account-fixture";

import { publicKeyOf, readCopies, readWords, sealBlob, storeBlobs, type NostrEvent } from "@ahand/deliver";
import { copySecretsOf, keysText, masterOfText, movedKeysOf, movedSignerOf, movedText } from "@ahand/sdk";
import { afterEach, expect, test } from "bun:test";
import { toHex, type Hex } from "viem";

import { setWho } from "../../src/wallet/who";
import { CHAIN, CORE } from "./relay-fixture";

const { askMoved, changeAccountKeys, latestKeys, ringOf } = copies;
const masterAt = async (turn: number) => masterOfText(await me.signMessage({ message: keysText(keys.KEYS_HOST, signed, turn) }), keys.KEYS_HOST, signed, turn);
async function leaveWord(before: Hex, turn: number): Promise<void> {
  const [first, later] = [await copySecretsOf(before), await copySecretsOf(await masterAt(turn))];
  for (const side of ["raised", "given"] as const) {
    const place = await movedKeysOf(first[side]);
    const word = sealBlob({ sign: await movedSignerOf(later[side]), rcpt: place.rcpt, conversation: place.conversation }, `${turn}:${(await me.signMessage({ message: movedText(keys.KEYS_HOST, signed, turn) })).toLowerCase()}`, { lifetime: 86_400 * 365 });
    expect((await storeBlobs(config.relays, [word], { as: place.rcpt })).ok).toBe(true);
  }
}
const theirsOf = async () => copySecretsOf(nowOpen().master!);
const turns = (secret: Hex) => ringOf(secret, Array.from({ length: 25 }, (_, n) => ({ rootKey: toHex(n, { size: 20 }) })));
const under = async (secret: Hex): Promise<unknown[]> => [...(await readCopies(config.relays, [...(await turns(secret)).values()], { toTheEnd: true })).found.values()].flatMap((one) => one.records);

/** A relay in this process; `hold` stops its answers to requests by id until let go, `not` refuses what is sent to a key. */
interface Mine {
  url: string;
  events: Map<string, NostrEvent>;
  not: Set<string>;
  hold?: Promise<void>;
}
function relay(): Mine {
  const own: Mine = { url: "", events: new Map(), not: new Set() };
  const server = Bun.serve({
    port: 0,
    fetch: (request, self) => (self.upgrade(request) ? undefined : new Response("", { status: 400 })),
    websocket: {
      async message(socket, data) {
        const [kind, a, filter] = JSON.parse(String(data));
        const send = (message: unknown) => void socket.send(JSON.stringify(message));
        if (kind === "EVENT") {
          const refused = own.not.has(a.tags[0]?.[1]);
          if (!refused) own.events.set(a.id, a);
          return send(["OK", a.id, !refused, refused ? "blocked" : ""]);
        }
        if (kind !== "REQ") return;
        if (filter.ids && own.hold) await own.hold;
        const fits = [...own.events.values()].filter((one) => (!filter.ids || filter.ids.includes(one.id)) && (!filter.authors || filter.authors.includes(one.pubkey)) && (!filter["#p"] || filter["#p"].includes(one.tags[0]![1]!)) && (filter.until === undefined || one.created_at <= filter.until));
        for (const one of fits.sort((x, y) => y.created_at - x.created_at).slice(0, filter.limit ?? 500)) send(["EVENT", a, one]);
        send(["EOSE", a]);
      },
    },
  });
  own.url = `ws://127.0.0.1:${server.port}`;
  return own;
}
/** The key a word that the keys changed is addressed to, for whoever has this secret. */
const pubOf = async (secret: Hex) => publicKeyOf((await movedKeysOf(secret)).rcpt).slice(-64).toLowerCase();

show();
// A device that went over leaves its word again: with no relay to leave it on, none of it reaches the next test's.
afterEach(async () => {
  keys.forgetAccount(me.address);
  setRelays([]);
  await Bun.sleep(1_000);
});

test("the account leaves once the word is out and before this device went over: the next visit goes over, and nothing is lost", async () => {
  const relays = [relay(), relay(), relay()];
  setRelays(relays.map((one) => one.url));
  device("gone");
  await comeIn(true);
  const first = await theirsOf();
  hands.length = 0;
  await raised(nowOpen().master!, 0, "One", 1);
  await answered("before the change");
  await until("on the relays", () => stored(`given:${by}`, 1));
  await until("the Hand too", () => stored(by, 1));
  let go = () => undefined as void;
  for (const one of relays) one.hold = new Promise<void>((resolve) => {
    const had = go;
    go = () => (had(), resolve());
  });
  const change = changeAccountKeys(sign);
  await until("the words out", async () => (await Promise.all([first.raised, first.given].map(pubOf))).every((key) => relays.every((one) => [...one.events.values()].some((event) => event.tags[0]![1] === key))));
  keys.forgetAccount(me.address);
  for (const one of relays) delete one.hold;
  go();
  expect(await change).toEqual({ ok: false, reason: "failed" });
  expect(keys.unlockedFor(CHAIN, CORE, me.address)).toBeUndefined();
  device("gone");
  await comeIn();
  await until("the word", () => page.state === "waiting");
  person.no = true;
  expect(await latestKeys()).toBe("changed");
  await answered("after the change");
  await Bun.sleep(400);
  expect((await under(first.given)).length).toBe(1);
  person.no = false;
  expect(await askMoved()).toBe(true);
  await until("both go over", () => stored(`given:${by}#2`, 2));
  await until("the earlier ones to go", async () => (await db.copiesOf(`given:${by}`)).length + (await db.copiesOf(by)).length === 0);
  expect(await stored(`${by}#2`, 1)).toBe(true);
  hands.length = 0;
}, 60_000);

test("a kept unlock of the turn before, opened by a wallet that came back by itself, gives and raises nothing under the earlier keys", async () => {
  setRelays(relaysUp(4));
  device("kept");
  setWho(me.address);
  await comeIn(true);
  const first = await theirsOf();
  const old = nowOpen().master!;
  setWho(undefined);
  await leaveWord(old, 2);
  asked.length = 0;
  setWho(me.address);
  await until("the kept unlock", () => nowOpen() !== undefined);
  expect(asked).toEqual([]);
  expect(nowOpen().turn).toBe(1);
  await answered("written after");
  person.no = true;
  expect(await latestKeys()).toBe("changed");
  await Bun.sleep(400);
  expect(await under(first.given)).toEqual([]);
  person.no = false;
  expect(await latestKeys()).toBe("latest");
  await until("over", () => stored(`given:${by}#2`, 1));
  // Back once more: the later unlock is the kept one.
  setWho(undefined);
  asked.length = 0;
  setWho(me.address);
  await until("the kept unlock", () => nowOpen() !== undefined);
  expect([asked, nowOpen().turn]).toEqual([[], 2]);
  await keys.forgetKeptUnlocks(me.address);
  setWho(undefined);
}, 60_000);

test("one side's word is kept and the other's is not: this device goes over on its next visit, and leaves the other side's then", async () => {
  const relays = Array.from({ length: 6 }, relay);
  setRelays(relays.map((one) => one.url));
  device("half");
  await comeIn(true);
  const first = await theirsOf();
  const place = await pubOf(first.given);
  for (const one of relays) one.not.add(place);
  const old = nowOpen().master!;
  expect(await changeAccountKeys(sign)).toEqual({ ok: false, reason: "relays" });
  expect(nowOpen().turn).toBe(1);
  device("half");
  await comeIn();
  await until("the word", () => page.state === "waiting");
  for (const one of relays) one.not.clear();
  expect(await askMoved()).toBe(true);
  await until("the other side's word left by this device", async () => (await readWords(config.relays, await movedKeysOf((await copySecretsOf(old)).given))).found.length > 0);
}, 90_000);
