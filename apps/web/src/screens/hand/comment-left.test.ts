import { expect, test } from "bun:test";
import { join } from "node:path";

/** The case is in comment-left.case.tsx, which says why it needs a process of its own. */
test("a comment not said, and the name chosen for it, are not the next account's", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "comment-left.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
