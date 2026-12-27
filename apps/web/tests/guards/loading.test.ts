import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { SRC } from "./files";

/**
 * Waiting looks the same everywhere: a sentence that ends with an ellipsis ("Loading…") is drawn by
 * `Loading` (ui/Loading.tsx), never by a paragraph of the screen's own. A button's words while it
 * works, and a line inside a row, are not paragraphs and are left alone.
 */
const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((path) => /\.tsx?$/.test(path));

test("no screen draws a waiting line of its own", () => {
  const waiting = new Set(files.filter((path) => /(^|\/)en\.ts$/.test(path)).flatMap((path) => [...readFileSync(join(SRC, path), "utf8").matchAll(/"([\w.-]+)":\s*"[^"]*\u2026"/g)].map((found) => found[1]!)));
  expect(waiting.has("common.loading")).toBe(true);
  const own = files
    .filter((path) => path.endsWith(".tsx") && !path.endsWith(".test.tsx"))
    .flatMap((path) => [...readFileSync(join(SRC, path), "utf8").matchAll(/<p\b[^>]*>((?:(?!<\/p>)[^])*)<\/p>/g)].flatMap((found) => [...found[1]!.matchAll(/t\("([\w.-]+)"/g)].filter((key) => waiting.has(key[1]!)).map((key) => `${path}: ${key[1]}`)));
  expect(own).toEqual([]);
});
