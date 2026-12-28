/**
 * An account's keys changed on one device (store/turn.ts), with its other devices and somebody who has
 * the earlier keys. Run by copies.test.ts in a process of its own (account-fixture.ts).
 */
import { asked, answered, book, by, comeIn, config, copies, db, device, given, hands, keys, me, nowOpen, page, person, raised, relaysUp, setRelays, show, sign, signed, stored, text, titles, until } from "./account-fixture";

import { readCopies, readWords, sealBlob, signDeletion, storeBlobs } from "@ahand/deliver";
import { copySecretsOf, handCopyKeys, inboxSecretOf, keysText, keysTypedData, masterOf, masterOfText, movedKeysOf, movedSignerOf, movedText, rootSeedOf } from "@ahand/sdk";
import { expect, test } from "bun:test";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { secretsOf } from "../../src/screens/my/session";

const { askMoved, changeAccountKeys, latestKeys } = copies;
const { forgetAccount, KEYS_HOST } = keys;

test("the keys change on one device: its others follow with one confirmation, and whoever has the earlier keys gets nothing new", async () => {
  setRelays(relaysUp(2));
  show();

  // A device that raised a Hand before the text was, and answered another.
  device("a");
  const first = await masterOf(await me.signTypedData(keysTypedData(signed.chainId, signed.core, signed.raiser)), signed);
  await raised(first, 0, "One");
  await answered("I mend cameras");
  await comeIn();
  expect(asked).toEqual(["aHandKeys1", "first form"]);
  await until("both on the relays", async () => (await stored(by, 1)) && (await stored(`given:${by}`, 1)));

  // A new device: one confirmation, and the Hand opens whole though its keys are from the first form.
  device("b");
  await comeIn();
  await until("what the first device keeps", async () => (await titles()).join() === "One" && given().join() === "I mend cameras");
  expect(asked).toEqual(["aHandKeys1"]);
  const [came] = await db.handsOf(me.address);
  expect((await secretsOf(came!, nowOpen())).seed).toBe(await rootSeedOf(first, book, 0));
  expect((await secretsOf(came!, nowOpen())).inbox!.secret).toBe(await inboxSecretOf(first, book, 0));

  // The first device changes the keys: a no changes nothing, a yes takes everything over.
  device("a");
  await comeIn();
  const old = nowOpen().master!;
  expect(old).toBe(await masterOfText(await text(keysText(KEYS_HOST, signed, 1)).then((one) => (one.ok ? one.signature : "0x")), KEYS_HOST, signed));
  person.no = true;
  expect(await changeAccountKeys(sign)).toEqual({ ok: false, reason: "rejected" });
  person.no = false;
  expect(nowOpen().turn).toBe(1);
  asked.length = 0;
  expect(await changeAccountKeys(sign)).toEqual({ ok: true });
  expect(asked).toEqual(["aHandKeys2", "aHandMoved2"]);
  const now = nowOpen();
  expect(now).toMatchObject({ turn: 2, earlier: { 0: first, 1: old } });
  await until("the earlier shelves to go over and go", async () => (await stored(`${by}#2`, 1)) && (await stored(`given:${by}#2`, 1)) && (await db.copiesOf(by)).length === 0 && (await db.copiesOf(`given:${by}`)).length === 0);
  await raised(now.master!, 1, "Two", 2);
  await until("a new Hand on the relays", () => stored(`${by}#2`, 2));

  // Whoever has the earlier keys: the new Hand is under none of theirs, and the word can be neither made nor deleted with them.
  const theirs = await copySecretsOf(old);
  const seen = await readCopies(config.relays, await Promise.all(hands.map(({ rootKey }) => handCopyKeys(theirs.raised, rootKey))), { toTheEnd: true });
  expect(JSON.stringify([...seen.found.values()].map((one) => one.records))).not.toContain("Two");
  const thief = privateKeyToAccount(generatePrivateKey());
  for (const secret of [theirs.raised, theirs.given]) {
    const place = await movedKeysOf(secret);
    const forged = sealBlob({ sign: await movedSignerOf(secret), rcpt: place.rcpt, conversation: place.conversation! }, `9:${await thief.signMessage({ message: movedText(KEYS_HOST, signed, 9) })}`, { now: Math.floor(Date.now() / 1000), lifetime: 86_400 * 30, fromCreated: true });
    expect((await storeBlobs(config.relays, [forged], { as: place.rcpt })).ok).toBe(true);
    const { found } = await readWords(config.relays, place);
    await storeBlobs(config.relays, [signDeletion(await movedSignerOf(secret), found.map((one) => one.event.id), Math.floor(Date.now() / 1000), 1059)]).catch(() => undefined);
    expect((await readWords(config.relays, place)).found.some((one) => one.text.startsWith("2:"))).toBe(true);
  }

  // The other device comes back with the earlier keys: it neither gives nor raises under them.
  device("b");
  await comeIn();
  await until("the word that the keys changed", () => page.state === "waiting");
  expect(await titles()).toEqual(["One"]);
  person.no = true;
  expect(await latestKeys()).toBe("changed");
  expect(page.state).toBe("refused");
  expect(nowOpen().turn).toBe(1);
  person.no = false;
  asked.length = 0;
  expect(await latestKeys()).toBe("latest");
  expect(asked).toEqual(["aHandKeys2"]);
  expect(nowOpen().master).toBe(now.master!);
  await until("the new Hand on the other device", async () => (await titles()).join() === "One,Two" && given().join() === "I mend cameras");

  // From here on it asks for the later keys alone.
  device("b");
  await comeIn();
  await until("everything after a visit", async () => (await titles()).join() === "One,Two" && given().join() === "I mend cameras" && page.state === "open");
  expect(asked).toEqual(["aHandKeys2"]);

  // A device that never saw the account: the first keys, then the later ones.
  device("c");
  await comeIn();
  await until("the word on a new device", () => page.state === "waiting");
  expect(await askMoved()).toBe(true);
  expect(asked).toEqual(["aHandKeys1", "aHandKeys2"]);
  await until("everything on a new device", async () => (await titles()).join() === "One,Two" && given().join() === "I mend cameras");
  const [one] = (await db.handsOf(me.address)).filter((r) => r.title === "One");
  expect((await secretsOf(one!, nowOpen())).seed).toBe(await rootSeedOf(first, book, 0));

  // With too few relays to leave the word on, nothing changes.
  setRelays(["ws://127.0.0.1:9", "ws://127.0.0.1:9/b"]);
  asked.length = 0;
  expect(await changeAccountKeys(sign)).toEqual({ ok: false, reason: "unread" });
  expect(asked).toEqual([]);
  expect(await changeAccountKeys(sign, true)).toEqual({ ok: false, reason: "relays" });
  expect(nowOpen().turn).toBe(2);
  forgetAccount(me.address);
}, 90_000);
