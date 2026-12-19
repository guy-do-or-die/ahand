import { resolve } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

import { chunkGroups } from "./chunks.ts";
import { libraryPack } from "./keep/packs.ts";
import { ahandConfig, buildMark, cacheDir, conditions, countsItself, cspMeta, cssTarget, farcasterManifest, handyProxy, hasPrivy, isLocalChain, keepsItself, outDir, previewHeaders, siteCard, workspaceAlias } from "./vite.shared.ts";

// The main build: index.html (the app) and, in local builds only, gallery.html (the kit). exit.html is the second build (vite.exit.config.ts) and sw.js the third (vite.keep.config.ts), written into the same folder afterwards;
// in dev Vite serves all three. isLocalChain() throws for chain.local on any chain but 31337.
const local = isLocalChain();

export default defineConfig({
  plugins: [ahandConfig(), react(), tailwindcss(), cspMeta(), siteCard(), farcasterManifest(), buildMark(), ...(keepsItself() ? [libraryPack(outDir)] : [])],
  resolve: { conditions, alias: workspaceAlias },
  // routes.ts reads it; with false the local-only screens are dead code and never emitted.
  // wallet/config.ts reads __AHAND_PRIVY__: with false, Privy's SDK is never emitted.
  // keep.ts reads __AHAND_KEEP__: with false, the page registers no worker.
  // count.ts reads __AHAND_COUNT__: with false, nothing that sends a number is emitted.
  define: { __AHAND_LOCAL__: JSON.stringify(local), __AHAND_PRIVY__: JSON.stringify(hasPrivy()), __AHAND_KEEP__: JSON.stringify(keepsItself()), __AHAND_COUNT__: JSON.stringify(countsItself()) },
  cacheDir,
  // `vite preview` serves the build with the same headers as the view server.
  preview: { headers: previewHeaders(), proxy: handyProxy() },
  // Handy (config.handy) is asked at this site's /api/handy/ask and /api/handy/rate: Vite passes on those two.
  server: { proxy: handyProxy() },
  build: {
    outDir,
    emptyOutDir: true,
    cssTarget,
    rollupOptions: {
      input: {
        index: resolve(import.meta.dirname, "index.html"),
        ...(local ? { gallery: resolve(import.meta.dirname, "gallery.html") } : {}),
      },
      output: { codeSplitting: { groups: chunkGroups() } },
    },
  },
});
