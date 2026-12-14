import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { packPath } from "./logic";
import { libraryChunks, readPack, restPack, writePack } from "./packs";

const dist = mkdtempSync(join(tmpdir(), "ahand-packs-"));
afterAll(() => rmSync(dist, { recursive: true, force: true }));

const own = ["/repo/apps/web/src/app.tsx"];
const lib = ["/repo/node_modules/viem/index.js", "\0rolldown/runtime.js"];

test("a chunk moves with the app when it carries the app's code or names a chunk that moves, at any remove", () => {
  const chunk = (fileName: string, moduleIds: string[], code: string) => ({ fileName, moduleIds, code });
  expect(
    libraryChunks([
      chunk("assets/index-a.js", own, 'import"./viem-b.js"'),
      chunk("assets/viem-b.js", lib, "1"),
      chunk("assets/names-app-c.js", lib, 'import("./index-a.js")'),
      chunk("assets/names-it-in-turn-d.js", lib, 'import"./names-app-c.js"'),
      chunk("assets/names-a-library-e.js", lib, 'import"./viem-b.js"'),
      chunk("assets/config-f.js", ["\0virtual:ahand-config"], "{}"),
    ]),
  ).toEqual(["assets/viem-b.js", "assets/names-a-library-e.js"]);
});

test("the second pack carries every kept file the first one does not, and the same files make the same packs", () => {
  const files: Record<string, string> = {
    "index.html": "page",
    "exit.html": "exit",
    "assets/index-a.js": "app",
    "assets/viem-b.js": "library",
    "assets/привет.txt": "ы",
    ".well-known/farcaster.json": "{}",
    "ahand.html": "the copy",
    "sw.js": "the worker",
    "build.json": "{}",
    "paper/paper.pdf": "%PDF",
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, path)), { recursive: true });
    writeFileSync(join(dist, path), text);
  }
  const first = writePack(dist, ["assets/viem-b.js"]);
  const packs = restPack(dist);
  expect(packs[0]).toEqual({ path: first });
  expect(packs).toHaveLength(2);
  const second = readFileSync(join(dist, packs[1]!.path));
  const carried = readPack(second).map((file) => file.path);
  // The small files first, those of one length by name.
  expect(carried).toEqual([".well-known/farcaster.json", "assets/привет.txt", "assets/index-a.js", "exit.html", "index.html"]);
  expect(packs[1]!.path).toBe(packPath(createHash("sha256").update(second).digest("hex")));
  for (const { path, bytes } of readPack(second)) expect(Buffer.from(bytes).toString("utf8")).toBe(files[path]!);
  expect(writePack(dist, carried.reverse())).toBe(packs[1]!.path);
});
