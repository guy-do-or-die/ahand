import { describe, expect, test } from "bun:test";

import { STATEMENT, type OpenedAddress } from "@ahand/sdk";

import { seenAs } from "./seen";

const H = `0x${"11".repeat(32)}` as const;
const opened = (shape: string, lists: string[][], texts: string[]) =>
  ({ seen: { shape }, publicPart: { statements: lists.map((names) => names.map((name) => ({ name, value: H }))), texts } }) as unknown as Pick<OpenedAddress, "seen" | "publicPart">;

describe("the mode a passed link was raised in", () => {
  test("a public Hand is public with its details and with a title alone: a mini app may cast either", () => {
    expect(seenAs(opened("described", [[STATEMENT.title, STATEMENT.content, STATEMENT.inbox]], ["Bike repair?", "Near the station"]))).toBe("public");
    expect(seenAs(opened("described", [[STATEMENT.title, STATEMENT.inbox]], ["Bike repair?"]))).toBe("public");
  });

  test("an unlisted Hand names its hidden list; a bare link is hidden", () => {
    expect(seenAs(opened("described", [[STATEMENT.title, STATEMENT.private]], ["Bike repair?"]))).toBe("unlisted");
    expect(seenAs(opened("bare", [], []))).toBe("hidden");
  });
});
