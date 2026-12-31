/**
 * One LikeC4 project made from the public model (`docs/map/model`) and, for a private build, the
 * model of another folder (`--extra`). The sources are copied into a temporary folder, so the public
 * build never reads a private file and the two keep their own paths (`public/…`, `extra/…`), which
 * say where a view came from.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import type { Export } from "./export.ts";

export const ROOT = resolve(import.meta.dirname, "../../..");
export const MAP_DIR = join(ROOT, "docs/map");

/** LikeC4 needs this Node or newer (its package's `engines`). */
const NODE_MIN = [22, 24, 0] as const;

export interface Page {
  id: string;
  entry: string;
  title: string;
  /** The id of the view or page this one follows in its entry's list; at the end without it. */
  after?: string;
  /** The group it is listed under; without it, the group of the item it follows. */
  group?: string;
  /** A table the page ends with, made from the model: `down`, what each part's loss stops; `parts`, every part and its code; `packages`, who uses each shared package. */
  table?: "down" | "parts" | "packages";
  body: string;
  source: string;
}

const TABLES: NonNullable<Page["table"]>[] = ["down", "parts", "packages"];

function node(): string {
  const bin = process.env.NODE_BIN ?? "node";
  const got = spawnSync(bin, ["-p", "process.versions.node"], { encoding: "utf8" });
  if (got.status !== 0) throw new Error(`no Node found (${bin}); set NODE_BIN to Node ${NODE_MIN.join(".")} or newer`);
  const have = got.stdout.trim().split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    if (have[i]! > NODE_MIN[i]!) break;
    if (have[i]! < NODE_MIN[i]!) throw new Error(`Node ${have.join(".")} is too old for LikeC4: ${NODE_MIN.join(".")} or newer (NODE_BIN)`);
  }
  return bin;
}

/** The likec4 program of docs/map, installed on first use from that folder's own lockfile. */
function likec4Bin(): string {
  const bin = join(MAP_DIR, "node_modules/likec4/bin/likec4.mjs");
  if (existsSync(bin)) return bin;
  process.stderr.write("map: installing LikeC4 in docs/map (once)…\n");
  const install = spawnSync(process.execPath, ["install", "--frozen-lockfile", "--ignore-scripts"], { cwd: MAP_DIR, stdio: ["ignore", "ignore", "inherit"] });
  if (install.status !== 0 || !existsSync(bin)) throw new Error("`bun install` in docs/map failed");
  return bin;
}

export function likec4(args: string[], cwd: string): { ok: boolean; stdout: string; stderr: string } {
  const got = spawnSync(node(), [likec4Bin(), ...args], { cwd, encoding: "utf8", timeout: 300_000, maxBuffer: 64 * 1024 * 1024 });
  return { ok: got.status === 0, stdout: got.stdout ?? "", stderr: got.stderr ?? "" };
}

/** Every `.c4` file under a folder, relative to it. */
function sources(dir: string, at = ""): string[] {
  if (!existsSync(join(dir, at))) return [];
  return readdirSync(join(dir, at), { withFileTypes: true }).flatMap((entry) => {
    const path = join(at, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : sources(dir, path);
    return entry.name.endsWith(".c4") ? [path] : [];
  });
}

/** Copies the model into a fresh folder; the caller removes it. */
export function assemble(extra?: string): string {
  const dir = mkdtempSync(join(tmpdir(), "ahand-map-"));
  cpSync(join(MAP_DIR, "likec4.config.json"), join(dir, "likec4.config.json"));
  for (const file of sources(join(MAP_DIR, "model"))) cpSync(join(MAP_DIR, "model", file), join(dir, "public", file));
  if (extra) {
    const own = sources(join(extra, "model"));
    if (own.length === 0) throw new Error(`no .c4 files under ${extra}/model`);
    for (const file of own) cpSync(join(extra, "model", file), join(dir, "extra", file));
  }
  return dir;
}

export interface Problem {
  message: string;
  file?: string;
  line?: number;
}

/** `likec4 validate` of an assembled project: its errors and warnings. */
export function validate(dir: string): Problem[] {
  const got = likec4(["validate", "--json", "--no-layout", "."], dir);
  const at = got.stdout.indexOf("{");
  if (at < 0) return [{ message: `likec4 validate printed no result:\n${got.stderr || got.stdout}` }];
  const result = JSON.parse(got.stdout.slice(at)) as { valid: boolean; errors?: Problem[]; warnings?: Problem[] };
  const problems = [...(result.errors ?? []), ...(result.warnings ?? [])];
  return result.valid || problems.length ? problems : [{ message: "likec4 validate says the model is invalid and names nothing" }];
}

export function load(extra?: string): Export {
  const dir = assemble(extra);
  try {
    const problems = validate(dir);
    if (problems.length) throw new Error(`the model does not validate:\n${problems.map((p) => `  ${p.file ?? ""}${p.line === undefined ? "" : `:${p.line}`} ${p.message}`).join("\n")}`);
    const got = likec4(["export", "json", "-o", "export.json", "."], dir);
    if (!got.ok || !existsSync(join(dir, "export.json"))) throw new Error(`likec4 export failed:\n${got.stderr || got.stdout}`);
    return JSON.parse(readFileSync(join(dir, "export.json"), "utf8")) as Export;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** `pages/*.md` of the public map and of an extra folder: a front matter block, then Markdown. */
export function pages(extra?: string): Page[] {
  const found: Page[] = [];
  for (const dir of [MAP_DIR, extra].filter((d): d is string => d !== undefined)) {
    const folder = join(dir, "pages");
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder).filter((n) => n.endsWith(".md")).sort()) found.push(page(join(folder, name), readFileSync(join(folder, name), "utf8")));
  }
  return found;
}

export function page(source: string, markdown: string): Page {
  const head = /^---\n([\s\S]*?)\n---\n/.exec(markdown);
  if (!head) throw new Error(`${source}: a page starts with a front matter block (id, entry, title)`);
  const meta: Record<string, string> = {};
  for (const line of head[1]!.split("\n")) {
    const pair = /^(\w+):\s*(.*)$/.exec(line);
    if (pair) meta[pair[1]!] = pair[2]!.trim();
  }
  for (const key of ["id", "entry", "title"]) if (!meta[key]) throw new Error(`${source}: the front matter has no ${key}`);
  const table = meta.table as Page["table"];
  if (table !== undefined && !TABLES.includes(table)) throw new Error(`${source}: table: ${table} is not a table the map makes (${TABLES.join(", ")})`);
  return { id: meta.id!, entry: meta.entry!, title: meta.title!, after: meta.after, group: meta.group, table, body: markdown.slice(head[0].length).trim(), source };
}
