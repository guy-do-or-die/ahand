import { resolve } from "node:path";

import { defineConfig } from "vite";

import { cacheDir, keepsItself, outDir } from "./vite.shared.ts";

// sw.js: the worker every build carries, one self-contained classic script at the site's root
// (a worker's reach is the folder it is served from). Built after the other two into the same
// folder, so it must not empty it. With `keep` in the configuration it is the keeper, without it
// the remover (keep/worker.ts).
export default defineConfig({
  define: { __AHAND_KEEP__: JSON.stringify(keepsItself()) },
  cacheDir,
  publicDir: false,
  build: {
    outDir,
    emptyOutDir: false,
    rollupOptions: {
      input: resolve(import.meta.dirname, "keep/worker.ts"),
      output: { format: "iife", entryFileNames: "sw.js" },
    },
  },
});
