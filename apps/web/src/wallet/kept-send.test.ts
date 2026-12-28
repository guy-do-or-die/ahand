import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in kept-send.case.tsx, which says why they need a process of their own. */
test("a kept send goes once from one place, and does not hold its button for good", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "kept-send.case.tsx")], { cwd: join(import.meta.dir, "../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
