import { resolve } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

import { ahandConfig, cacheDir, conditions, cssTarget, outDir, workspaceAlias } from "./vite.shared.ts";

// exit.html: one self-contained file (scripts, styles and fonts inlined) that still moves money
// when the site is gone. Built after the main build into the same folder, so it must not empty it.
// It never reads the Hands the site does not show, nor the other site, and carries neither.
export default defineConfig({
  plugins: [ahandConfig({ leave: ["notShown", "elsewhere"] }), tailwindcss(), viteSingleFile()],
  resolve: { conditions, alias: workspaceAlias },
  cacheDir,
  // The main build put the public folder there, less what is not this address's (`farcasterManifest`).
  publicDir: false,
  build: {
    outDir,
    emptyOutDir: false,
    cssTarget,
    rollupOptions: {
      input: resolve(import.meta.dirname, "exit.html"),
    },
  },
});
