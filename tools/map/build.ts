/**
 * Builds the map page from `docs/map`.
 *
 *   bun tools/map/build.ts                                   # docs/map/dist/index.html
 *   bun tools/map/build.ts --extra DIR --out OUT             # with another folder's model and pages
 *
 * OUT gets `index.html`, one whole document with its fonts, styles and script inside: open the file or
 * serve the folder. The public build reads nothing outside this repository.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import russian from "../../docs/map/ru.ts";
import type { Export } from "./lib/export.ts";
import { packageUses } from "./lib/imports.ts";
import { MAP_DIR, ROOT, load, pages } from "./lib/project.ts";
import { readConfig, render, type Source } from "./lib/render.ts";

export interface BuildOptions {
  extra?: string;
  out: string;
  /** A model already loaded (the check loads it once); loaded here without it. */
  model?: Export;
}

const HERE = import.meta.dirname;

function arg(name: string, argv: readonly string[]): string | undefined {
  const at = argv.indexOf(name);
  return at < 0 ? undefined : argv[at + 1];
}

/** The repository of a folder and its commit, "" outside git. */
function git(dir: string, ...args: string[]): string {
  const got = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  return got.status === 0 ? got.stdout.trim() : "";
}

/** aHand's text and mono faces, carried inside the page when the web app's packages are installed. */
function fonts(): string {
  const modules = join(ROOT, "apps/web/node_modules");
  const faces: [string, string, string, string][] = [
    ["Schibsted Grotesk", "400 900", "@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-wght-normal.woff2", "U+0000-00FF, U+2000-206F, U+2190-21FF"],
    ["Schibsted Grotesk", "400 900", "@fontsource-variable/schibsted-grotesk/files/schibsted-grotesk-latin-ext-wght-normal.woff2", "U+0100-024F"],
    ["Onest", "400 900", "@fontsource-variable/onest/files/onest-cyrillic-wght-normal.woff2", "U+0400-04FF"],
    ["IBM Plex Mono", "400", "@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2", "U+0000-00FF"],
  ];
  return faces
    .map(([family, weight, path, range]) => {
      const file = join(modules, path);
      if (!existsSync(file)) return "";
      return `@font-face{font-family:"${family}";font-style:normal;font-weight:${weight};font-display:swap;src:url(data:font/woff2;base64,${readFileSync(file).toString("base64")}) format("woff2");unicode-range:${range}}`;
    })
    .join("\n");
}

export function build({ extra, out, model = load(extra) }: BuildOptions): string {
  const own = pages(extra);
  const config = readConfig(MAP_DIR, extra);
  const extraRoot = extra ? git(extra, "rev-parse", "--show-toplevel") || resolve(extra) : "";
  const source = (path: string): Source =>
    extra && resolve(path).startsWith(resolve(extra) + "/")
      ? { root: extraRoot, base: config.linkBases.knowledge ?? "" }
      : { root: ROOT, base: config.linkBases.docs ?? "" };
  const viewFile = (path: string) => (extra && path.startsWith("extra/") ? join(resolve(extra), "model", path.slice("extra/".length)) : join(MAP_DIR, "model", path.slice("public/".length)));
  const commit = git(ROOT, "rev-parse", "--short", "HEAD");
  const dirty = git(ROOT, "status", "--porcelain", "--", "docs/map", "tools/map") ? "+" : "";
  const day = new Date().toISOString().slice(0, 10);
  const more = extra ? ` and ${git(extra, "rev-parse", "--short", "HEAD") || "an uncommitted folder"}` : "";
  const html = render(model, own, config, {
    stamp: `${day} · commit ${commit}${dirty}${more}`,
    fonts: fonts(),
    css: readFileSync(join(HERE, "lib/page.css"), "utf8"),
    js: readFileSync(join(HERE, "lib/page.js"), "utf8"),
    source,
    viewFile,
    uses: packageUses(ROOT),
    russian,
  });
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "index.html"), html);
  return html;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const extra = arg("--extra", argv);
  const out = arg("--out", argv) ?? join(MAP_DIR, "dist");
  try {
    const html = build({ extra: extra && resolve(extra), out: resolve(out) });
    process.stdout.write(`map: ${join(resolve(out), "index.html")} (${Math.round(html.length / 1024)} KB)\n`);
  } catch (error) {
    process.stderr.write(`map: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
