import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in hand-reads.case.tsx, which puts a chain of its own under the hooks and so needs a process of its own. */
test("a Hand closed for good is read no more, and the Hands of one screen are read together", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "hand-reads.case.tsx")], { cwd: join(import.meta.dir, "../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 2 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
