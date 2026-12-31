/**
 * When a trouble rings at the pace GitHub really keeps: a week of the looks it started, played back
 * with a trouble that begins at any time of it.
 */
import { describe, expect, test } from "bun:test";

import type { Found } from "../found.ts";
import { AGAIN_AFTER, LASTS, LOOKS, NO_SPARE, RARE, READING_LOOKS, looksOf } from "../marks.ts";
import { emptyMemory, type Memory } from "../memory.ts";
import { tellLook } from "../watch.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** When each look at the site began from 24 to 30 December 2026, in UTC (`gh run list --workflow watch.yml`, the job `look`). GitHub was asked for one every quarter of an hour. */
const WEEK = [
  "12-24T00:57", "12-24T07:21", "12-24T14:58", "12-24T20:35", "12-25T00:45", "12-25T07:07", "12-25T14:56",
  "12-25T20:30", "12-26T00:31", "12-26T06:35", "12-26T13:44", "12-26T18:29", "12-26T22:22", "12-27T01:53",
  "12-27T08:42", "12-27T15:44", "12-27T20:13", "12-28T00:03", "12-28T06:09", "12-28T16:58", "12-29T01:01",
  "12-29T08:13", "12-29T16:38", "12-29T22:29", "12-30T02:58", "12-30T10:35", "12-30T18:01", "12-30T23:31",
].map((at) => Date.parse(`2026-${at}:00Z`));
/** The same days as they were asked for. */
const ASKED = Array.from({ length: 4 * 24 }, (_, i) => WEEK[0]! + i * 15 * MINUTE);

/** Whether the check fails at a moment. */
type Fails = (at: number) => boolean;
const between = (from: number, to = Infinity): Fails => (at) => at >= from && at < to;

/** The moments `check` rings and is over, when it fails as `fails` says and is looked at at `looks`. */
async function play(check: string, fails: Fails, looks: readonly number[], options: { memory?: Memory; more?: Partial<Found> } = {}): Promise<{ rings: number[]; over: number[] }> {
  const memory = options.memory ?? emptyMemory();
  const told = { rings: [] as number[], over: [] as number[] };
  for (const look of looks) {
    let at = look;
    const see = (): Found => ({ check, what: "it holds", holds: !fails(at), ...options.more });
    await tellLook([see()], memory, undefined, {
      site: "main",
      print: (text) => void (text.startsWith("RINGS") ? told.rings.push(at) : text.startsWith("OVER") && told.over.push(at)),
      now: () => new Date(at).toISOString(),
      again: async () => ((at += AGAIN_AFTER * 1_000), [see()]),
      pauseMs: 0,
    });
  }
  return told;
}

/** Hours from a trouble's beginning to its ring, shortest first, for one that begins at any quarter of an hour of the week but its last two days, and stays. */
async function delays(check: string): Promise<number[]> {
  const hours: number[] = [];
  for (let from = WEEK[0]! + MINUTE; from < WEEK.at(-1)! - 48 * HOUR; from += 15 * MINUTE) {
    const { rings } = await play(check, between(from), WEEK);
    expect(rings, `${check} rings once`).toHaveLength(1);
    hours.push((rings[0]! - from) / HOUR);
  }
  return hours.sort((a, b) => a - b);
}
/** The middle one and the longest, in whole hours: what docs/watch.md says of the pace. */
const usual = (sorted: readonly number[]) => [sorted[Math.floor(sorted.length / 2)]!, sorted.at(-1)!].map(Math.round);

const ALONE = [...NO_SPARE];
const ONE_OF_SEVERAL = ["relay:a.example", "rpc:a.example", "site-seen", "core-payees"];
const NEXT_LOOK = [...ONE_OF_SEVERAL, "site-commit", "gas-paymaster", "chain-nodes", "chain-fresh"];

describe("the week as GitHub kept it", () => {
  test("its looks stood three to eleven hours apart, six on average", () => {
    const gaps = WEEK.slice(1).map((at, i) => (at - WEEK[i]!) / HOUR);
    expect(WEEK).toHaveLength(28);
    expect([Math.min(...gaps), Math.max(...gaps), gaps.reduce((a, b) => a + b) / gaps.length].map((hours) => Math.round(hours * 10) / 10)).toEqual([3.5, 10.8, 6.2]);
  });

  test("what the app has one of rings at the first look that sees it, minutes later than money", async () => {
    const money = await delays("core-balance");
    expect(usual(money)).toEqual([3, 11]);
    for (const check of ALONE) expect(await delays(check), check).toEqual(money.map((hours) => expect.closeTo(hours + AGAIN_AFTER / 3_600, 5)));
  });

  test("what has others beside it rings at the second look, within a day at the worst", async () => {
    for (const check of NEXT_LOOK) expect(usual(await delays(check)), check).toEqual([9, 19]);
  });

  test("while old thanks are still being read, core-payees waits for its looks and not for the time", async () => {
    const { rings } = await play("core-payees", between(WEEK[0]!), WEEK, { more: { looks: READING_LOOKS } });
    expect(rings).toEqual([WEEK[READING_LOOKS - 1]!]);
  });

  test("one hiccup never rings, whichever look it falls on: gone within the pause for what is alone, gone by the next look for the rest", async () => {
    for (const looks of [WEEK, ASKED]) {
      for (const look of looks) {
        for (const check of ALONE) expect((await play(check, between(look - MINUTE, look + MINUTE), looks)).rings, check).toEqual([]);
        for (const check of NEXT_LOOK) expect((await play(check, between(look - MINUTE, look + 10 * MINUTE), looks)).rings, check).toEqual([]);
      }
    }
  });

  test("a trouble rings once and its end is told once", async () => {
    for (const check of [...ALONE, ...NEXT_LOOK]) {
      const told = await play(check, between(WEEK[2]!, WEEK[12]!), WEEK);
      expect([told.rings.length, told.over], check).toEqual([1, [WEEK[13]!]]);
    }
  });
});

describe("a look every quarter of an hour", () => {
  test("rings as it did: a service at the second look and with no second look in the run, a relay at the eighth", async () => {
    expect(RARE * MINUTE).toBeGreaterThan(ASKED[1]! - ASKED[0]!);
    const first = async (check: string) => (await play(check, between(ASKED[10]!), ASKED)).rings.map((at) => ASKED.indexOf(at) - 10 + 1);
    for (const check of [...ALONE, "rpc:a.example", "site-commit", "chain-nodes"]) expect(await first(check), check).toEqual([2]);
    for (const check of ["relay:a.example", "site-seen", "core-payees"]) expect(await first(check), check).toEqual([8]);
  });
});

describe("a memory kept before looks were timed", () => {
  test("is carried on from: its trouble rings when its time has passed, and one that rang does not ring again", async () => {
    const since = new Date(WEEK[0]! - 6 * HOUR).toISOString();
    const kept = (check: string, more: object): Memory => ({ version: 1, flows: [], troubles: { [check]: { since, bad: 1, good: 0, rung: false, marks: {}, ...more } } });
    expect((await play("relay:a.example", () => true, WEEK, { memory: kept("relay:a.example", {}) })).rings).toEqual([WEEK[0]!]);
    expect((await play("privy", () => true, WEEK, { memory: kept("privy", { rung: true, bad: 2 }) })).rings).toEqual([]);
  });

  test("a time that cannot be read holds no ring back", async () => {
    const memory: Memory = { ...emptyMemory(), at: "?", troubles: { "relay:a.example": { since: "?", bad: 1, good: 0, rung: false, marks: {} } } };
    expect((await play("relay:a.example", () => true, WEEK.slice(0, 1), { memory })).rings).toHaveLength(1);
  });
});

test("no check is both told at its first look and looked at once more, and only what waits for a second look waits for time", () => {
  for (const check of NO_SPARE) expect(looksOf(check), check).toBe(2);
  for (const check of Object.keys(LASTS)) expect([looksOf(check), NO_SPARE.has(check)], check).toEqual([2, false]);
  expect(Object.values(LOOKS)).not.toContain(2);
});
