import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in waited.case.tsx, which says why they need a process of their own. */
test("/raise over a raise the wallet was asked for and never sent", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "waited.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 240_000);
