/**
 * The links an account made, known as its own on another of its devices (screens/shake/own.ts). Run by
 * copies.test.ts in a process of its own (account-fixture.ts).
 */
import { by, comeIn, copies, db, device, helped, keys, me, nowOpen, relaysUp, setRelays, show, stored, until } from "./account-fixture";

import { sealCopy } from "@ahand/deliver";
import { copySecretsOf, handCopyKeys } from "@ahand/sdk";
import { expect, test } from "bun:test";
import { toHex, type Hex } from "viem";

import { CHAIN, CORE } from "./relay-fixture";
import { ownPasses } from "../../src/screens/shake/own";

const HAND = { chainId: CHAIN, core: CORE, handId: 7n };
const hand = db.handKey(CHAIN, CORE, 7n);
const [first, second, third] = ["1", "2", "3"].map((digit) => `0x${digit.repeat(40)}`) as [string, string, string];
const from = "/AAAAAAAAAAAA";
/** What this device keeps of the account's place 1 on the Hand's route, with the links made there. */
const pass = (...made: { key: string; from?: string }[]) => ({ id: `${hand}:1`, hand, chainId: CHAIN, core: CORE, handId: "7", position: 1, by: me.address.toLowerCase(), made });
const known = async () => (await ownPasses(HAND)).map((one) => one.key).sort().join();

test("a device opens the passes it holds sealed before any list is shown, and lets go of them with the account", async () => {
  setRelays(relaysUp(1));
  device("sealed");
  await comeIn();
  const { given } = await copySecretsOf(nowOpen().master!);
  const event = sealCopy(await handCopyKeys(given, toHex(0, { size: 20 }) as Hex), [{ id: `shaken:${hand}:1:${first}`, k: "shaken", r: pass({ key: first, from: "/not/an/open/link" }) }]);
  await db.keepCopy({ id: event.id, by: `given:${by}`, event, ids: [`shaken:${hand}:1:${first}`], stored: true });
  keys.forgetAccount(me.address);
  expect(await ownPasses(HAND)).toEqual([]);

  let told = 0;
  const off = copies.onCopies(() => told++);
  await comeIn();
  await until("the pass", async () => (await known()) === first);
  await until("the screens to be told", () => told > 0);
  off();
  // A path that is no open short link's is dropped.
  expect(await ownPasses(HAND)).toEqual([{ key: first }]);
  expect(helped.arrivedAnswers()).toEqual([]);
  expect(await db.all("shaken")).toEqual([]);
  keys.forgetAccount(me.address);
  expect(await ownPasses(HAND)).toEqual([]);
}, 30_000);

test("each link made at one place reaches the other devices, and theirs is joined with this one's", async () => {
  setRelays(relaysUp(2));
  show();
  device("a");
  await comeIn();
  await db.put("shaken", pass({ key: first, from }));
  await until("the first link on the relays", () => stored(`given:${by}`, 1));
  await db.put("shaken", pass({ key: first, from }, { key: second }));
  await until("the second link on the relays", () => stored(`given:${by}`, 2));

  device("b");
  await comeIn();
  await until("both links", async () => (await known()) === [first, second].join());
  expect((await ownPasses(HAND)).find((one) => one.key === first)?.from).toBe(from);
  // One place on the route is one row of the list.
  expect(helped.arrivedShaken()).toHaveLength(1);

  await db.put("shaken", pass({ key: third }));
  expect(await known()).toBe([first, second, third].join());
  await until("this device's link on the relays", () => stored(`given:${by}`, 3));
}, 60_000);
