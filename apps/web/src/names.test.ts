import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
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

const { askNames, nameFits, nameOrder, namesIn, pickName } = await import("./names");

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
