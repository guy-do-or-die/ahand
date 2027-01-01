import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in hidden-tab.case.tsx, which puts a chain of its own under the hooks and so needs a process of its own. */
test("a hidden tab asks until it has read what it shows, then nothing until it is shown; what it read a moment after a closing is read once more", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "hidden-tab.case.tsx")], { cwd: join(import.meta.dir, "../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 6 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
