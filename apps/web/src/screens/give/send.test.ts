import { expect, test } from "bun:test";
import { join } from "node:path";

/** The case is in send.case.ts, which says why it needs a process of its own. */
test("a page closed while an answer's first try runs leaves the details on the device", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "send.case.ts")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 1 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
