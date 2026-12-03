import { describe, expect, test } from "bun:test";

import { handEnd, objectionWindow, WORD_WINDOW } from "./window";

const DAY = 86_400;
const T = 1_800_000_000;

describe("the objection window: 30 days from the hand's end", () => {
  test("an open hand has no end and no window", () => {
    expect(handEnd({ state: "open", expiry: T + DAY, closedAt: 0 }, T)).toBeUndefined();
    expect(objectionWindow({ state: "open", expiry: T + DAY, closedAt: 0 }, T)).toBeUndefined();
  });

  test("a thanked hand ends at its thank", () => {
    expect(objectionWindow({ state: "thanked", expiry: T + 10 * DAY, closedAt: T }, T + 2 * DAY)).toEqual({ until: T + WORD_WINDOW, daysLeft: 28 });
  });

  test("an expired hand ends at its expiry, and a refund later does not move it", () => {
    expect(handEnd({ state: "expired", expiry: T, closedAt: 0 }, T + DAY)).toBe(T);
    expect(handEnd({ state: "refunded", expiry: T, closedAt: T + 5 * DAY }, T + 6 * DAY)).toBe(T);
    // Past expiry but not read as expired yet: still ended.
    expect(handEnd({ state: "open", expiry: T, closedAt: 0 }, T + 1)).toBe(T);
  });

  test("the last second is in; the next is out", () => {
    expect(objectionWindow({ state: "thanked", expiry: T + DAY, closedAt: T }, T + WORD_WINDOW)).toEqual({ until: T + WORD_WINDOW, daysLeft: 0 });
    expect(objectionWindow({ state: "thanked", expiry: T + DAY, closedAt: T }, T + WORD_WINDOW + 1)).toBeUndefined();
  });
});
