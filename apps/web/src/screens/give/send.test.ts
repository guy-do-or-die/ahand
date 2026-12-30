import { expect, test } from "bun:test";
import { join } from "node:path";

/** The case is in send.case.ts, which says why it needs a process of its own. */
test("an answer's details are on the device before it leaves, and stay this tab's while the store is read", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "send.case.ts")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 2 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
