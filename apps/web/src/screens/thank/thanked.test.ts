import "fake-indexeddb/auto";

import { describe, expect, test } from "bun:test";
import { publicKeyOf } from "@ahand/deliver";
import { describeHand, inboxSecretOf, replyAddressOf, replySecretOf } from "@ahand/sdk";
import type { Address, Hex, PublicClient } from "viem";

import { configureDb, dropStoreKeysOf, handKey, importStoreKey, ownerKey, put, setStoreKey, type HandRecord } from "../../store/db";
import type { Unlocked } from "../../store/keys";
import { holdsList, thankCallOf } from "../../shell/signals";
import { keptListOf, raisedListOf } from "./thanked";

/**
 * A thanked Hand's root list from the account's own record of the raise (store "hands"), which the
 * account's devices give each other: a device that keeps none of the Hand's answers still finds it.
 */

const CHAIN = 31337;
const CORE = "0x62b211df8cee1b1b30e2bc0e265dd22238c78251" as Address;
const SIGNALS = "0x1111111111111111111111111111111111111111" as Address;
const ACCOUNT = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const BOOK = "0x0102030405060708" as Hex;
const SALT = `0x${"1".repeat(64)}` as Hex;
const THANKED = `0x${"11".repeat(32)}` as Hex;
const FIRST = `0x${"a1".repeat(32)}` as Hex;
const LATER = `0x${"b2".repeat(32)}` as Hex;
const TITLE = "Who tunes a harmonium in Lagos?";

let made = 0;
/** A database of its own, with the account in: what it keeps of the account opens. */
async function fresh(): Promise<void> {
  configureDb({ name: `ahand-thanked-${process.pid}-${++made}` });
  setStoreKey(ownerKey(CHAIN, CORE, ACCOUNT), await importStoreKey(FIRST));
}

/** The Hand's dataHash as it was raised under `master`: hidden, with its inbox and reply key. */
async function raisedUnder(master: Hex, handId: bigint): Promise<{ record: HandRecord; dataHash: Hex }> {
  const [inbox, reply] = await Promise.all([inboxSecretOf(master, BOOK, 0), replySecretOf(master, BOOK, 0)]);
  const { dataHash } = describeHand({ mode: "hidden", title: TITLE, salt: SALT, inbox: publicKeyOf(inbox) as Hex, reply: replyAddressOf(reply) });
  const record = { intent: `raise-${handId}`, raiser: ACCOUNT, chainId: CHAIN, core: CORE, book: BOOK, n: 0, mode: "hidden", title: TITLE, salt: SALT, hand: handKey(CHAIN, CORE, handId), handId: handId.toString(), status: "up" } as unknown as HandRecord;
  return { record, dataHash };
}

/** A node that knows the Hand as closed with this dataHash, and no blocks of its thank. */
function node(dataHash: Hex): PublicClient {
  return {
    async readContract({ functionName }: { functionName: string }) {
      if (functionName === "hands") return [ACCOUNT, 1_800_010_000, 1_800_000_000, 1_800_005_000, ACCOUNT, 250, 7000, 10n, ACCOUNT, dataHash];
      throw new Error(`unexpected call: ${functionName}`);
    },
    async getBlock() {
      return { number: 5_000_000n, timestamp: 1_800_006_000n };
    },
    async getLogs() {
      throw new Error("no logs here");
    },
  } as unknown as PublicClient;
}

describe("a thanked Hand's list from the record of its raise", () => {
  test("a Hand with data is offered from the raise's record alone, with no answer kept here", async () => {
    await fresh();
    const { record, dataHash } = await raisedUnder(FIRST, 7n);
    const session = { master: FIRST, repeats: true } as Unlocked;
    const listOf = (handId: bigint, hash: Hex, thanked: Hex) => keptListOf(CHAIN, CORE, handId, hash, thanked);
    // Nothing of the Hand here: no list, and the blocks of the thank are not looked for.
    expect(await thankCallOf(node(dataHash), SIGNALS, CORE, 7n, THANKED, listOf)).toBeUndefined();

    await put("hands", record);
    const list = await raisedListOf(CHAIN, CORE, 7n, dataHash, () => session);
    expect(list && holdsList(dataHash, list)).toBe(true);
    // With it the call goes on to the blocks of the thank, which this node does not have.
    await expect(thankCallOf(node(dataHash), SIGNALS, CORE, 7n, THANKED, (handId, hash) => raisedListOf(CHAIN, CORE, handId, hash, () => session))).rejects.toThrow("was not read");
    // Without the account's keys here the record gives nothing: its words alone make no inbox.
    expect(await raisedListOf(CHAIN, CORE, 7n, dataHash, () => undefined)).toBeUndefined();
    // Another Hand's dataHash is not this record's.
    expect(await raisedListOf(CHAIN, CORE, 7n, THANKED, () => session)).toBeUndefined();
  });

  test("a record that carries the Hand's own secrets needs no master", async () => {
    await fresh();
    const { record, dataHash } = await raisedUnder(FIRST, 8n);
    await put("hands", { ...record, inboxSecret: await inboxSecretOf(FIRST, BOOK, 0), replySecret: await replySecretOf(FIRST, BOOK, 0) });
    const list = await raisedListOf(CHAIN, CORE, 8n, dataHash, () => undefined);
    expect(list && holdsList(dataHash, list)).toBe(true);
  });

  test("a record raised under the account's first master opens with the earlier master the confirmation gives", async () => {
    await fresh();
    const { record, dataHash } = await raisedUnder(FIRST, 9n);
    await put("hands", record);
    // The account went over to a later turn: the record names none, so it is the first form's.
    const later = { master: LATER, turn: 1, earlier: { 0: FIRST }, repeats: true } as Unlocked;
    const list = await raisedListOf(CHAIN, CORE, 9n, dataHash, () => later);
    expect(list && holdsList(dataHash, list)).toBe(true);
    // The later master alone does not make this Hand.
    expect(await raisedListOf(CHAIN, CORE, 9n, dataHash, () => ({ master: LATER, turn: 1, repeats: true }) as Unlocked)).toBeUndefined();
  });

  test("a Hand raised where no relay was set up names no inbox: its record gives the list from its words alone, with no keys here", async () => {
    await fresh();
    const { record } = await raisedUnder(FIRST, 12n);
    const { dataHash } = describeHand({ mode: "hidden", title: TITLE, salt: SALT });
    await put("hands", record);
    const list = await raisedListOf(CHAIN, CORE, 12n, dataHash, () => undefined);
    expect(list && holdsList(dataHash, list)).toBe(true);
  });

  test("a sealed or empty record is passed over", async () => {
    await fresh();
    const { record, dataHash } = await raisedUnder(FIRST, 10n);
    const session = { master: FIRST, repeats: true } as Unlocked;
    await put("hands", { ...record, title: "" });
    expect(await raisedListOf(CHAIN, CORE, 10n, dataHash, () => session)).toBeUndefined();
    // The account left: what it keeps here stays sealed, and gives no list.
    const other = await raisedUnder(FIRST, 11n);
    await put("hands", other.record);
    expect(await raisedListOf(CHAIN, CORE, 11n, other.dataHash, () => session)).toBeDefined();
    dropStoreKeysOf(ACCOUNT);
    expect(await raisedListOf(CHAIN, CORE, 11n, other.dataHash, () => session)).toBeUndefined();
  });
});
