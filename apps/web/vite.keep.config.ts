import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { defineConfig } from "vite";

import { appHeaders, exitCsp } from "./csp.ts";
import { packsName, type SiteHeaders } from "./keep/logic.ts";
import { keptHashes, restPack } from "./keep/packs.ts";
import { cacheDir, cspSources, keepsItself, outDir } from "./vite.shared.ts";

// sw.js: the worker every build carries, one self-contained classic script at the site's root
// (a worker's reach is the folder it is served from). Built after the other two into the same
// folder, so it must not empty it. With `keep` in the configuration it is the keeper, without it
// the remover (keep/worker.ts). The keeper is told the packs the build's files went into, the
// second of which is written here, the headers the site sends, and the sha256 of every kept file,
// so its store answers with this build's bytes and no others.
export default defineConfig(() => {
  const keep = keepsItself();
  const packs = keep ? packsName(restPack(outDir)) : "";
  const headers: SiteHeaders = keep ? { app: appHeaders(cspSources()), exit: exitCsp(cspSources(), readFileSync(join(outDir, "exit.html"), "utf8")) } : { app: {}, exit: "" };
  const files = keep ? keptHashes(outDir) : {};
  return {
    define: { __AHAND_KEEP__: JSON.stringify(keep), __AHAND_PACKS__: JSON.stringify(packs), __AHAND_HEADERS__: JSON.stringify(headers), __AHAND_FILES__: JSON.stringify(files) },
    cacheDir,
    publicDir: false as const,
    build: {
      outDir,
      emptyOutDir: false,
      rollupOptions: {
        input: resolve(import.meta.dirname, "keep/worker.ts"),
        output: { format: "iife" as const, entryFileNames: "sw.js" },
      },
    },
  };
});
