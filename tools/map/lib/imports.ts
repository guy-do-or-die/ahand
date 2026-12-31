/**
 * What the code itself says about who uses whom: the imports between the parts of one app or
 * package, and the `@ahand/*` packages each `package.json` asks for. The model's arrows are held to
 * both, so an arrow that no longer has code behind it is found, not remembered.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, normalize } from "node:path";

import { type Element, type Export, list } from "./export.ts";

/** Folders whose own files belong to one of their parts, not to the whole only. */
export const SPLIT = ["apps/web/src", "packages/sdk/src"] as const;

/** Every file git knows, so generated and ignored folders never count. */
export function tracked(root: string): string[] {
  const got = spawnSync("git", ["-C", root, "ls-files"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (got.status !== 0) throw new Error(`the map's tools ask git for the repository's files, so run them in a checkout, not in an export of it (${got.stderr?.trim() || got.error?.message})`);
  return got.stdout.split("\n").filter(Boolean);
}

/** The part a file belongs to: the one that names the longest path to it, in `code` or `owns`. */
export function owners(model: Export): (file: string) => string | undefined {
  const named = Object.values(model.elements).flatMap((element) => [...list(element, "code"), ...list(element, "owns")].map((path) => [path.replace(/\/$/, ""), element.id] as const));
  named.sort((a, b) => b[0].length - a[0].length);
  return (file) => named.find(([path]) => file === path || file.startsWith(`${path}/`))?.[1];
}

const isSource = (file: string) => /\.(ts|tsx|mjs)$/.test(file) && !/\.test\.tsx?$|\.case\.tsx?$|\.d\.ts$|\/tests?\//.test(file);

/** `a -> b` for every pair of parts where a file of `a` imports a file of `b`. */
export function importEdges(root: string, model: Export, files = tracked(root)): Set<string> {
  const known = new Set(files);
  const owner = owners(model);
  const edges = new Set<string>();
  for (const file of files.filter(isSource)) {
    const from = owner(file);
    if (!from) continue;
    for (const [, spec] of readFileSync(join(root, file), "utf8").matchAll(/(?:from\s+|import\s*\(\s*|import\s+)["'](\.[^"']+)["']/g)) {
      const base = normalize(join(dirname(file), spec!)).replace(/\?.*$/, "").replace(/\.js$/, "");
      const target = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((path) => known.has(path));
      const to = target && owner(target);
      if (to && to !== from) edges.add(`${from} -> ${to}`);
    }
  }
  return edges;
}

/** Arrows between two parts of the same app or package that no import stands behind; `#runtime` ones happen while aHand runs. */
export function unbacked(root: string, model: Export, files = tracked(root)): string[] {
  const edges = importEdges(root, model, files);
  const parent = (id: string) => id.slice(0, id.lastIndexOf("."));
  const inside = (id: string) => model.elements[id]?.kind === "component";
  return relations(model)
    .filter(({ runtime }) => !runtime)
    .filter(({ source, target }) => inside(source) && inside(target) && parent(source) === parent(target) && !edges.has(`${source} -> ${target}`))
    .map(({ source, target }) => `${source} → ${target}: no file of the first imports a file of the second${edges.has(`${target} -> ${source}`) ? "; the import goes the other way" : ""}`);
}

/** Source files of a split folder that no part of it names; the whole may name its own entry files. */
export function ownerless(root: string, model: Export): string[] {
  const owner = owners(model);
  const named = new Set(Object.values(model.elements).flatMap((element) => list(element, "owns")));
  const parts = (id: string | undefined) => id !== undefined && model.elements[id]?.kind === "component";
  return tracked(root)
    .filter((file) => isSource(file) && SPLIT.some((folder) => file.startsWith(`${folder}/`)))
    .filter((file) => !named.has(file) && !parts(owner(file)))
    .map((file) => `${file} belongs to no part: add it to a part's \`code\` or \`owns\``);
}

export function relations(model: Export): { source: string; target: string; runtime: boolean }[] {
  return Object.values(model.relations).map((relation) => ({ source: end(relation.source), target: end(relation.target), runtime: relation.tags?.includes("runtime") ?? false }));
}

function end(value: string | { model: string }): string {
  return typeof value === "string" ? value : value.model;
}

export interface Uses {
  /** The package's name, `@ahand/sdk`. */
  name: string;
  /** Folders whose `package.json` asks for it; `tests`: only to be tested with. */
  users: { folder: string; tests: boolean }[];
}

/**
 * Who uses each shared package, read from every `package.json` of the repository, and from the
 * `paths` of a `tsconfig.json` where a folder outside the workspaces takes a package by its source.
 */
export function packageUses(root: string, files = tracked(root)): Uses[] {
  const manifests = files.filter((file) => /^(apps|packages|infra|tools)\b.*(^|\/)package\.json$/.test(file) && !file.includes("/api/"));
  const uses = new Map<string, Uses["users"]>();
  for (const file of manifests) {
    const manifest = JSON.parse(readFileSync(join(root, file), "utf8")) as { name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    if (file.startsWith("packages/") && manifest.name && !uses.has(manifest.name)) uses.set(manifest.name, []);
    const names = new Set(Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }));
    const tests = (name: string) => name in (manifest.devDependencies ?? {}) && !(name in (manifest.dependencies ?? {}));
    const paths = join(root, dirname(file), "tsconfig.json");
    if (existsSync(paths)) for (const [, name] of readFileSync(paths, "utf8").matchAll(/"(@ahand\/[\w-]+)"\s*:\s*\[/g)) names.add(name!);
    for (const name of names) if (name.startsWith("@ahand/")) uses.set(name, [...(uses.get(name) ?? []), { folder: dirname(file), tests: tests(name) }]);
  }
  return [...uses].filter(([name]) => existsSync(join(root, "packages", name.slice("@ahand/".length)))).map(([name, users]) => ({ name, users: users.sort((a, b) => a.folder.localeCompare(b.folder)) }));
}

/** The element whose code is exactly a folder. */
export function partAt(model: Export, folder: string): Element | undefined {
  return Object.values(model.elements).find((element) => list(element, "code").includes(folder));
}

/** The model's arrows to a shared package, against what the `package.json` files say, both ways. */
export function packageDrift(root: string, model: Export): string[] {
  const out: string[] = [];
  const drawn = relations(model);
  for (const { name, users } of packageUses(root)) {
    const library = partAt(model, `packages/${name.slice("@ahand/".length)}`);
    if (!library) {
      out.push(`${name} has no box`);
      continue;
    }
    const from = new Set(drawn.filter((relation) => relation.target === library.id).map((relation) => relation.source));
    for (const { folder } of users) {
      const user = partAt(model, folder);
      if (user && !from.has(user.id)) out.push(`${folder} uses ${name}, and the model has no arrow ${user.id} -> ${library.id}`);
      if (user) from.delete(user.id);
    }
    for (const id of from) {
      const folder = list(model.elements[id], "code")[0] ?? "";
      if (existsSync(join(root, folder, "package.json"))) out.push(`the model says ${id} uses ${name}, and neither ${folder}/package.json nor its tsconfig.json names it`);
    }
  }
  return out;
}
