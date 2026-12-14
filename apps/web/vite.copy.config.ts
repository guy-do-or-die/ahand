import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

import { COPY_FILE, copyPage } from "./pack.ts";
import { ahandConfig, cacheDir, conditions, cspSources, cssTarget, isLocalChain, outDir, workspaceAlias } from "./vite.shared.ts";

// ahand.html: the copy people keep, the whole app in one file (pack.ts says what differs from the
// site's page). The fourth build: the app's own entry built again with everything inlined, into a
// folder of its own, since the page it makes is named index.html too. The finished page is then
// written beside the site's files, and that folder removed. The folder is this build's alone: two
// builds at once (two stands, two test files) must not meet in it.
const stage = mkdtempSync(join(tmpdir(), "ahand-copy-stage-"));
const publicDir = resolve(import.meta.dirname, "public");

function writeCopy(): Plugin {
  return {
    name: "ahand-copy",
    apply: "build",
    closeBundle() {
      // The root's files only: the whitepaper's folder (public/paper, its PDFs and figures) stays
      // the site's, as the copy's pages carry no paper of their own.
      const names = readdirSync(publicDir, { withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => entry.name);
      const rootFiles = Object.fromEntries(names.map((name) => [name, readFileSync(join(publicDir, name))]));
      const page = copyPage(readFileSync(join(stage, "index.html"), "utf8"), cspSources(), rootFiles);
      mkdirSync(outDir, { recursive: true });
      writeFileSync(join(outDir, COPY_FILE), page);
      rmSync(stage, { recursive: true, force: true });
    },
  };
}

export default defineConfig({
  plugins: [ahandConfig(), react(), tailwindcss(), viteSingleFile(), writeCopy()],
  resolve: { conditions, alias: workspaceAlias },
  // No Privy: its window works only at the addresses its dashboard lists, and a kept file is at none.
  // No worker: one file has no second file to register.
  // No numbers: a kept file answers to nobody.
  define: { __AHAND_LOCAL__: JSON.stringify(isLocalChain()), __AHAND_PRIVY__: "false", __AHAND_KEEP__: "false", __AHAND_COUNT__: "false" },
  cacheDir,
  publicDir: false,
  build: {
    outDir: stage,
    emptyOutDir: true,
    cssTarget,
    rollupOptions: { input: resolve(import.meta.dirname, "index.html") },
  },
});
