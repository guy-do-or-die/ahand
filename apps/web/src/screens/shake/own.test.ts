import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { zeroAddress, type Address } from "viem";

const example = readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const { answersFrom, madeHere, passedSince } = await import("./own");
type CameBy = import("./own").CameBy;

/** An address made of one digit. */
const at = (digit: string) => `0x${digit.repeat(40)}` as Address;
const [ME, OTHER] = [at("a"), at("b")];
/** A route by the keys it went to, each with the address its pass named. */
const route = (...passes: [key: string, payee?: Address][]) => ({ signedShakes: passes.map(([key, payee = zeroAddress]) => ({ shake: { nextKey: at(key), payee } })) }) as never;
const ours = (...keys: string[]) => keys.map((key) => ({ key: at(key) }));

describe("a link made on this device, opened on it again", () => {
  test("it is known by the key its last pass went to, and only by the last", () => {
    const passes = [{ key: at("2"), from: "/AAAAAAAAAAAA" }];
    expect(madeHere(route(["1"], ["2"]), passes)?.from).toBe("/AAAAAAAAAAAA");
    // Somebody passed the person's link on: that one is not theirs, and their place on it stays.
    expect(madeHere(route(["1"], ["2"], ["3"]), passes)).toBeUndefined();
    expect(madeHere(route(), passes)).toBeUndefined();
  });

  test("only passes made here, on the very same route, are left out", () => {
    expect(passedSince(route(["1", OTHER], ["2", ME]), route(["1", OTHER]), ours("2"))).toEqual([ME]);
    expect(passedSince(route(["2"]), route(), ours("2"))).toEqual([]);
    expect(passedSince(route(["1"], ["2", ME], ["3", ME]), route(["1"]), ours("2", "3"))).toEqual([ME, ME]);
    // Another person's pass between, another route, or nothing passed since.
    expect(passedSince(route(["1", OTHER], ["2", ME]), route(), ours("2"))).toBeUndefined();
    expect(passedSince(route(["1"], ["2"]), route(["4"]), ours("2"))).toBeUndefined();
    expect(passedSince(route(["1"]), route(["1"]), ours("1"))).toBeUndefined();
  });

  test("a pass that named somebody else keeps its place, whoever answers", () => {
    const before = (...named: Address[]) => ({ opened: {}, named }) as unknown as CameBy;
    expect(answersFrom(before(), undefined)).toBe(true);
    expect(answersFrom(before(ME), ME)).toBe(true);
    expect(answersFrom(before(ME), undefined)).toBe(false);
    expect(answersFrom(before(ME), OTHER)).toBe(false);
    expect(answersFrom(before(ME, OTHER), ME)).toBe(false);
    expect(answersFrom(undefined, ME)).toBe(false);
  });
});
