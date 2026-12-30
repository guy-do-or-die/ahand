import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in give.case.tsx, which says why they need a process of their own. */
test("/give over a node and a relay of its own", () => {
  const run = Bun.spawnSync([process.execPath, "test", join(import.meta.dir, "give.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 120_000);
