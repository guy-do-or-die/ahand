import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in tip-kept.case.tsx, which says why they need a process of their own. */
test("a tip on its way when the page was reloaded is followed, not offered again", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "tip-kept.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
