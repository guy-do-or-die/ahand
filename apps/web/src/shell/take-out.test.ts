import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in take-out.case.tsx, which says why they need a process of their own. */
test("Take out: a send is known after the sheet was closed", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "take-out.case.tsx")], { cwd: join(import.meta.dir, "../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
