import { describe, expect, test } from "bun:test";
import { dataHashOf, describeHand, signalsListOf } from "@ahand/sdk";

import { baresTitle, countAfter, countedAfterOf, onGiverTakes, onRaiserTakes } from "./model";

describe("whether recording the thank puts the bare hash of the title on the chain", () => {
  test("only an unlisted hand's list does: a public one hides nothing, and a hidden one's names no title", () => {
    const bares = (mode: "public" | "unlisted" | "hidden") => {
      const { dataHash, publicPart, linkPart } = describeHand({ mode, title: "Who can lend a ladder?", content: "For one afternoon." });
      const root = [...(publicPart?.statements ?? []), ...(linkPart?.statements ?? [])].find((list) => dataHashOf(list) === dataHash);
      return baresTitle(signalsListOf(root!));
    };
    expect([bares("public"), bares("unlisted"), bares("hidden")]).toEqual([false, true, false]);
  });
});

describe("what a 👎 leaves", () => {
  test("under a dollar it is counted and their 👎 does not grow; the next one shows at a whole dollar", () => {
    expect(countAfter(0n, 50_000n)).toEqual({ before: 0n, after: 0n, sum: 50_000n, next: 1_000_000n });
  });

  test("it grows when the sum reaches the next whole square", () => {
    expect(countAfter(950_000n, 50_000n)).toEqual({ before: 0n, after: 1n, sum: 1_000_000n, next: 4_000_000n });
    expect(countAfter(1_000_000n, 2_000_000n)).toEqual({ before: 1n, after: 1n, sum: 3_000_000n, next: 4_000_000n });
  });
});

describe("what a 👎 takes is paid in the token's units and counted in millionths of a whole token", () => {
  const nothing = { amount: 0n, weight: 0n };

  test("in a measure of six decimals the two are one number", () => {
    expect(onGiverTakes(25_000_000n, 6)).toEqual({ amount: 250_000n, weight: 250_000n });
    expect(onRaiserTakes(25_000_000n, 50_000_000n, 400_000n, 6)).toEqual({ price: { amount: 250_000n, weight: 250_000n }, takes: { amount: 100_000n, weight: 100_000n }, room: { amount: 100_000n, weight: 100_000n } });
  });

  test("in a measure of eighteen the weight is what is counted, and what is paid is rounded down to it", () => {
    const token = 10n ** 18n;
    // 1 % of 25 tokens is a quarter of one: 250 000 millionths, not 250 000 000 000 000 000.
    expect(onGiverTakes(25n * token, 18)).toEqual({ amount: token / 4n, weight: 250_000n });
    expect(onGiverTakes(25n * token + 99n, 18)).toEqual({ amount: token / 4n, weight: 250_000n });
    // Less than a millionth of a token weighs nothing, and Signals refuses it.
    expect(onGiverTakes(10n ** 14n - 1n, 18)).toEqual(nothing);
    const onRaiser = onRaiserTakes(25n * token, 50n * token, (4n * token) / 10n, 18);
    expect(onRaiser.takes).toEqual({ amount: token / 10n, weight: 100_000n });
    expect(onRaiserTakes(25n * token, 50n * token, token / 2n - 1n, 18)).toMatchObject({ takes: nothing, room: nothing });
  });

  test("a counted sum pays by the weight, in a measure of any decimals", () => {
    // $2 counted pays for a 👎 of a quarter of a token of eighteen decimals.
    expect(countedAfterOf(2_000_000n, onGiverTakes(25n * 10n ** 18n, 18).weight)).toBe(1_750_000n);
    expect(countedAfterOf(2_000_000n, onGiverTakes(25_000_000n, 6).weight)).toBe(1_750_000n);
    expect(countedAfterOf(250_000n, 250_000n)).toBe(0n);
    expect(countedAfterOf(249_999n, 250_000n)).toBeUndefined();
    expect(countedAfterOf(2_000_000n, 0n)).toBeUndefined();
  });
});
