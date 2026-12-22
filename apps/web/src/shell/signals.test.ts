import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Address, PublicClient } from "viem";

const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { comesAtSum, isDowned, landedOf, readFacts, readSignals, readWaiting, rowsOf } = await import("./signals");

const SIGNALS = "0x1111111111111111111111111111111111111111" as Address;
const CORE = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251" as Address;
const ACCOUNT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;
const OTHER = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as Address;
const PLACE = { signals: SIGNALS, core: CORE, forwarder: null };
const ZERO = `0x${"00".repeat(32)}`;

/** `hands(id)` as Core returns it: a thanked Hand of `raiser`. */
const handOf = (raiser: Address) => [raiser, 1_800_010_000, 1_800_000_000, 1_800_005_000, raiser, 250, 7000, 10n, raiser, ZERO];

/**
 * A node that answers views and refuses every search of logs: the sheet's reads find Hands by
 * their numbers, so on a long chain none of them may ask for logs from the deployment on.
 */
function node(views: (name: string, args: unknown[], address: Address) => unknown, seen: { reads: { name: string; address: Address }[] } = { reads: [] }) {
  return {
    seen,
    client: {
      async readContract({ functionName, args, address }: { functionName: string; args: unknown[]; address: Address }) {
        seen.reads.push({ name: functionName, address });
        return views(functionName, args ?? [], address);
      },
      async getBlock() {
        return { number: 5_000_000n, timestamp: 1_800_006_000n };
      },
      async getLogs() {
        throw new Error("a search of logs: the sheet must not make one");
      },
    } as unknown as PublicClient,
  };
}

describe("readSignals", () => {
  test("the counts are three reads of Signals and nothing of Core, so they stand whatever becomes of the slower looks", async () => {
    const { client, seen } = node((name) => {
      if (name === "balanceOfBatch") return [5n, 0n, 1n, 2n, 3n, 1n];
      if (name === "counted") return 9_500_000n;
      if (name === "downed") return 1_500_000n;
      throw new Error(`unexpected call: ${name}`);
    });
    const read = await readSignals(client, SIGNALS, ACCOUNT);
    expect(read).toEqual({ counts: [5n, 0n, 1n, 2n, 3n, 1n], counted: 9_500_000n, downed: 1_500_000n });
    expect(seen.reads.map(({ name }) => name).sort()).toEqual(["balanceOfBatch", "counted", "downed"]);
    expect(seen.reads.every(({ address }) => address === SIGNALS)).toBe(true);
    // A Core that answers nothing fails what waits, and the counts above were read all the same.
    await expect(readWaiting(client, PLACE, ACCOUNT, [])).rejects.toThrow("unexpected call: handsCount");
  });

  test("a 👎 to read the hands against is one held or one on its way, found by its id", () => {
    expect(isDowned({ counts: [0n, 0n, 0n, 0n, 0n, 1n], counted: 0n, downed: 1_000_000n })).toBe(true);
    expect(isDowned({ counts: [0n, 0n, 0n, 0n, 0n, 0n], counted: 0n, downed: 50_000n })).toBe(true);
    expect(isDowned({ counts: [9n, 9n, 9n, 9n, 9n, 0n], counted: 9n, downed: 0n })).toBe(false);
    expect(isDowned(undefined)).toBe(false);
  });
});

describe("readFacts", () => {
  test("the hands a person raised are found by their numbers, with no search of logs", async () => {
    const { client } = node((name, args) => {
      if (name === "handsCount") return 3n;
      if (name === "hands") return handOf(args[0] === 2n ? OTHER : ACCOUNT);
      if (name === "thanks") return [`0x${"11".repeat(32)}`, ZERO];
      throw new Error(`unexpected call: ${name}`);
    });
    expect(await readFacts(client, PLACE, ACCOUNT)).toEqual({ raised: 2, thanked: 2, returned: 0 });
  });
});

describe("readWaiting", () => {
  test("what waits: the hands the account raised whose ✋ is not recorded, and of the hands this device passed on only those thanked and not taken, one a hand and none of its own; no log is searched", async () => {
    const { client, seen } = node((name, args) => {
      if (name === "handsCount") return 4n;
      // Hands 1 and 2 are the account's own; 3 and 4 somebody else's.
      if (name === "hands") return handOf((args[0] as bigint) <= 2n ? ACCOUNT : OTHER);
      if (name === "raiseMinted") return args[0] === 1n;
      // Passed on: Hand 3 (its 🤝 taken already), Hand 4 (not thanked) and Hand 2, the account's own.
      if (name === "shakeMinted") return args[0] === 3n && args[1] === ACCOUNT;
      if (name === "thanks") return [args[0] === 3n ? `0x${"11".repeat(32)}` : ZERO, ZERO];
      throw new Error(`unexpected call: ${name}`);
    });
    const waiting = await readWaiting(client, PLACE, ACCOUNT, [3n, 3n, 4n, 2n]);
    expect(waiting).toEqual({ raise: [2n], shake: [] });
    // One a Hand, none asked about the account's own, and the account is named only with a Hand already thanked.
    expect(seen.reads.filter(({ name }) => name === "thanks")).toHaveLength(2);
    expect(seen.reads.filter(({ name }) => name === "shakeMinted")).toHaveLength(1);
  });
});

describe("the 🤝 one look finds", () => {
  test("Hands thanked along another route do not stand in the way of those that can be taken, and are read once; a read that failed is asked again", async () => {
    const many = Array.from({ length: 24 }, (_, at) => BigInt(at + 1));
    const { client } = node((name) => {
      if (name === "handsCount") return 0n;
      if (name === "shakeMinted") return false;
      if (name === "thanks") return [`0x${"11".repeat(32)}`, ZERO];
      throw new Error(`unexpected call: ${name}`);
    });
    const asked: bigint[] = [];
    let down = true;
    const callOf = (async (_client: unknown, _signals: unknown, _core: unknown, handId: bigint) => {
      asked.push(handId);
      if (handId === 11n && down) throw new Error("no answer");
      return handId <= 10n ? undefined : { to: SIGNALS, data: "0x" };
    }) as never;
    const elsewhere = new Set<bigint>();
    const first = await readWaiting(client, PLACE, ACCOUNT, many, elsewhere, callOf);
    expect(first.shake.map(({ handId }) => handId)).toEqual(many.slice(11, 19));
    expect([...elsewhere]).toEqual(many.slice(0, 10));
    down = false;
    asked.length = 0;
    const second = await readWaiting(client, PLACE, ACCOUNT, many, elsewhere, callOf);
    expect(second.shake.map(({ handId }) => handId)).toEqual(many.slice(10, 18));
    expect(asked).toEqual(many.slice(10, 18));
  });
});

describe("landedOf", () => {
  const end = (over: object) => over as never;
  test("a send that ended part of the way counts what went before, never the whole and never nothing", () => {
    expect(landedOf(end({ ok: true, atomic: true, step: 19, of: 20 }), 20)).toBe(20); // a batch
    expect(landedOf(end({ ok: true, atomic: true, step: 0, of: 1 }), 20)).toBe(20); // one user operation
    expect(landedOf(end({ ok: true, atomic: false, step: 2, of: 3 }), 3)).toBe(3);
    expect(landedOf(end({ ok: true, atomic: false, step: 0, of: 3 }), 3)).toBe(1); // found again after a lost answer: the rest was never sent
    expect(landedOf(end({ ok: false, reason: "rejected", step: 2, of: 3 }), 3)).toBe(2);
    expect(landedOf(end({ ok: false, reason: "rejected", step: 0 }), 3)).toBe(0);
  });
});

describe("rowsOf", () => {
  const ALL = ["✋", "🤝", "🙌", "🙏", "👍", "👎"];

  test("the row has the same six places for everybody, whatever is held and before anything is read: in the order of their ids", () => {
    const hands = (read: Parameters<typeof rowsOf>[0]) => rowsOf(read).map(({ row }): string => row.hand);
    expect(hands({ counts: [2n, 0n, 0n, 1n, 0n, 0n], counted: 25_000n, downed: 0n })).toEqual(ALL);
    expect(hands({ counts: [0n, 0n, 0n, 0n, 0n, 0n], counted: 0n, downed: 0n })).toEqual(ALL);
    expect(hands(undefined)).toEqual(ALL);
  });

  test("👍 and 👎 stand in their own row before anything is read, as after: the rows do not change places when the counts come", () => {
    const apart = (read: Parameters<typeof rowsOf>[0]) => rowsOf(read).filter(({ row }) => comesAtSum(row)).map(({ row }): string => row.hand);
    expect(apart(undefined)).toEqual(["👍", "👎"]);
    expect(apart({ counts: [1n, 0n, 0n, 1n, 0n, 0n], counted: 0n, downed: 0n })).toEqual(["👍", "👎"]);
  });

  test("each place has the count Signals holds under its id, and only 👍 and 👎 carry a sum, so only they stand in a ring", () => {
    const places = rowsOf({ counts: [7n, 6n, 2n, 3n, 1n, 1n], counted: 1_500_000n, downed: 2_000_000n }).map(({ row, count, sum }) => [row.hand, count, sum]);
    expect(places).toEqual([["✋", 7n, undefined], ["🤝", 6n, undefined], ["🙌", 2n, undefined], ["🙏", 3n, undefined], ["👍", 1n, 1_500_000n], ["👎", 1n, 2_000_000n]]);
  });
});
