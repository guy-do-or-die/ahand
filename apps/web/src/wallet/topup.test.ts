import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in topup.case.ts, which says why they need a process of their own. */
test("inside a Farcaster phone app a Hand with no reward is made free by ether put on the address first", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "topup.case.ts")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 4 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
