import { expect, test } from "bun:test";
import { join } from "node:path";

/** The case is in together.case.tsx, which puts a list and a chain of its own under the page and so needs a process of its own. */
test("the open Hands of the list are read from Core in one request", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "together.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 1 pass$/m);
  expect(run.exitCode, said).toBe(0);
}, 60_000);
