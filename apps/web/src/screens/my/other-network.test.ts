import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in other-network.case.tsx, which says why they need a process of their own. */
test("a record kept from another network stops no list and is not in one, and its old address says why it does not open", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "other-network.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 2 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
