import "fake-indexeddb/auto";

import { describe, expect, test } from "bun:test";
import { whyKeysOf } from "@ahand/sdk";
import { getAddress, pad, type Hex } from "viem";

import { configureDb, put } from "../../store/db";
import { keepWhy, keptWhyOf, sealWhy } from "./why";

const HAND = { chainId: 31337, core: getAddress(pad("0xc0", { size: 20 })), handId: 7n };
const FROM = getAddress(pad("0xf1", { size: 20 }));
const TX: Hex = `0x${"ab".repeat(32)}`;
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
