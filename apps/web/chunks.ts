import { resolve } from "node:path";

import type { Rollup } from "vite";

/**
 * Which file of the built app a module goes into. Left to itself the bundler makes a file for every
 * set of screens that share a module, and a first visit to a Hand's link asked for 65 scripts, half
 * of them under two kilobytes. The host counts requests, and a phone waits for each. So:
 *
 * - `libs`: the libraries the page starts with. They stay from build to build.
 * - `app`: the app's own code the page starts with, and what the start page shares with other screens.
 * - `shared`: the app's own code that two or more of its other parts need. A part is what the app
 *   loads later: a screen, a sheet. The start page does not load it.
 * - `shared-libs`: the libraries that code stands on, by name. Privy's SDK uses them too, so beside
 *   the app's code they would change the names of its hundreds of files with every build, and each
 *   later build would be kept for half a megabyte more (keep/packs.ts).
 *
 * Everything else stays where the bundler puts it: a screen's own code in its own file, a library
 * one screen needs beside it. Privy's SDK and the local builds' dev wallet are no parts, so nothing
 * only they need gets into a shared file.
 */

/** What the bundler knows of a module. */
export type Graph = (id: string) => { importedIds: readonly string[]; dynamicallyImportedIds: readonly string[] } | null;

const LIBRARY = /\/node_modules\/|^\0(?!virtual:ahand)/;
const APART = /\/wallet\/(?:privy-host|dev)\.tsx?$/;
const START = /\/screens\/landing\/index\.tsx$/;

/** The file for each of the app's own modules, for the page that starts at `entry`; null leaves it to the bundler. */
export function chunksOf(entry: string, graph: Graph): (id: string) => "app" | "shared" | null {
  const closure = (root: string): Set<string> => {
    const seen = new Set([root]);
    for (const id of seen) for (const next of graph(id)?.importedIds ?? []) if (!LIBRARY.test(next)) seen.add(next);
    return seen;
  };
  const initial = closure(entry);
  const parts = new Map<string, Set<string>>();
  const own = new Set(initial);
  for (const id of own) {
    for (const next of graph(id)?.dynamicallyImportedIds ?? []) {
      if (parts.has(next) || LIBRARY.test(next) || APART.test(next)) continue;
      const part = closure(next);
      parts.set(next, part);
      for (const inside of part) own.add(inside);
    }
  }
  const start = [...parts].find(([id]) => START.test(id))?.[1];
  const needed = new Map<string, number>();
  for (const part of parts.values()) for (const id of part) needed.set(id, (needed.get(id) ?? 0) + 1);

  return (id) => {
    // The entry itself starts the app: a file that others import must not.
    if (id === entry) return null;
    if (initial.has(id)) return "app";
    if ((needed.get(id) ?? 0) < 2) return null;
    return start?.has(id) ? "app" : "shared";
  };
}

const SHARED_LIBRARIES = /[\\/]node_modules[\\/](?:wagmi|@wagmi[\\/]core|zustand|eventemitter3|nostr-tools)[\\/]/;

/** The main build's groups (vite.config.ts). */
export function chunkGroups(): { name: string | ((id: string, build: Pick<Rollup.PluginContext, "getModuleInfo">) => string | null); test?: RegExp; tags?: ["$initial"]; priority?: number }[] {
  let chunks: ReturnType<typeof chunksOf> | undefined;
  return [
    // Libraries first, since a group takes along what its modules import.
    { name: "libs", tags: ["$initial"], test: /[\\/]node_modules[\\/]/, priority: 2 },
    { name: "shared-libs", test: SHARED_LIBRARIES, priority: 1 },
    { name: (id, build) => (chunks ??= chunksOf(resolve(import.meta.dirname, "src/main.tsx"), (module) => build.getModuleInfo(module)))(id) },
  ];
}
