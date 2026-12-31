import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in talk-stays.case.tsx, which says why they need a process of their own. */
test("a conversation that is being read stays drawn while the device reads it again", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "60000", join(import.meta.dir, "talk-stays.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 8 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 180_000);
