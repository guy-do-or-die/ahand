/**
 * An account with a wallet that answers as the test says, its devices, and a Core made of the Hands it
 * raised: for the cases about its keys (keys-change.case.tsx, keys-thief.case.tsx), each in a process
 * of its own, since a page and a wallet are put in place for the whole process.
 */
import { answerWith, CHAIN, CORE, hand as fixtureHand, raiserInbox, replySecret, startRelay } from "./relay-fixture";

import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { newChatKey, publicKeyOf } from "@ahand/deliver";
import { describeHand, inboxSecretOf, newBook, replyAddressOf, replySecretOf, rootKeyOf } from "@ahand/sdk";
import { mock } from "bun:test";
import type { Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const ws = globalThis.WebSocket;
GlobalRegistrator.register({ url: "http://127.0.0.1:18300/my" });
globalThis.WebSocket = ws;

const signer = generatePrivateKey();
export const me = privateKeyToAccount(signer);
/** What the account was asked, by its nonce; the person may say no. */
export const asked: string[] = [];
export const person = { no: false };
export const text = async (message: string) => {
  asked.push(/Nonce: (\w+)/.exec(message)![1]!);
  return person.no ? { ok: false as const, reason: "rejected" as const } : { ok: true as const, signature: await me.signMessage({ message }) };
};
void mock.module("../../src/wallet/text", () => ({ signText: text }));
const typed = async (message: unknown) => {
  asked.push("first form");
  return { ok: true as const, signature: await me.signTypedData(message as never), kind: "key" as const, wrapped: false };
};
export const sign = { text, typed } as never;

export const db = await import("../../src/store/db");
export const { config } = await import("../../src/config");
const { clientOf } = await import("../../src/chain");
export const copies = await import("../../src/store/copies");
export const helped = await import("../../src/store/helped");
export const keys = await import("../../src/store/keys");
const { createRoot } = await import("react-dom/client");
const { createElement } = await import("react");

export const setRelays = (relays: string[]) => void Object.assign(config, { relays, forwarder: undefined });
/** So many relays, new ones: they hold nothing yet. */
export const relaysUp = (n: number): string[] => Array.from({ length: n }, () => startRelay({ port: 0, log: () => undefined }).url);

// Core: the account's Hands by their numbers.
export const signed = { chainId: CHAIN, core: CORE, raiser: me.address };
export const hands: { rootKey: Hex; dataHash: Hex }[] = [];
(clientOf(CHAIN) as unknown as { readContract: unknown }).readContract = async ({ functionName, args }: { functionName: string; args?: [bigint] }) => {
  if (functionName === "handsCount") return BigInt(hands.length);
  if (functionName === "thanks") return [`0x${"0".repeat(64)}`, `0x${"0".repeat(64)}`];
  const one = hands[Number(args![0]) - 1];
  // Any other is the fixture's own, which `answered` answers.
  if (!one) return [fixtureHand.raiser, 1_900_000_000, 1_800_000_000, 0, fixtureHand.token, fixtureHand.payoutGasK, fixtureHand.minClaimBps, 100_000_000n, fixtureHand.rootKey, fixtureHand.dataHash];
  return [me.address, 1_900_000_000, 1_800_000_000, 0, fixtureHand.token, 250, 7000, 100_000_000n, one.rootKey, one.dataHash];
};
export const book = newBook();
export async function raised(master: Hex, n: number, title: string, turn?: number): Promise<void> {
  const names = { inbox: publicKeyOf(await inboxSecretOf(master, book, n)) as Hex, reply: replyAddressOf(await replySecretOf(master, book, n)) };
  const salt = `0x${String(n + 1).repeat(64)}` as Hex;
  hands.push({ rootKey: await rootKeyOf(master, book, n), dataHash: describeHand({ mode: "hidden", title, salt, ...names }).dataHash });
  const handId = String(hands.length);
  await db.put("hands", { intent: `raise-${title}`, raiser: me.address.toLowerCase() as Hex, chainId: CHAIN, core: CORE.toLowerCase() as Hex, book, n, mode: "hidden", title, salt, hand: db.handKey(CHAIN, CORE, BigInt(handId)), handId, status: "up", ...(turn ? { turn } : {}) });
}
/** An answer the account gave on this device, already delivered; its conversation's name. */
export async function answered(hook: string): Promise<string> {
  const { giveLink, salt } = await answerWith(hook, undefined, signer);
  const chat = newChatKey();
  const hand = { chainId: CHAIN, core: CORE, handId: "7" };
  await db.put("held", { id: chat.pub.toLowerCase(), hand, giveLink, giver: me.address, reply: replyAddressOf(replySecret), hook, at: 1_800_000_000 });
  const key = crypto.randomUUID();
  await db.outboxStore<object>().set(key, { key, to: raiserInbox.pub, envelope: { v: 1, kind: "give", hand, giveLink, text: hook, replyTo: chat.pub }, chatKey: chat.secret, at: 1_800_000_000, id: "ab".repeat(32), relays: {}, acks: 1, of: 1, tries: 1, answerSalt: salt, deliveredAt: 1 });
  return chat.pub.toLowerCase();
}

/** The lists as a screen of this tab reads them, and where the account's shelves stand. */
export const page: { state?: string } = {};
export const show = () =>
  createRoot(document.createElement("div")).render(
    createElement(() => {
      copies.useRaisedCopies();
      helped.useHelpedCopies();
      page.state = copies.useCopyState();
      return null;
    }),
  );
const names: string[] = [];
/** Goes over to a device by its name, a new one the first time: nobody is in there yet. */
export function device(name: string): void {
  keys.forgetAccount(me.address);
  asked.length = 0;
  names.push(name);
  db.configureDb({ name: `account-${process.pid}-${name}` });
}
export const comeIn = async (sure = false) => {
  const outcome = await keys.unlock(CHAIN, CORE, me.address, sign, { sure });
  if (!outcome.ok) throw new Error(outcome.reason);
  return outcome.unlocked;
};
export const nowOpen = () => keys.unlockedFor(CHAIN, CORE, me.address)!;
export const titles = async () => (await db.handsOf(me.address)).map((r) => r.title).sort();
export const given = () => helped.arrivedAnswers().map((one) => one.envelope.text).sort();
export async function until(what: string, is: () => boolean | Promise<boolean>): Promise<void> {
  for (let n = 0; n < 400; n++) {
    if (await is()) return;
    await Bun.sleep(20);
  }
  throw new Error(`waited for ${what}: ${page.state}, ${await titles()}, ${given()}, on ${names.at(-1)}`);
}
export const by = db.ownerKey(CHAIN, CORE, me.address);
export const stored = async (name: string, n: number) => (await db.copiesOf(name)).filter((copy) => copy.stored).flatMap((copy) => copy.ids).length === n;
