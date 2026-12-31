import "fake-indexeddb/auto";

import { afterEach, describe, expect, test } from "bun:test";
import { whyKeysOf } from "@ahand/sdk";
import { getAddress, pad, type Hex } from "viem";

import { configureDb, dropStoreKeysOf, ownerKey, put, takeDeviceStoreKey } from "../../store/db";
import { setWho } from "../../wallet/who";
import { keepWhy, keepWhyKeys, keptWhyKeys, keptWhyOf, sealWhy } from "./why";

const HAND = { chainId: 31337, core: getAddress(pad("0xc0", { size: 20 })), handId: 7n };
const FROM = getAddress(pad("0xf1", { size: 20 }));
const TX: Hex = `0x${"ab".repeat(32)}`;
const CORE_HAND = { dataHash: TX, raiser: FROM };
const KEYS = whyKeysOf("link", `0x${"5a".repeat(32)}`, HAND);

let made = 0;
const fresh = () => configureDb({ name: `ahand-why-kept-${process.pid}-${++made}` });

describe("the words kept before a 👎 goes", () => {
  test("are kept again with other words before another press", async () => {
    fresh();
    await keepWhy(HAND, KEYS, "first", "giver", FROM);
    await keepWhy(HAND, KEYS, "second", "giver", FROM);
    expect((await keptWhyOf(HAND, "giver", FROM))?.text).toBe("second");
  });

  test("stay as they were once sealed with their 👎's place: another press does not undo the record", async () => {
    fresh();
    const kept = await keepWhy(HAND, KEYS, "ghosted", "giver", FROM);
    await put("whys", { ...kept, tx: TX, log: 2, event: sealWhy(HAND, KEYS, "ghosted", TX, 2) });
    const again = await keepWhy(HAND, KEYS, "something else", "giver", FROM);
    expect(again.text).toBe("ghosted");
    const now = await keptWhyOf(HAND, "giver", FROM);
    expect(now?.text).toBe("ghosted");
    expect(now?.event).toBeDefined();
    expect(now?.tx).toBe(TX);
  });
});

afterEach(() => setWho(undefined));

describe("the keys to a hidden Hand's 👎 words", () => {
  test("go with the account that leaves: the next person in the tab has none of a link it opened", async () => {
    fresh();
    setWho(FROM);
    keepWhyKeys(HAND, KEYS);
    expect(await keptWhyKeys(HAND, CORE_HAND)).toEqual(KEYS);
    setWho(undefined);
    expect(await keptWhyKeys(HAND, CORE_HAND)).toBeUndefined();
  });

  test("of a link opened before anyone is in stay as its reader logs in", async () => {
    fresh();
    keepWhyKeys(HAND, KEYS);
    setWho(FROM);
    expect(await keptWhyKeys(HAND, CORE_HAND)).toEqual(KEYS);
  });

  test("found for an account that leaves while they are looked for are not left behind", async () => {
    fresh();
    setWho(FROM);
    const salt: Hex = `0x${"5a".repeat(32)}`;
    await put("hands", { intent: "i", raiser: FROM, chainId: HAND.chainId, core: HAND.core, book: "0x00", n: -1, mode: "hidden", title: "", salt, hand: `${HAND.chainId}:${HAND.core.toLowerCase()}:7`, handId: "7", status: "up" });
    await takeDeviceStoreKey(ownerKey(HAND.chainId, HAND.core, FROM));
    // The log out comes as the record's own seal is being opened, and takes the account's store key (store/keys.ts).
    const { decrypt } = crypto.subtle;
    crypto.subtle.decrypt = async (...of: Parameters<typeof decrypt>) => {
      const read = await decrypt.apply(crypto.subtle, of);
      setWho(undefined);
      dropStoreKeysOf(FROM);
      return read;
    };
    try {
      expect(await keptWhyKeys(HAND, CORE_HAND)).toEqual(KEYS);
    } finally {
      crypto.subtle.decrypt = decrypt;
    }
    expect(await keptWhyKeys(HAND, CORE_HAND)).toBeUndefined();
  });
});
