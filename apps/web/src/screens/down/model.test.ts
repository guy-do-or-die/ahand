import { describe, expect, test } from "bun:test";

import { countAfter } from "./model";

describe("what a 👎 leaves", () => {
  test("under a dollar it is counted and their 👎 does not grow; the next one shows at a whole dollar", () => {
    expect(countAfter(0n, 50_000n)).toEqual({ before: 0n, after: 0n, sum: 50_000n, next: 1_000_000n });
  });

  test("it grows when the sum reaches the next whole square", () => {
    expect(countAfter(950_000n, 50_000n)).toEqual({ before: 0n, after: 1n, sum: 1_000_000n, next: 4_000_000n });
    expect(countAfter(1_000_000n, 2_000_000n)).toEqual({ before: 1n, after: 1n, sum: 3_000_000n, next: 4_000_000n });
  });
});
