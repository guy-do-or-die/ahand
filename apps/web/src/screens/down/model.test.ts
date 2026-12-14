import { describe, expect, test } from "bun:test";
import { dataHashOf, describeHand, signalsListOf } from "@ahand/sdk";

import { baresTitle, countAfter } from "./model";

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
