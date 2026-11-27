import "fake-indexeddb/auto";

import { publicKeyOf } from "@ahand/deliver";
import { inboxSecretOf, rootSeedOf } from "@ahand/sdk";
import { afterEach, describe, expect, test } from "bun:test";
import type { Hex } from "viem";

import { closeDb, configureDb, lockSeed, type HandRecord } from "../../store/db";
import { secretsOf } from "./session";

let run = 0;
afterEach(() => closeDb());
const fresh = () => configureDb({ name: `ahand-session-${process.pid}-${++run}` });

const master = `0x${"11".repeat(32)}` as Hex;
const book = "0x0123456789abcdef" as Hex;
const record = (extra: Partial<HandRecord> = {}): HandRecord => ({ intent: "raise-1", raiser: `0x${"aa".repeat(20)}`, chainId: 31337, core: `0x${"bb".repeat(20)}`, book, n: 3, mode: "dark", title: "", ...extra });

describe("a Hand's keys are found the way they were made", () => {
  test("one raised from the master is derived from it", async () => {
    fresh();
    const secret = await inboxSecretOf(master, book, 3);
    expect(await secretsOf(record(), { master, repeats: true })).toEqual({ seed: await rootSeedOf(master, book, 3), inbox: { secret, pub: publicKeyOf(secret) } });
  });

  test("one raised while the account gave no master keeps its own, also when a master is here", async () => {
    fresh();
    const own = `0x${"22".repeat(32)}` as Hex;
    const seed = `0x${"33".repeat(16)}` as Hex;
    await lockSeed("raise-1", seed);
    const found = await secretsOf(record({ inboxSecret: own }), { master, repeats: true });
    expect(found).toEqual({ seed, fromCopy: true, inbox: { secret: own, pub: publicKeyOf(own) } });
    expect(found.inbox?.secret).not.toBe(await inboxSecretOf(master, book, 3));
  });

  test("one raised from a master that is not here has nothing to show, and nothing is made up for it", async () => {
    fresh();
    expect(await secretsOf(record(), { repeats: false, changed: true })).toEqual({ noSeed: "copy-dropped" });
  });
});
