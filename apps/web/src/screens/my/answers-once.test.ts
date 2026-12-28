import { expect, test } from "bun:test";
import { join } from "node:path";

/** The case is in answers-once.case.tsx, which says why it needs a process of its own. */
test("an answer that comes is judged alone, not with every one already on the page", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "answers-once.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 1 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
