import { readFileSync } from "node:fs";

import { beforeAll, describe, expect, it } from "vitest";

import { REFERENCE, exportsOfSdk, gapsOf, referencePage, type Exported } from "../scripts/reference.js";

/** REFERENCE.md against the code: the page a stranger reads names every export, as it is now. */
describe("the reference", () => {
  let exported: Exported[];
  beforeAll(() => {
    exported = exportsOfSdk();
  }, 60_000);

  it("finds what the two entries export", async () => {
    const values = [...Object.keys(await import("../src/index.js")), ...Object.keys(await import("../src/app.js"))];
    expect(values.length).toBeGreaterThan(0);
    const names = new Set(exported.map((one) => one.name));
    expect(values.filter((name) => !names.has(name))).toEqual([]);
  });

  it("gives every export one role and a comment right above it", () => {
    expect(gapsOf(exported)).toEqual([]);
  });

  it("is the page scripts/reference.ts writes now: run `bun run --cwd packages/sdk reference`", () => {
    expect(readFileSync(REFERENCE, "utf8") === referencePage(exported)).toBe(true);
  });

  it("says so when an export has no role or no comment, and when a role names no export", () => {
    const [first, ...rest] = exported;
    const stranger: Exported = { ...first!, name: "stranger", about: "" };
    expect(gapsOf([...rest, stranger])).toEqual([
      `stranger (${first!.file}) has no role in scripts/roles.ts`,
      `stranger (${first!.file}) has no comment right above it`,
      `${first!.name} stands in scripts/roles.ts and is no export`,
    ]);
  });
});
