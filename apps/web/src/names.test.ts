import { plugin } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The names read for accounts (names.ts): whose they are, which stands first, and what is refused. */

const example = readFileSync(join(import.meta.dir, "config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { askNames, initNames, keepOwnName, nameFits, nameOrder, namesAsked, namesIn, namesOf, namesSaved, ownNameKept, pickName, setNamesAsked } = await import("./names");
const { nameLabel, nameOnScreen } = await import("./default-name");

const MILA = "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955";
const RAVI = "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f";
const OTHER = "0x00000000000000000000000000000000000000aa";
const entry = (platform: string, identity: string, account: string, address = account) => ({ platform, identity, address: address.toLowerCase(), aliases: [`${platform},${identity}`, `${platform},${account.toLowerCase()}`] });

describe("whose a name is", () => {
  test("each account gets the names the index gives for that very address", async () => {
    const found = await namesIn([entry("farcaster", "mila", MILA), entry("ens", "mila.eth", MILA), entry("basenames", "ravi.base.eth", RAVI)], [MILA, RAVI]);
    expect(found.get(MILA.toLowerCase())).toEqual({ farcaster: "mila", ens: "mila.eth" });
    expect(found.get(RAVI.toLowerCase())).toEqual({ basenames: "ravi.base.eth" });
  });

  test("a Farcaster account is found by any address it verified; a chain's name only by the address it leads to", async () => {
    expect((await namesIn([entry("farcaster", "mila", MILA, OTHER)], [MILA])).get(MILA.toLowerCase())).toEqual({ farcaster: "mila" });
    expect((await namesIn([entry("ens", "mila.eth", MILA, OTHER)], [MILA])).size).toBe(0);
  });

  test("a Farcaster account's number comes from its aliases, and stands with its name when that name is the one picked", async () => {
    const mila = { ...entry("farcaster", "mila", MILA), aliases: [...entry("farcaster", "mila", MILA).aliases, "farcaster,#123456789"] };
    const found = await namesIn([mila, entry("ens", "mila.eth", MILA)], [MILA]);
    expect(found.get(MILA.toLowerCase())).toEqual({ farcaster: "mila", ens: "mila.eth", farcasterFid: 123456789 });
    expect(pickName(found.get(MILA.toLowerCase()), ["farcaster", "ens"])).toEqual({ name: "@mila", source: "farcaster", fid: 123456789 });
    expect(pickName(found.get(MILA.toLowerCase()), ["ens", "farcaster"])).toEqual({ name: "mila.eth", source: "ens" });
    // Anything else among the aliases is no number.
    const odd = { ...entry("farcaster", "mila", MILA), aliases: [...entry("farcaster", "mila", MILA).aliases, "farcaster,#5x", "ens,#7"] };
    expect((await namesIn([odd], [MILA])).get(MILA.toLowerCase())).toEqual({ farcaster: "mila" });
    // A later Farcaster name without a number does not keep an earlier one's.
    const later = entry("farcaster", "milo", MILA);
    expect((await namesIn([mila, later], [MILA])).get(MILA.toLowerCase())).toEqual({ farcaster: "milo" });
  });

  test("a name of an address nobody asked about is dropped, and so is anything that is not a list of names", async () => {
    expect((await namesIn([entry("ens", "mila.eth", OTHER)], [MILA])).size).toBe(0);
    for (const answer of [undefined, null, {}, "x", [null], [{ platform: "ens" }], [{ platform: "lens", identity: "mila", aliases: [] }]]) expect((await namesIn(answer, [MILA])).size, JSON.stringify(answer)).toBe(0);
  });
});

describe("which name stands", () => {
  const both = { farcaster: "mila", ens: "mila.eth", basenames: "mila.base.eth" };
  test("inside a Farcaster client the Farcaster name, then ENS, then the Basename", () => {
    expect(pickName(both, nameOrder(true))).toEqual({ name: "@mila", source: "farcaster" });
    expect(pickName({ ens: "mila.eth", basenames: "mila.base.eth" }, nameOrder(true))).toEqual({ name: "mila.eth", source: "ens" });
  });
  test("elsewhere ENS, then the Basename, then Farcaster", () => {
    expect(pickName(both, nameOrder(false))).toEqual({ name: "mila.eth", source: "ens" });
    expect(pickName({ farcaster: "mila" }, nameOrder(false))).toEqual({ name: "@mila", source: "farcaster" });
  });
  test("an account no one named has no name", () => {
    expect(pickName({}, nameOrder(true))).toBeUndefined();
    expect(pickName(undefined, nameOrder(false))).toBeUndefined();
  });
});

describe("an account nobody named", () => {
  const found = new Map([[MILA.toLowerCase(), { name: "mila.eth", source: "ens" as const }]]);
  test("goes by the default name of its address, once the index has answered and not before", () => {
    expect(namesOf([], found)).toEqual(found);
    const names = namesOf([MILA, RAVI], found);
    expect(names.get(MILA.toLowerCase())).toEqual({ name: "mila.eth", source: "ens" });
    expect(names.get(RAVI.toLowerCase())).toEqual({ name: nameOnScreen(nameLabel(RAVI)), source: "address" });
  });
  test("is \"another\" where an earlier account on the route has the same default name, and only then", () => {
    // The first two counted addresses that fall on one name.
    const seen = new Map<string, `0x${string}`>();
    let pair: [`0x${string}`, `0x${string}`] | undefined;
    for (let n = 1; !pair; n++) {
      const account = `0x${n.toString(16).padStart(40, "0")}` as const;
      const before = seen.get(nameLabel(account));
      if (before) pair = [before, account];
      seen.set(nameLabel(account), account);
    }
    const names = namesOf(pair, new Map());
    expect(names.get(pair[0])!.another).toBeUndefined();
    expect(names.get(pair[1])).toEqual({ name: names.get(pair[0])!.name, source: "address", another: true });
    // The earlier one is known by another name: nobody on the route shares the default name then.
    expect(namesOf(pair, new Map([[pair[0] as string, { name: "@ann", source: "farcaster" as const }]])).get(pair[1])!.another).toBeUndefined();
  });
});

test("a name that could pass for another or break the line is refused", async () => {
  for (const [name, source] of [["mila.eth", "ens"], ["sub.mila.eth", "ens"], ["мила.eth", "ens"], ["mila.base.eth", "basenames"], ["mila", "farcaster"], ["mila.eth", "farcaster"]] as const) expect(await nameFits(name, source), name).toBe(true);
  for (const [name, source] of [["", "ens"], ["mila", "ens"], ["Mila.eth", "ens"], ["mi la.eth", "ens"], ["mi​la.eth", "ens"], ["mіla.eth", "ens"], ["mila.eth‮", "ens"], [`${"a".repeat(70)}.eth`, "ens"], ["mila.eth", "basenames"], ["Mila", "farcaster"], ["@mila", "farcaster"], ["mila\n", "farcaster"]] as const) expect(await nameFits(name, source), JSON.stringify(name)).toBe(false);
});

test("the index is asked once for every source of each account, with nothing about the reader", async () => {
  const calls: { url: string; init?: RequestInit | undefined }[] = [];
  const fetcher = (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return Response.json([entry("ens", "mila.eth", MILA)]);
  }) as unknown as typeof fetch;
  expect((await askNames("https://names.example", [MILA, RAVI], fetcher)).get(MILA.toLowerCase())).toEqual({ ens: "mila.eth" });
  expect(calls).toHaveLength(1);
  const ids = JSON.parse(decodeURIComponent(calls[0]!.url.replace("https://names.example/ns/batch/", "")));
  expect(ids).toEqual([MILA, RAVI].flatMap((account) => ["farcaster", "ens", "basenames"].map((source) => `${source},${account.toLowerCase()}`)));
  expect(calls[0]!.init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
});

describe("names off, and the viewer's own name kept", () => {
  const kept = { address: MILA.toLowerCase(), name: "mila.eth", source: "ens" as const };
  // A build with an index of names: in one without, a kept name is never taken (below).
  beforeAll(async () => {
    const { config } = await import("./config");
    (config as { names?: { resolver: string } }).names = { resolver: "https://names.example" };
  });
  afterAll(async () => {
    const { config } = await import("./config");
    delete (config as { names?: unknown }).names;
  });

  test("names are asked unless this device turned them off; the own name kept stands for its account only", () => {
    initNames({});
    expect(namesAsked()).toBe(true);
    expect(ownNameKept(MILA)).toBeUndefined();
    initNames({ ownName: kept });
    expect(ownNameKept(MILA)).toEqual({ name: "mila.eth", source: "ens" });
    expect(ownNameKept(RAVI)).toBeUndefined();
    expect(ownNameKept(undefined)).toBeUndefined();
    // Names off: the kept one does not stand, whatever storage holds.
    initNames({ namesOff: true, ownName: kept });
    expect(namesAsked()).toBe(false);
    expect(ownNameKept(MILA)).toBeUndefined();
  });

  test("a kept own name this build would not show is dropped", () => {
    const odd = [
      { ...kept, address: MILA },
      { ...kept, address: "0x12" },
      { ...kept, source: "lens" },
      { ...kept, name: "" },
      { ...kept, name: "x".repeat(65) },
      { ...kept, source: "farcaster", name: "mila" },
      { ...kept, source: "farcaster", name: "@Mila\u202e" },
      { ...kept, source: "basenames", name: "mila.eth" },
      { ...kept, name: "mi\u0430la.eth" },
      { ...kept, name: "Mila.eth" },
      "mila.eth",
      null,
    ];
    for (const ownName of odd) {
      initNames({ ownName } as never);
      expect(ownNameKept(MILA), JSON.stringify(ownName)).toBeUndefined();
    }
    initNames({ ownName: { address: MILA.toLowerCase(), name: "@mila", source: "farcaster" } });
    expect(ownNameKept(MILA)).toEqual({ name: "@mila", source: "farcaster" });
  });

  test("a build without an index of names takes no kept name, and a log out forgets it", async () => {
    const { config } = await import("./config");
    const { forgetOwnName } = await import("./names");
    const index = config.names;
    delete (config as { names?: unknown }).names;
    initNames({ ownName: kept });
    expect(ownNameKept(MILA)).toBeUndefined();
    (config as { names?: unknown }).names = index;
    initNames({ ownName: kept });
    expect(ownNameKept(MILA)).toEqual({ name: "mila.eth", source: "ens" });
    forgetOwnName();
    expect(ownNameKept(MILA)).toBeUndefined();
    await namesSaved();
  });

  test("a late answer of storage only ever turns names off, and not after the person chose", async () => {
    let answer!: (prefs: { namesOff?: true }) => void;
    initNames({}, new Promise((resolve) => (answer = resolve)));
    expect(namesAsked()).toBe(true);
    answer({ namesOff: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(namesAsked()).toBe(false);
    initNames({ namesOff: true }, Promise.resolve({}));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(namesAsked()).toBe(false);
    initNames({}, new Promise((resolve) => (answer = resolve)));
    setNamesAsked(true);
    answer({ namesOff: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(namesAsked()).toBe(true);
    await namesSaved();
  });

  test("turning names off forgets the own name kept; nothing is kept from an index not asked", async () => {
    initNames({ ownName: kept });
    setNamesAsked(false);
    expect(namesAsked()).toBe(false);
    expect(ownNameKept(MILA)).toBeUndefined();
    // The index never answered for this account in this tab: there is nothing to keep.
    setNamesAsked(true);
    keepOwnName(MILA, false);
    expect(ownNameKept(MILA)).toBeUndefined();
    await namesSaved();
  });
});
