import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in left.case.tsx, which says why they need a process of their own. */
test("/raise as the account that typed on it leaves", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "left.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 240_000);
