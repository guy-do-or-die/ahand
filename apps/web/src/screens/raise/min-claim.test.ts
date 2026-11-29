import { describe, expect, test } from "bun:test";

import { minClaimLine } from "./min-claim";

const USD = 1_000_000n;

describe("the line under the helper's minimum", () => {
  test("no reward chosen: the rule in words", () => {
    expect(minClaimLine(undefined, 7_000)).toEqual({ id: "raise.fine.minClaimWhy" });
    expect(minClaimLine(0n, 7_000)).toEqual({ id: "raise.fine.minClaimWhy" });
  });

  test("70% of $20: at least $14 to the helper, up to $6 for those who pass it on", () => {
    expect(minClaimLine(20n * USD, 7_000)).toEqual({ id: "raise.fine.minClaimMoney", helper: 14n * USD, rest: 6n * USD });
  });

  test("the helper's least is rounded down, as Core pays it, and the rest is all the route can keep", () => {
    const line = minClaimLine(3n, 7_000);
    expect(line).toEqual({ id: "raise.fine.minClaimMoney", helper: 2n, rest: 1n });
  });

  test("at the whole reward nobody who passes it on can keep a share", () => {
    expect(minClaimLine(20n * USD, 10_000)).toEqual({ id: "raise.fine.minClaimAll", helper: 20n * USD });
  });

  test("at half, the first to pass it on may keep the other half", () => {
    expect(minClaimLine(20n * USD, 5_000)).toEqual({ id: "raise.fine.minClaimHalf", helper: 10n * USD, rest: 10n * USD });
  });

  test("a minimum of zero is zero, not the default", () => {
    expect(minClaimLine(20n * USD, 0)).toEqual({ id: "raise.fine.minClaimHalf", helper: 0n, rest: 20n * USD });
  });
});
