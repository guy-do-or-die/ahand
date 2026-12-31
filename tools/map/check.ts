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
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { build } from "./build.ts";
import { load, MAP_DIR, ROOT } from "./lib/project.ts";
import { readConfig } from "./lib/render.ts";
import { budgets, leaks, missingPaths, peopleWords, privateStrings, unknownAddresses, uncovered, unshown } from "./lib/rules.ts";

const argv = process.argv.slice(2);
const at = argv.indexOf("--extra");
const extra = at >= 0 ? resolve(argv[at + 1]!) : undefined;
const shots = argv.includes("--shots");

const errors: string[] = [];
const warnings: string[] = [];
const say = (title: string, found: string[], into = errors) => into.push(...found.map((line) => `${title}: ${line}`));

const open = load();
const full = extra ? load(extra) : open;
const entries = readConfig(MAP_DIR, extra).entries.map((entry) => entry.id);
const report = budgets(full, entries);
say("view", report.errors);
say("view", report.warnings, warnings);
say("path", missingPaths(ROOT, MAP_DIR));
say("coverage", uncovered(ROOT, MAP_DIR));
say("address", unknownAddresses(ROOT, MAP_DIR));
say("people's words", peopleWords(open));
say("never shown", unshown(open), warnings);

const out = mkdtempSync(join(tmpdir(), "ahand-map-check-"));
try {
  const built = build({ model: open, out });
  say("public page", leaks(built.document));
  if (extra) say("public page holds a private string", privateStrings(full, open).filter((value) => built.document.includes(value)));
  if (shots) {
    const { shoot } = await import("./shots.ts");
    const pictures = extra ? mkdtempSync(join(tmpdir(), "ahand-map-full-")) : out;
    if (extra) build({ model: full, extra, out: pictures });
    const { measures, errors: scripts } = await shoot(pictures, join(pictures, "shots"));
    for (const m of measures) {
      if (m.pageOverflow > 0) errors.push(`browser ${m.width} ${m.page}: the page scrolls sideways by ${m.pageOverflow}px`);
      if (m.clipped.length) errors.push(`browser ${m.width} ${m.page}: text does not fit in ${m.clipped.join(", ")}`);
      if (m.crossings.length) errors.push(`browser ${m.width} ${m.page}: ${m.crossings.join("; ")}`);
      if (m.width === "desk" && m.scale < 0.85) errors.push(`browser desk ${m.page}: the picture is shrunk to ${m.scale.toFixed(2)}`);
    }
    say("script", scripts);
    writeFileSync(join(pictures, "shots", "README"), "pictures of every section\n");
    process.stdout.write(`pictures: ${join(pictures, "shots")}\n`);
  }
} finally {
  if (!shots) rmSync(out, { recursive: true, force: true });
}

for (const line of warnings) process.stdout.write(`warning  ${line}\n`);
for (const line of errors) process.stdout.write(`error    ${line}\n`);
process.stdout.write(`map: ${Object.keys(full.views).length} views, ${Object.keys(full.elements).length} parts; ${errors.length} errors, ${warnings.length} warnings\n`);
process.exit(errors.length ? 1 : 0);
