/**
 * Does the map still tell the truth, and can it be read? Validates the model with LikeC4, lays every
 * view out, and holds it to the budget and the repository (`tools/map/lib/rules.ts`); then builds
 * the public page and reads it for what must not be in it.
 *
 *   bun tools/map/check.ts                     # the public map
 *   bun tools/map/check.ts --extra DIR         # with a private model on top, and the leak check against it
 *   bun tools/map/check.ts --shots             # also opens every view in Chromium at 1400 and 400 px
 *
 * Exit code 1 when something is wrong. The checks that need no LikeC4 also run in `bun run test:docs`.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import russian from "../../docs/map/ru.ts";
import { build } from "./build.ts";
import { ownerless, packageDrift, unbacked } from "./lib/imports.ts";
import { load, MAP_DIR, pages, ROOT } from "./lib/project.ts";
import { items, readConfig } from "./lib/render.ts";
import { brokenLinks, brokenTurns, budgets, deadLinks, leaks, missingPaths, peoplePages, peopleWords, privateStrings, SECRETS, unknownAddresses, unknownCommands, uncovered, unshown } from "./lib/rules.ts";
import { translated } from "./lib/words.ts";

const argv = process.argv.slice(2);
const at = argv.indexOf("--extra");
const extra = at >= 0 ? resolve(argv[at + 1]!) : undefined;
const shots = argv.includes("--shots");

const errors: string[] = [];
const warnings: string[] = [];
const say = (title: string, found: string[], into = errors) => into.push(...found.map((line) => `${title}: ${line}`));

const open = load();
const full = extra ? load(extra) : open;
const config = readConfig(MAP_DIR, extra);
const entries = config.entries.map((entry) => entry.id);
const report = budgets(full, entries);
say("view", report.errors);
say("view", report.warnings, warnings);
say("path", missingPaths(ROOT, MAP_DIR));
const bases: [string, string][] = Object.values(readConfig(MAP_DIR).linkBases).map((base) => [base, ROOT]);
say("link", brokenLinks(MAP_DIR, bases));
say("coverage", uncovered(ROOT, MAP_DIR));
say("address", unknownAddresses(ROOT, MAP_DIR));
say("command", unknownCommands(ROOT, MAP_DIR));
say("arrow", unbacked(ROOT, open));
say("package", packageDrift(ROOT, open));
say("file", ownerless(ROOT, open), warnings);
say("turn", brokenTurns(full, pages(extra), entries));
say("people's words", peopleWords(open));
say("people's page", peoplePages(extra));
const said = translated(config.entries.find((entry) => entry.id === "people")!, "ru", russian, items(open, pages(), config), open, config);
const inRussian = Object.fromEntries(said.items.flatMap((item) => ("view" in item ? [[item.id, item.view]] : [])));
say("docs/map/ru.ts", [...said.problems, ...budgets({ ...open, views: inRussian }, entries).errors]);
say("never shown", unshown(open), warnings);

/** Words another folder's `map.json` keeps off the public page: `"neverPublic": ["…"]`. */
let kept: string[] = [];
let all = bases;
if (extra) {
  const theirs = spawnSync("git", ["-C", extra, "rev-parse", "--show-toplevel"], { encoding: "utf8" }).stdout.trim() || extra;
  const own = Object.keys(config.linkBases).filter((key) => !(key in readConfig(MAP_DIR).linkBases));
  say("path", [...missingPaths(ROOT, extra), ...(own.length ? missingPaths(theirs, extra, own) : [])]);
  all = Object.entries(config.linkBases).map(([key, base]) => [base, own.includes(key) ? theirs : ROOT]);
  say("link", brokenLinks(extra, all));
  say("address", unknownAddresses(ROOT, extra));
  say("command", unknownCommands(ROOT, extra));
  const file = join(extra, "map.json");
  if (existsSync(file)) kept = (JSON.parse(readFileSync(file, "utf8")) as { neverPublic?: string[] }).neverPublic ?? [];
}

const out = mkdtempSync(join(tmpdir(), "ahand-map-check-"));
try {
  const html = build({ model: open, out });
  say("public page", [...leaks(html), ...deadLinks(html, bases)]);
  if (extra) {
    say("public page holds a private string", [...kept, ...privateStrings(full, open)].filter((value) => html.toLowerCase().includes(value.toLowerCase())));
    const theirs = mkdtempSync(join(tmpdir(), "ahand-map-check-"));
    const page = build({ model: full, extra, out: theirs });
    say("private page", [...leaks(page, SECRETS), ...deadLinks(page, all)]);
    rmSync(theirs, { recursive: true, force: true });
  }
  if (shots) {
    const { shoot, findings } = await import("./shots.ts");
    const pictures = extra ? mkdtempSync(join(tmpdir(), "ahand-map-full-")) : out;
    if (extra) build({ model: full, extra, out: pictures });
    const { measures, errors: scripts } = await shoot(pictures, join(pictures, "shots"));
    for (const m of measures) {
      const found = findings(m);
      if (found.length) errors.push(`browser ${m.width} ${m.page}: ${found.join("; ")}`);
    }
    say("script", scripts);
    process.stdout.write(`pictures: ${join(pictures, "shots")}\n`);
  }
} finally {
  if (!shots) rmSync(out, { recursive: true, force: true });
}

for (const line of warnings) process.stdout.write(`warning  ${line}\n`);
for (const line of errors) process.stdout.write(`error    ${line}\n`);
process.stdout.write(`map: ${Object.keys(full.views).length} views, ${Object.keys(full.elements).length} parts; ${errors.length} errors, ${warnings.length} warnings\n`);
process.exit(errors.length ? 1 : 0);
