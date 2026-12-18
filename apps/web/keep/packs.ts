/**
 * The packs a build that keeps itself carries: its files again, put together into two files, so a
 * first visit that keeps the site costs the host two requests for them, not one for each of some
 * five hundred (keeper.ts unpacks them, logic.ts describes the format).
 *
 * Two, because a later build changes one of them. What stays the same from build to build are the
 * libraries and the fonts, two thirds of the bytes. The app's own code changes, and with it every
 * chunk that names a changed one, since a chunk's name is its content's hash. The main build knows which
 * chunk is which, so it writes the first pack (`libraryPack`, vite.config.ts). The third build
 * writes the second one, with every other kept file, exit.html among them (`restPack`,
 * vite.keep.config.ts), before it builds the worker that is told the names of both.
 *
 * A pack is served as any other file under /assets/: immutable, and as plain text, which hosts
 * compress on the wire. It is an ordinary file of the build to build.json and its hash.
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import type { Plugin } from "vite";

import { INDEX_DIGITS, isKept, isPack, packPath } from "./logic.ts";

/**
 * Writes the named files of a built folder as one pack and returns its path in the folder. The small
 * files go first: a pack cut off at a fifth of its bytes has left all but a few dozen files.
 */
export function writePack(dist: string, paths: readonly string[]): string {
  const files = [...paths].sort().map((path) => ({ path, bytes: readFileSync(join(dist, path)) })).sort((a, b) => a.bytes.length - b.bytes.length);
  const index = Buffer.from(JSON.stringify(files.map((file) => [file.path, file.bytes.length])));
  const pack = Buffer.concat([Buffer.from(String(index.length).padStart(INDEX_DIGITS, "0")), index, ...files.map((file) => file.bytes)]);
  const path = packPath(createHash("sha256").update(pack).digest("hex"));
  writeFileSync(join(dist, path), pack);
  return path;
}

/** The files a pack carries: each one's path and bytes. */
export function readPack(pack: Uint8Array): { path: string; bytes: Uint8Array }[] {
  const text = new TextDecoder();
  let at = INDEX_DIGITS + Number(text.decode(pack.subarray(0, INDEX_DIGITS)));
  const index = JSON.parse(text.decode(pack.subarray(INDEX_DIGITS, at))) as [string, number][];
  return index.map(([path, length]) => ({ path, bytes: pack.subarray(at, (at += length)) }));
}

/** What the main build says of a chunk it made. */
export interface Chunk {
  fileName: string;
  code: string;
  moduleIds: readonly string[];
}

/** A module that is this repository's own: a source file outside node_modules, or the configuration. */
const own = (id: string): boolean => (id.startsWith("\0") ? id.includes("virtual:ahand-config") : !id.includes("/node_modules/"));

/** The chunks that carry libraries alone and name no chunk that carries anything else. */
export function libraryChunks(chunks: readonly Chunk[]): string[] {
  const names = new Map(chunks.map((chunk) => [chunk.fileName, new Set([...chunk.code.matchAll(/[\w.-]+\.(?:js|css)\b/g)].map((match) => match[0]))]));
  const moving = new Set(chunks.filter((chunk) => chunk.moduleIds.some(own)).map((chunk) => chunk.fileName));
  for (let grew = true; grew; ) {
    grew = false;
    const changing = new Set([...moving].map((file) => basename(file)));
    for (const [file, named] of names) {
      if (moving.has(file) || ![...named].some((name) => changing.has(name))) continue;
      moving.add(file);
      grew = true;
    }
  }
  return [...names.keys()].filter((file) => !moving.has(file));
}

/** In the main build: the pack of the libraries' chunks and the fonts. */
export function libraryPack(dist: string): Plugin {
  return {
    name: "ahand-library-pack",
    apply: "build",
    writeBundle(_options, bundle) {
      const chunks = Object.values(bundle).filter((file) => file.type === "chunk");
      const fonts = Object.keys(bundle).filter((file) => /\.woff2?$/.test(file));
      writePack(dist, [...libraryChunks(chunks), ...fonts]);
    },
  };
}

/** Every file of a built folder that is kept, by its path in the folder, sorted. */
function keptPaths(dist: string): string[] {
  return readdirSync(dist, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dist.length + 1))
    .filter(isKept)
    .sort();
}

/** After the pages are built: the pack of every other kept file. Returns the build's packs. */
export function restPack(dist: string): { path: string }[] {
  const assets = join(dist, "assets");
  const packs = (existsSync(assets) ? readdirSync(assets) : []).map((name) => `assets/${name}`).filter(isPack);
  const packed = new Set(packs.flatMap((path) => readPack(readFileSync(join(dist, path))).map((file) => file.path)));
  return [...packs, writePack(dist, keptPaths(dist).filter((path) => !packed.has(path)))].map((path) => ({ path }));
}

/**
 * The sha256 of every kept file of a built folder, by its path: what the keeper is built with
 * (vite.keep.config.ts), so the store answers with these bytes and no others. The same files as
 * the kept ones /build.json names, written once the build is done.
 */
export function keptHashes(dist: string): Record<string, string> {
  return Object.fromEntries(keptPaths(dist).map((path) => [path, createHash("sha256").update(readFileSync(join(dist, path))).digest("hex")]));
}
