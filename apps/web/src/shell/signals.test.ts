import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Address, Hex, PublicClient } from "viem";

const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { comesAtSum, holdsList, isDowned, landedOf, readFacts, readSignals, readThanks, readWaiting, rowsOf, thankCallOf } = await import("./signals");
const { dataHashOf, nameOf, signalsListOf, textValue } = await import("@ahand/sdk");

const SIGNALS = "0x1111111111111111111111111111111111111111" as Address;
const CORE = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251" as Address;
const ACCOUNT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8" as Address;
const OTHER = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC" as Address;
const PLACE = { signals: SIGNALS, core: CORE, forwarder: null };
const ZERO = `0x${"00".repeat(32)}`;

/** `hands(id)` as Core returns it: a thanked Hand of `raiser`, with data where `dataHash` is given. */
const handOf = (raiser: Address, dataHash: string = ZERO) => [raiser, 1_800_010_000, 1_800_000_000, 1_800_005_000, raiser, 250, 7000, 10n, raiser, dataHash];
const THANKED = `0x${"11".repeat(32)}` as Hex;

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
        seen.reads.push({ name: "getBlock", address: "0x0000000000000000000000000000000000000000" });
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
    expect(waiting).toEqual({ raise: [2n], shake: [], thank: [] });
    // One a Hand for the 🤝, none asked about the account's own there, and the account is named only with a Hand already thanked.
    expect(seen.reads.filter(({ name, address }) => name === "thanks" && address === CORE)).toHaveLength(4);
    expect(seen.reads.filter(({ name }) => name === "shakeMinted")).toHaveLength(1);
    // The account's own were not thanked: Signals is not asked who asked through them.
    expect(seen.reads.filter(({ name }) => name === "minted")).toHaveLength(0);
  });
});

describe("the 🤝 one look finds", () => {
  test("Hands thanked along another route do not stand in the way of those that can be taken, and are read once; a read that failed is asked again", async () => {
    const many = Array.from({ length: 24 }, (_, at) => BigInt(at + 1));
    const { client } = node((name) => {
      if (name === "handsCount") return 24n;
      if (name === "hands") return handOf(OTHER);
      if (name === "shakeMinted") return false;
      if (name === "thanks") return [THANKED, ZERO];
      throw new Error(`unexpected call: ${name}`);
    });
    const asked: bigint[] = [];
    let down = true;
    // The ten newest went along another route; Hand 14's could not be read at first.
    const callOf = (async (_client: unknown, _signals: unknown, _core: unknown, handId: bigint) => {
      asked.push(handId);
      if (handId === 14n && down) throw new Error("no answer");
      return handId >= 15n ? undefined : { to: SIGNALS, data: "0x" };
    }) as never;
    const never = new Set<bigint>();
    const first = await readWaiting(client, PLACE, ACCOUNT, many, { never, shakeOf: callOf });
    expect(first.shake.map(({ handId }) => handId)).toEqual([13n, 12n, 11n, 10n, 9n, 8n, 7n, 6n]);
    expect([...never].sort((a, b) => Number(a - b))).toEqual(many.slice(14));
    down = false;
    asked.length = 0;
    const second = await readWaiting(client, PLACE, ACCOUNT, many, { never, shakeOf: callOf });
    expect(second.shake.map(({ handId }) => handId)).toEqual([14n, 13n, 12n, 11n, 10n, 9n, 8n, 7n]);
    expect(asked).toEqual([14n, 13n, 12n, 11n, 10n, 9n, 8n, 7n]);
  });
});

describe("the 🤝 the chain names", () => {
  test("a thanked Hand of somebody else whose route names the account is offered with no pass kept here, newest first and a batch of routes a look; one that names another is read once", async () => {
    const { client, seen } = node((name, args) => {
      if (name === "handsCount") return 30n;
      // Hand 1 is the account's own; the rest somebody else's, all closed.
      if (name === "hands") return handOf(args[0] === 1n ? ACCOUNT : OTHER);
      if (name === "raiseMinted") return true;
      // Hand 2 went back to its raiser; every other one was thanked.
      if (name === "thanks") return [args[0] === 2n ? ZERO : THANKED, ZERO];
      // Hand 29's 🤝 is the account's already.
      if (name === "shakeMinted") return args[0] === 29n && args[1] === ACCOUNT;
      if (name === "minted") return [ACCOUNT, false];
      throw new Error(`unexpected call: ${name}`);
    });
    const asked: bigint[] = [];
    // The routes of Hands 3 and 27 name the account; Hand 26's could not be read.
    let down = true;
    const shakeOf = (async (_client: unknown, _signals: unknown, _core: unknown, handId: bigint) => {
      asked.push(handId);
      if (handId === 26n && down) throw new Error("no answer");
      return handId === 3n || handId === 27n ? { to: SIGNALS, data: "0x" } : undefined;
    }) as never;
    const never = new Set<bigint>();
    const first = await readWaiting(client, PLACE, ACCOUNT, [], { never, shakeOf });
    // Newest first, Hand 29 left out as taken, eight routes read.
    expect(asked).toEqual([30n, 28n, 27n, 26n, 25n, 24n, 23n, 22n]);
    expect(first.shake.map(({ handId }) => handId)).toEqual([27n]);
    expect([...never].sort((a, b) => Number(a - b))).toEqual([22n, 23n, 24n, 25n, 28n, 29n, 30n]);
    // Signals is asked of every thanked Hand alike, the account's own and the one that went back left out.
    const held = seen.reads.filter(({ name }) => name === "shakeMinted");
    expect(held).toHaveLength(28);

    down = false;
    asked.length = 0;
    const second = await readWaiting(client, PLACE, ACCOUNT, [], { never, shakeOf });
    expect(asked).toEqual([27n, 26n, 21n, 20n, 19n, 18n, 17n, 16n]);
    expect(second.shake.map(({ handId }) => handId)).toEqual([27n]);
    asked.length = 0;
    for (let look = 0; look < 3; look++) await readWaiting(client, PLACE, ACCOUNT, [], { never, shakeOf });
    // Hand 3 comes in its turn, on the fourth look, and the misses are never read again.
    expect(asked.filter((handId) => handId === 3n)).toHaveLength(2);
    expect(asked.filter((handId) => handId === 16n)).toHaveLength(0);
  });

  test("a Hand this device passed on is read before newer Hands of others, Signals is asked of all of them alike, and a call made is not read again; a node that fails Signals offers no 🤝", async () => {
    let signalsDown = false;
    const { client, seen } = node((name, args) => {
      if (name === "handsCount") return 4n;
      // Hand 4 is still open: it is never named with the account, though this device passed it on.
      if (name === "hands") return args[0] === 4n ? [OTHER, 1_800_010_000, 1_800_000_000, 0, OTHER, 250, 7000, 10n, OTHER, ZERO] : handOf(OTHER);
      if (name === "raiseMinted") return true;
      if (name === "thanks") return [args[0] === 4n ? ZERO : THANKED, ZERO];
      if (name === "shakeMinted") {
        if (signalsDown) throw new Error("no answer");
        return false;
      }
      throw new Error(`unexpected call: ${name}`);
    });
    const asked: bigint[] = [];
    const shakeOf = (async (_client: unknown, _signals: unknown, _core: unknown, handId: bigint) => {
      asked.push(handId);
      return { to: SIGNALS, data: "0x" };
    }) as never;
    const calls = new Map();
    const first = await readWaiting(client, PLACE, ACCOUNT, [2n, 4n], { shakeOf, calls });
    expect(first.shake.map(({ handId }) => handId)).toEqual([2n, 3n, 1n]);
    expect(asked).toEqual([2n, 3n, 1n]);
    const held = seen.reads.filter(({ name }) => name === "shakeMinted");
    expect(held).toHaveLength(3);
    asked.length = 0;
    const second = await readWaiting(client, PLACE, ACCOUNT, [2n, 4n], { shakeOf, calls });
    expect(second.shake.map(({ handId }) => handId)).toEqual([2n, 3n, 1n]);
    expect(asked).toEqual([]);
    signalsDown = true;
    const third = await readWaiting(client, PLACE, ACCOUNT, [2n, 4n], { shakeOf, calls });
    expect(third.shake).toEqual([]);
  });

  test("Hands whose route failed twice stand behind the rest, so a few a node cannot serve never hold the look", async () => {
    const { client } = node((name) => {
      if (name === "handsCount") return 12n;
      if (name === "hands") return handOf(OTHER);
      if (name === "thanks") return [THANKED, ZERO];
      if (name === "shakeMinted") return false;
      throw new Error(`unexpected call: ${name}`);
    });
    const asked: bigint[] = [];
    // The eight newest can never be read here; Hand 1 names the account.
    const shakeOf = (async (_client: unknown, _signals: unknown, _core: unknown, handId: bigint) => {
      asked.push(handId);
      if (handId >= 5n) throw new Error("no answer");
      return handId === 1n ? { to: SIGNALS, data: "0x" } : undefined;
    }) as never;
    const ways = { never: new Set<bigint>(), failed: new Map<bigint, number>(), shakeOf };
    for (let look = 0; look < 2; look++) expect((await readWaiting(client, PLACE, ACCOUNT, [], ways)).shake).toEqual([]);
    expect(asked).toEqual([12n, 11n, 10n, 9n, 8n, 7n, 6n, 5n, 12n, 11n, 10n, 9n, 8n, 7n, 6n, 5n]);
    asked.length = 0;
    const third = await readWaiting(client, PLACE, ACCOUNT, [], ways);
    expect(asked.slice(0, 4)).toEqual([4n, 3n, 2n, 1n]);
    expect(third.shake.map(({ handId }) => handId)).toEqual([1n]);
  });

  test("with no forwarder configured the chain's own Multicall3 takes the reads, 200 a request with a Hand's two reads in one, and a closed Hand with no thank read so is never asked of again", async () => {
    const requests: number[] = [];
    const { client, seen } = node((name, args) => {
      if (name === "handsCount") return 150n;
      if (name === "hands") return handOf(OTHER);
      // Hand 150 went back to its raiser.
      if (name === "thanks") return [args[0] === 150n ? ZERO : THANKED, ZERO];
      if (name === "shakeMinted") return true;
      throw new Error(`unexpected call: ${name}`);
    });
    const views = (client as unknown as { readContract: (one: unknown) => Promise<unknown> }).readContract;
    Object.assign(client, {
      chain: { id: 1, contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } } },
      async multicall({ contracts, multicallAddress }: { contracts: unknown[]; multicallAddress: Address }) {
        expect(multicallAddress).toBe("0xcA11bde05977b3631167028862bE2a173976CA11");
        requests.push(contracts.length);
        return Promise.all(contracts.map((one) => views(one)));
      },
    });
    const never = new Set<bigint>();
    await readWaiting(client, PLACE, ACCOUNT, [], { never });
    // 300 reads of Core in two requests, then Signals for the 149 thanked Hands in one.
    expect(requests).toEqual([200, 100, 149]);
    expect(never.has(150n)).toBe(true);
    expect(never.size).toBe(150);
    expect(seen.reads.filter(({ name }) => name === "thanks")).toHaveLength(150);
  });
});

describe("a 🤝 on a Hand older than those every look reads", () => {
  test("is offered all the same where this device passed it on: that Hand is read by its number in the same way", async () => {
    const { client, seen } = node((name, args) => {
      if (name === "handsCount") return 20_002n;
      if (name === "hands") return handOf(OTHER);
      // Only Hand 1, the oldest, was thanked.
      if (name === "thanks") return [args[0] === 1n ? THANKED : ZERO, ZERO];
      if (name === "shakeMinted") return false;
      throw new Error(`unexpected call: ${name}`);
    });
    const shakeOf = (async () => ({ to: SIGNALS, data: "0x" })) as never;
    const waiting = await readWaiting(client, PLACE, ACCOUNT, [1n], { shakeOf });
    expect(waiting.shake.map(({ handId }) => handId)).toEqual([1n]);
    // Hand 2 is neither in the window nor passed on: it is not read.
    expect(seen.reads.filter(({ name }) => name === "hands")).toHaveLength(20_001);
  });
});

describe("the 🙏 one look finds", () => {
  test("of the thanked Hands the account raised, those that record nobody as having asked; a list that names an author is read once, a read that failed is asked again", async () => {
    const { client, seen } = node((name, args) => {
      if (name === "handsCount") return 6n;
      // Hands 1 to 5 are the account's own; 6 somebody else's.
      if (name === "hands") return handOf((args[0] as bigint) <= 5n ? ACCOUNT : OTHER);
      if (name === "raiseMinted") return true;
      // Hand 5 was never thanked.
      if (name === "thanks") return [args[0] === 5n ? ZERO : THANKED, ZERO];
      // Hand 1 records somebody already.
      if (name === "minted") return [args[0] === 1n ? ACCOUNT : "0x0000000000000000000000000000000000000000", false];
      throw new Error(`unexpected call: ${name}`);
    });
    const asked: bigint[] = [];
    let down = true;
    const thankOf = (async (_client: unknown, _signals: unknown, _core: unknown, handId: bigint, thanked: Hex) => {
      asked.push(handId);
      expect(thanked).toBe(THANKED);
      if (handId === 2n) return null;
      if (handId === 3n && down) throw new Error("no answer");
      return { to: SIGNALS, data: "0x" };
    }) as never;
    const never = new Set<bigint>();
    const first = await readWaiting(client, PLACE, ACCOUNT, [], { never, thankOf });
    expect(first.thank.map(({ handId }) => handId)).toEqual([4n]);
    expect(asked).toEqual([2n, 3n, 4n]);
    expect([...never]).toEqual([2n]);
    // Signals is asked only of the thanked ones.
    expect(seen.reads.filter(({ name }) => name === "minted")).toHaveLength(4);
    down = false;
    asked.length = 0;
    const second = await readWaiting(client, PLACE, ACCOUNT, [], { never, thankOf });
    expect(second.thank.map(({ handId }) => handId)).toEqual([3n, 4n]);
    expect(asked).toEqual([3n, 4n]);
  });

  test("looked for again alone, it reads no Hand of Core: only Signals' record of who asked, over the thanked Hands the last look kept", async () => {
    const { client, seen } = node((name, args) => {
      if (name === "handsCount") return 3n;
      if (name === "hands") return handOf(ACCOUNT);
      if (name === "raiseMinted") return true;
      if (name === "thanks") return [THANKED, ZERO];
      if (name === "minted") return ["0x0000000000000000000000000000000000000000", false];
      throw new Error(`unexpected call: ${name}`);
    });
    // Hand 2's list is not here at first; then a record or an answer brings it.
    let here = false;
    const thankOf = (async (_client: unknown, _signals: unknown, _core: unknown, handId: bigint) => (handId === 2n && !here ? undefined : { to: SIGNALS, data: "0x" })) as never;
    const ways = { never: new Set<bigint>(), own: [] as { handId: bigint; thanked: Hex }[], listless: new Set<bigint>(), thankOf };
    const first = await readWaiting(client, PLACE, ACCOUNT, [], ways);
    expect(first.thank.map(({ handId }) => handId)).toEqual([1n, 3n]);
    expect(ways.own.map(({ handId }) => handId)).toEqual([1n, 2n, 3n]);
    expect([...ways.listless]).toEqual([2n]);
    here = true;
    seen.reads.length = 0;
    const again = await readThanks(client, PLACE, ways.own, ways);
    expect(again.map(({ handId }) => handId)).toEqual([1n, 2n, 3n]);
    expect(seen.reads.map(({ name }) => name)).toEqual(["minted", "minted", "minted"]);
    expect(ways.listless.size).toBe(0);
  });

  test("a Hand with data waits for its whole list from this device, checked against its dataHash, before any log is read; a list that names an author is never offered", async () => {
    const statements = [
      { name: "title", value: textValue("Who repairs old accordions?") },
      { name: "inbox", value: `0x${"22".repeat(32)}` as Hex },
    ];
    const dataHash = dataHashOf(statements);
    const list = signalsListOf(statements);
    const { client, seen } = node((name) => {
      if (name === "hands") return handOf(ACCOUNT, dataHash);
      throw new Error(`unexpected call: ${name}`);
    });
    // No list here, or one of another Hand: not now, and the blocks of the thank were not looked for.
    expect(await thankCallOf(client, SIGNALS, CORE, 7n, THANKED)).toBeUndefined();
    expect(await thankCallOf(client, SIGNALS, CORE, 7n, THANKED, async () => undefined)).toBeUndefined();
    expect(await thankCallOf(client, SIGNALS, CORE, 7n, THANKED, async () => signalsListOf(statements.slice(0, 1)))).toBeUndefined();
    expect(seen.reads.map(({ name }) => name)).toEqual(["hands", "hands", "hands"]);
    // The right list goes on to the thank's blocks; this node has none, so nothing is offered.
    await expect(thankCallOf(client, SIGNALS, CORE, 7n, THANKED, async () => list)).rejects.toThrow("was not read");
    expect(seen.reads.some(({ name }) => name === "getBlock")).toBe(true);
    // An author named: only the author's own mint records anybody, never from here.
    const authored = [...statements, { name: "author", value: `0x${"00".repeat(12)}${OTHER.slice(2).toLowerCase()}` as Hex }];
    const { client: other } = node((name) => {
      if (name === "hands") return handOf(ACCOUNT, dataHashOf(authored));
      throw new Error(`unexpected call: ${name}`);
    });
    expect(await thankCallOf(other, SIGNALS, CORE, 7n, THANKED, async () => signalsListOf(authored))).toBeNull();
  });

  test("a Hand without data needs no list: it goes on to the blocks of the thank with none from this device", async () => {
    const { client, seen } = node((name) => {
      if (name === "hands") return handOf(ACCOUNT, ZERO);
      throw new Error(`unexpected call: ${name}`);
    });
    await expect(thankCallOf(client, SIGNALS, CORE, 7n, THANKED)).rejects.toThrow("was not read");
    expect(seen.reads.some(({ name }) => name === "getBlock")).toBe(true);
  });

  test("a list holds only as Signals hashes it: sorted, each name once, a value for each", () => {
    const statements = [
      { name: "title", value: textValue("Who can water my plants?") },
      { name: "content", value: textValue("Two weeks in May.") },
    ];
    const dataHash = dataHashOf(statements);
    const list = signalsListOf(statements);
    expect(holdsList(dataHash, list)).toBe(true);
    expect(holdsList(dataHash, { names: [...list.names].reverse(), values: [...list.values].reverse() })).toBe(false);
    expect(holdsList(dataHash, { names: list.names, values: list.values.slice(1) })).toBe(false);
    expect(holdsList(dataHash, { names: [list.names[0]!, list.names[0]!], values: [list.values[0]!, list.values[0]!] })).toBe(false);
    expect(holdsList(dataHashOf([{ name: "title", value: nameOf("other") }]), list)).toBe(false);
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
