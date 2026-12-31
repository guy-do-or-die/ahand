/**
 * The map (docs/map) against the tree, the part that needs no LikeC4: what its sources name exists,
 * and every part of the repository is on it. The rest, the model, the reading budget and the arrows
 * against the imports, is `bun tools/map/check.ts`.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { readConfig } from "../../tools/map/lib/render.ts";
import { brokenLinks, missingPaths, peoplePages, unknownAddresses, unknownCommands, uncovered } from "../../tools/map/lib/rules.ts";

const ROOT = join(import.meta.dir, "../..");
const MAP = join(ROOT, "docs/map");

describe("the map", () => {
  test("every path its boxes, steps and pages name exists", () => {
    expect(missingPaths(ROOT, MAP)).toEqual([]);
  });

  test("every page its pictures link exists", () => {
    expect(brokenLinks(MAP, Object.values(readConfig(MAP).linkBases).map((base) => [base, ROOT]))).toEqual([]);
  });

  test("each app, package, piece of infrastructure, contract and workflow is on a box, or in excluded.txt with a reason", () => {
    expect(uncovered(ROOT, MAP)).toEqual([]);
  });

  test("an address on it is one of the deployment records", () => {
    expect(unknownAddresses(ROOT, MAP)).toEqual([]);
  });

  test("a command on it is a script of package.json or a file", () => {
    expect(unknownCommands(ROOT, MAP)).toEqual([]);
  });

  test("the people's pages keep to the words of the screens", () => {
    expect(peoplePages()).toEqual([]);
  });
});
