import { expect, test } from "bun:test";
import { join } from "node:path";

/** The case is in old-number.case.tsx, which says why it needs a process of its own. */
test("a number alone from before the site moved says where the Hand it named is now", () => {
  const run = Bun.spawnSync([process.execPath, "test", join(import.meta.dir, "old-number.case.tsx")], { cwd: join(import.meta.dir, "../..") });
  expect({ code: run.exitCode, said: run.exitCode === 0 ? "" : run.stderr.toString() }).toEqual({ code: 0, said: "" });
});
