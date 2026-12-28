/**
 * An account's keys changed on one device (store/turn.ts), with its other devices and somebody who has
 * the earlier keys. Run by copies.test.ts in a process of its own: it needs a page and a wallet of its own.
 */
import { answerWith, CHAIN, CORE, hand as fixtureHand, raiserInbox, relay, replySecret, startRelay } from "./relay-fixture";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { newChatKey, publicKeyOf, readCopies, readWords, sealBlob, signDeletion, storeBlobs } from "@ahand/deliver";
import { copySecretsOf, describeHand, handCopyKeys, inboxSecretOf, keysTypedData, masterOf, masterOfText, movedKeysOf, movedSignerOf, movedText, newBook, replyAddressOf, replySecretOf, rootKeyOf, rootSeedOf } from "@ahand/sdk";
import { expect, mock, test } from "bun:test";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const ws = globalThis.WebSocket;
GlobalRegistrator.register({ url: "http://127.0.0.1:18300/my" });
globalThis.WebSocket = ws;

const signer = generatePrivateKey();
const me = privateKeyToAccount(signer);
/** What the account was asked, by its nonce; the person may say no. */
const asked: string[] = [];
let no = false;
const text = async (message: string) => {
  asked.push(/Nonce: (\w+)/.exec(message)![1]!);
  return no ? { ok: false as const, reason: "rejected" as const } : { ok: true as const, signature: await me.signMessage({ message }) };
};
void mock.module("../../src/wallet/text", () => ({ signText: text }));
const typed = async (message: unknown) => {
  asked.push("first form");
  return { ok: true as const, signature: await me.signTypedData(message as never), kind: "key" as const, wrapped: false };
};
const sign = { text, typed } as never;

test("the keys change on one device: its others follow with one confirmation, and whoever has the earlier keys gets nothing new", async () => {
  const db = await import("../../src/store/db");
  const { config } = await import("../../src/config");
  const { clientOf } = await import("../../src/chain");
  const { askMoved, changeAccountKeys, latestKeys, useCopyState, useRaisedCopies } = await import("../../src/store/copies");
  const { arrivedAnswers, useHelpedCopies } = await import("../../src/store/helped");
  const { forgetAccount, KEYS_HOST, unlock, unlockedFor } = await import("../../src/store/keys");
  const { secretsOf } = await import("../../src/screens/my/session");
  const { createRoot } = await import("react-dom/client");
  const { createElement } = await import("react");
  const second = startRelay({ port: 0, log: () => undefined });
  Object.assign(config, { relays: [relay.url, second.url], forwarder: undefined });

  // Core: the account's Hands by their numbers.
  const signed = { chainId: CHAIN, core: CORE, raiser: me.address };
  const hands: { rootKey: Hex; dataHash: Hex }[] = [];
  (clientOf(CHAIN) as unknown as { readContract: unknown }).readContract = async ({ functionName, args }: { functionName: string; args?: [bigint] }) => {
    if (functionName === "handsCount") return BigInt(hands.length);
    if (functionName === "thanks") return [`0x${"0".repeat(64)}`, `0x${"0".repeat(64)}`];
    const one = hands[Number(args![0]) - 1]!;
    return [me.address, 1_900_000_000, 1_800_000_000, 0, fixtureHand.token, 250, 7000, 100_000_000n, one.rootKey, one.dataHash];
  };
  const book = newBook();
  const raised = async (master: Hex, n: number, title: string, turn?: number) => {
    const names = { inbox: publicKeyOf(await inboxSecretOf(master, book, n)) as Hex, reply: replyAddressOf(await replySecretOf(master, book, n)) };
    const salt = `0x${String(n + 1).repeat(64)}` as Hex;
    hands.push({ rootKey: await rootKeyOf(master, book, n), dataHash: describeHand({ mode: "hidden", title, salt, ...names }).dataHash });
    const handId = String(hands.length);
    await db.put("hands", { intent: `raise-${title}`, raiser: me.address.toLowerCase() as Hex, chainId: CHAIN, core: CORE.toLowerCase() as Hex, book, n, mode: "hidden", title, salt, hand: db.handKey(CHAIN, CORE, BigInt(handId)), handId, status: "up", ...(turn ? { turn } : {}) });
  };
  const answered = async (hook: string) => {
    const { giveLink, salt } = await answerWith(hook, undefined, signer);
    const chat = newChatKey();
    const hand = { chainId: CHAIN, core: CORE, handId: "7" };
    await db.put("held", { id: chat.pub.toLowerCase(), hand, giveLink, giver: me.address, reply: replyAddressOf(replySecret), hook, at: 1_800_000_000 });
    const key = crypto.randomUUID();
    await db.outboxStore<object>().set(key, { key, to: raiserInbox.pub, envelope: { v: 1, kind: "give", hand, giveLink, text: hook, replyTo: chat.pub }, chatKey: chat.secret, at: 1_800_000_000, id: "ab".repeat(32), relays: {}, acks: 1, of: 1, tries: 1, answerSalt: salt, deliveredAt: 1 });
  };

  let state: string | undefined;
  createRoot(document.createElement("div")).render(
    createElement(() => {
      useRaisedCopies();
      useHelpedCopies();
      state = useCopyState();
      return null;
    }),
  );
  const names: string[] = [];
  const device = (name: string) => {
    forgetAccount(me.address);
    asked.length = 0;
    names.push(name);
    db.configureDb({ name: `keys-change-${process.pid}-${name}` });
  };
  const titles = async () => (await db.handsOf(me.address)).map((r) => r.title).sort();
  const given = () => arrivedAnswers().map((one) => one.envelope.text).sort();
  const until = async (what: string, is: () => boolean | Promise<boolean>) => {
    for (let n = 0; n < 400; n++) {
      if (await is()) return;
      await Bun.sleep(20);
    }
    throw new Error(`waited for ${what}: ${state}, ${await titles()}, ${given()}, on ${names.at(-1)}`);
  };
  const by = db.ownerKey(CHAIN, CORE, me.address);
  const stored = async (name: string, n: number) => (await db.copiesOf(name)).filter((copy) => copy.stored).flatMap((copy) => copy.ids).length === n;

  // A device that raised a Hand before the text was, and answered another.
  device("a");
  const first = await masterOf(await me.signTypedData(keysTypedData(CHAIN, CORE, me.address)), signed);
  await raised(first, 0, "One");
  await answered("I mend cameras");
  expect((await unlock(CHAIN, CORE, me.address, sign)).ok).toBe(true);
  expect(asked).toEqual(["aHandKeys1", "first form"]);
  await until("both on the relays", async () => (await stored(by, 1)) && (await stored(`given:${by}`, 1)));

  // A new device: one confirmation, and the Hand opens whole though its keys are from the first form.
  device("b");
  expect((await unlock(CHAIN, CORE, me.address, sign)).ok).toBe(true);
  await until("what the first device keeps", async () => (await titles()).join() === "One" && given().join() === "I mend cameras");
  expect(asked).toEqual(["aHandKeys1"]);
  const [came] = await db.handsOf(me.address);
  expect((await secretsOf(came!, unlockedFor(CHAIN, CORE, me.address)!)).seed).toBe(await rootSeedOf(first, book, 0));
  expect((await secretsOf(came!, unlockedFor(CHAIN, CORE, me.address)!)).inbox!.secret).toBe(await inboxSecretOf(first, book, 0));

  // The first device changes the keys: a no changes nothing, a yes takes everything over.
  device("a");
  await unlock(CHAIN, CORE, me.address, sign);
  const old = unlockedFor(CHAIN, CORE, me.address)!.master!;
  expect(old).toBe(await masterOfText(await text(`${(await import("@ahand/sdk")).keysText(KEYS_HOST, signed, 1)}`).then((one) => (one.ok ? one.signature : "0x")), KEYS_HOST, signed));
  no = true;
  expect(await changeAccountKeys(sign)).toEqual({ ok: false, reason: "rejected" });
  no = false;
  expect(unlockedFor(CHAIN, CORE, me.address)!.turn).toBe(1);
  asked.length = 0;
  expect(await changeAccountKeys(sign)).toEqual({ ok: true });
  expect(asked).toEqual(["aHandKeys2", "aHandMoved2"]);
  const now = unlockedFor(CHAIN, CORE, me.address)!;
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
  await unlock(CHAIN, CORE, me.address, sign);
  await until("the word that the keys changed", () => state === "waiting");
  expect(await titles()).toEqual(["One"]);
  no = true;
  expect(await latestKeys()).toBe(false);
  expect(state).toBe("refused");
  expect(unlockedFor(CHAIN, CORE, me.address)!.turn).toBe(1);
  no = false;
  asked.length = 0;
  expect(await latestKeys()).toBe(true);
  expect(asked).toEqual(["aHandKeys2"]);
  expect(unlockedFor(CHAIN, CORE, me.address)!.master).toBe(now.master!);
  await until("the new Hand on the other device", async () => (await titles()).join() === "One,Two" && given().join() === "I mend cameras");

  // From here on it asks for the later keys alone.
  device("b");
  await unlock(CHAIN, CORE, me.address, sign);
  await until("everything after a visit", async () => (await titles()).join() === "One,Two" && given().join() === "I mend cameras" && state === "open");
  expect(asked).toEqual(["aHandKeys2"]);

  // A device that never saw the account: the first keys, then the later ones.
  device("c");
  await unlock(CHAIN, CORE, me.address, sign);
  await until("the word on a new device", () => state === "waiting");
  expect(await askMoved()).toBe(true);
  expect(asked).toEqual(["aHandKeys1", "aHandKeys2"]);
  await until("everything on a new device", async () => (await titles()).join() === "One,Two" && given().join() === "I mend cameras");
  const [one] = (await db.handsOf(me.address)).filter((r) => r.title === "One");
  expect((await secretsOf(one!, unlockedFor(CHAIN, CORE, me.address)!)).seed).toBe(await rootSeedOf(first, book, 0));

  // With too few relays to leave the word on, nothing changes.
  Object.assign(config, { relays: ["ws://127.0.0.1:9", "ws://127.0.0.1:9/b"] });
  expect(await changeAccountKeys(sign)).toMatchObject({ ok: false, reason: "relays" });
  expect(unlockedFor(CHAIN, CORE, me.address)!.turn).toBe(2);
  forgetAccount(me.address);
  await second.stop();
}, 90_000);
