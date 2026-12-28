import { expect, test } from "bun:test";
import { join } from "node:path";

/** The cases are in topped-up.case.tsx, which says why they need a process of their own. */
test("/raise inside a Farcaster phone app: ether put on the address, and the send after it lost or never made", () => {
  const run = Bun.spawnSync([process.execPath, "test", "--timeout", "30000", join(import.meta.dir, "topped-up.case.tsx")], { cwd: join(import.meta.dir, "../../..") });
  const said = `${run.stdout}${run.stderr}`;
  expect(said).toMatch(/^ 0 fail$/m);
  expect(run.exitCode, said).toBe(0);
}, 240_000);
