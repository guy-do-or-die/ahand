import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in whys-of-hand.case.ts, which says why they need a process of their own. */
test("the words of a Hand's 👎 are found whether it was thanked or not, and no relay is asked where it has none", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "whys-of-hand.case.ts")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 90_000);
