/**
 * script/deploy.sh and script/deploy-signals.sh when the deployment stops half way: no record is
 * left that claims a contract the check has not seen, and one that stood there before is back. forge, cast and the chain are stand-ins here; nothing is sent. Run from the
 * root: `bun run test:records`.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CONTRACTS = resolve(import.meta.dir, "../..");
const scratch = mkdtempSync(join(tmpdir(), "ahand-deploy-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const placeholder = `{"chainId":8453,"core":"0x${"0".repeat(40)}","deployBlock":0}`;
const record = `{"chainId":8453,"core":"0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7","deployBlock":0}`;

/** deploy.sh with a forge that writes the record, as the real one does before it sends, and then does `then`. */
function deploy(name: string, then: string) {
  const dir = join(scratch, name);
  mkdirSync(dir);
  const out = join(dir, "8453.json");
  writeFileSync(out, placeholder);
  writeFileSync(join(dir, "forge"), `#!/usr/bin/env bash\nprintf '%s' '${record}' >"$DEPLOY_OUT"\n${then}\n`, { mode: 0o755 });
  writeFileSync(join(dir, "cast"), '#!/usr/bin/env bash\ncase $1 in chain-id) echo 8453;; block-number) echo 777;; *) exit 1;; esac\n', { mode: 0o755 });
  const run = Bun.spawnSync(["bash", join(CONTRACTS, "script/deploy.sh"), "http://127.0.0.1:1"], { env: { ...process.env, FOUNDRY_BIN: dir, DEPLOY_OUT: out } });
  return { code: run.exitCode, said: run.stderr.toString(), left: readFileSync(out, "utf8") };
}

describe("deploy.sh stopped half way", () => {
  test("by a failed broadcast: the placeholder is back, and the block before the run is said", () => {
    const run = deploy("failed", "exit 1");
    expect(run.code).toBe(1);
    expect(run.left).toBe(placeholder);
    expect(run.said).toContain("without --resume");
    expect(run.said).toContain("write 777 there");
  });

  test("by Ctrl-C, which reaches forge and the script at once: the placeholder is back all the same", () => {
    const run = deploy("interrupted", "kill -INT $PPID; kill -INT $$; sleep 5");
    expect(run.code).toBe(130);
    expect(run.left).toBe(placeholder);
    expect(run.said).toContain("write 777 there");
  });
});

describe("deploy-signals.sh stopped half way", () => {
  const earlier = `{"chainId":8453,"signals":"0x${"1".repeat(40)}","deployBlock":5}`;
  const later = `{"chainId":8453,"signals":"0x${"2".repeat(40)}","deployBlock":9}`;

  /** deploy-signals.sh over `before` (no file when undefined), with a forge that writes the record and then does `then`. */
  function deploySignals(name: string, before: string | undefined, then: string) {
    const dir = join(scratch, `signals-${name}`);
    mkdirSync(dir);
    const out = join(dir, "8453-signals.json");
    if (before !== undefined) writeFileSync(out, before);
    writeFileSync(join(dir, "forge"), `#!/usr/bin/env bash\nprintf '%s' '${later}' >"$DEPLOY_OUT"\n${then}\n`, { mode: 0o755 });
    writeFileSync(join(dir, "cast"), "#!/usr/bin/env bash\ncase $1 in chain-id) echo 8453;; block-number) echo 777;; *) exit 1;; esac\n", { mode: 0o755 });
    const run = Bun.spawnSync(["bash", join(CONTRACTS, "script/deploy-signals.sh"), "http://127.0.0.1:1"], {
      env: { ...process.env, FOUNDRY_BIN: dir, DEPLOY_OUT: out, DEPLOY_OVERWRITE: "true", SIGNALS_OWNER: `0x${"3".repeat(40)}` },
    });
    return { code: run.exitCode, said: run.stderr.toString(), left: existsSync(out) ? readFileSync(out, "utf8") : undefined };
  }

  for (const [how, then, code] of [
    ["a failed broadcast", "exit 1", 1],
    ["a check that finds nothing on the chain", "exit 0", 1],
    ["Ctrl-C", "kill -INT $PPID; kill -INT $$; sleep 5", 130],
  ] as const) {
    test(`by ${how}: the earlier record is back as it was, and where there was none, none is left`, () => {
      const over = deploySignals(`${how}-over`, earlier, then);
      expect(over.code).toBe(code);
      expect(over.left).toBe(earlier);
      expect(over.said).toContain("put back what stood in");
      expect(over.said).toContain("write 777 there");
      const fresh = deploySignals(`${how}-fresh`, undefined, then);
      expect(fresh.code).toBe(code);
      expect(fresh.left).toBeUndefined();
      expect(fresh.said).toContain("removed");
    });
  }
});
