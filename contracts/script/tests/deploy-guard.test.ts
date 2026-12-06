/**
 * script/deploy-guard.sh: what it does with the record DeployGuard.s.sol wrote, deployments/<chainId>-guard.json.
 * Offline: a `forge` that writes the record the test gives and a `cast` that answers from the
 * environment stand in through FOUNDRY_BIN, on chain ids no network has. Run from the root:
 * `bun run test:records`.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CONTRACTS = resolve(import.meta.dir, "../..");
const DEPLOY = join(CONTRACTS, "script/deploy-guard.sh");

const FACTORY = "0x00000000000000000000000000000000000000f1";
const IMPL = "0x00000000000000000000000000000000000000f2";
const CORE = "0x00000000000000000000000000000000000000c0";
const MEASURE = "0x00000000000000000000000000000000000000d0";
const OTHER_CORE = "0x00000000000000000000000000000000000000c1";

// A forge that writes the record as DeployGuard.s.sol does, before the broadcast, and exits as told.
const FORGE = `#!/usr/bin/env bash
printf '%s' "$STUB_RECORD" >"deployments/$STUB_CHAIN-guard.json"
exit "\${STUB_FORGE_EXIT:-0}"
`;
// A cast that knows one chain: its id, which addresses have code, and what the factory answers.
const CAST = `#!/usr/bin/env bash
case $1 in
  chain-id) echo "$STUB_CHAIN" ;;
  code) if [[ " $STUB_WITH_CODE " == *" $2 "* ]]; then echo 0x6000; else echo 0x; fi ;;
  call)
    case $3 in
      "implementation()(address)") echo "$STUB_IMPL" ;;
      "core()(address)") echo "$STUB_CORE" ;;
      "measure()(address)") echo "$STUB_MEASURE" ;;
    esac
    ;;
esac
`;

describe("deploy-guard.sh", () => {
  const bin = mkdtempSync(join(tmpdir(), "ahand-deploy-guard-"));
  for (const [name, body] of [["forge", FORGE], ["cast", CAST]] as const) {
    writeFileSync(join(bin, name), body);
    chmodSync(join(bin, name), 0o755);
  }
  const written: string[] = [];
  afterAll(() => {
    rmSync(bin, { recursive: true, force: true });
    for (const path of written) rmSync(path, { force: true });
  });

  let next = 990_000_001;
  /** One run on a chain of its own: the record forge writes, the chain as cast sees it. */
  function deploy(o: { factoryCore?: string; withCode: string[]; forgeExit?: number; before?: string }) {
    const chain = next++;
    const out = join(CONTRACTS, `deployments/${chain}-guard.json`);
    written.push(out);
    if (o.before !== undefined) writeFileSync(out, o.before);
    const record = { chainId: chain, factory: FACTORY, implementation: IMPL, core: CORE, measure: MEASURE };
    const run = Bun.spawnSync(["bash", DEPLOY, "http://stub.invalid"], {
      cwd: CONTRACTS,
      env: {
        ...process.env,
        FOUNDRY_BIN: bin,
        STUB_CHAIN: String(chain),
        STUB_RECORD: JSON.stringify(record),
        STUB_FORGE_EXIT: String(o.forgeExit ?? 0),
        STUB_WITH_CODE: o.withCode.join(" "),
        STUB_IMPL: IMPL,
        STUB_CORE: o.factoryCore ?? CORE,
        STUB_MEASURE: MEASURE,
      },
    });
    return { out, record, code: run.exitCode, stdout: run.stdout.toString(), stderr: run.stderr.toString() };
  }

  test("keeps a record whose factory and implementation have code, over the record's Core and measure", () => {
    const run = deploy({ withCode: [FACTORY, IMPL] });
    expect(run.stderr).toBe("");
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("its implementation have code");
    expect(run.stdout).toContain("the factory is over the record's Core and measure");
    expect(JSON.parse(readFileSync(run.out, "utf8"))).toEqual(run.record);
  });

  test("removes a record whose factory or implementation has no code", () => {
    const run = deploy({ withCode: [FACTORY] });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain(`FAIL: no code at ${IMPL}`);
    expect(run.stderr).toContain("the deployment did not complete");
    expect(existsSync(run.out)).toBe(false);
  });

  test("removes a record over a factory that stands over another Core", () => {
    const run = deploy({ factoryCore: OTHER_CORE, withCode: [FACTORY, IMPL] });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("FAIL: the factory's core is not the record's core");
    expect(existsSync(run.out)).toBe(false);
  });

  test("puts back what stood in the record when the broadcast fails", () => {
    const before = JSON.stringify({ chainId: 1, factory: "earlier" });
    const run = deploy({ withCode: [FACTORY, IMPL], forgeExit: 1, before });
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("put back what stood in");
    expect(readFileSync(run.out, "utf8")).toBe(before);
  });
});
