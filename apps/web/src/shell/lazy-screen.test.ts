import { expect, test } from "bun:test";
import { join } from "node:path";

/** The case is in lazy-screen.case.tsx, which says why it needs a process of its own. */
test("a layer over the page whose code cannot load says why in its own frame, and the page stays", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "lazy-screen.case.tsx")], { cwd: join(import.meta.dir, "../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 1 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
