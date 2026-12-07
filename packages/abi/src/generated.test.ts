import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { getContractAddress, keccak256, toHex } from "viem";

import { checkRecord, CORE_INITCODE_HASH, initcodeHashOf, PINNED_CORE_INITCODE_HASHES, readRecords } from "../plugins/deployments.js";
import { placeholderOf } from "./deployment.js";
import { aHandCoreAbi, aHandSignalsAbi, DEPLOYMENTS, mockUsdAbi } from "./generated.js";

const PACKAGE = join(import.meta.dirname, "..");
const CONTRACTS = join(PACKAGE, "../../contracts");
const artifactOf = (name: string) => join(CONTRACTS, `out/${name}.sol/${name}.json`);

// The same comparison as `bun run check:abi`, run with the tests and without git: @wagmi/cli, with
// this package's configuration, writes today what generated.ts holds.
describe("generated.ts", () => {
  test("is what @wagmi/cli writes from wagmi.config.ts today", () => {
    // Inside the package, where the configuration's imports (viem, @wagmi/cli) resolve.
    const cache = join(PACKAGE, "node_modules/.cache");
    mkdirSync(cache, { recursive: true });
    const scratch = mkdtempSync(join(cache, "generated-"));
    try {
      const out = join(scratch, "generated.ts");
      const config = join(scratch, "wagmi.config.ts");
      writeFileSync(
        config,
        `import config from ${JSON.stringify(join(PACKAGE, "wagmi.config.ts"))};\n` +
          `export default { ...config, out: ${JSON.stringify(out)} };\n`,
      );
      // From the package, as `bun run generate` runs it: its tsconfig and prettier settings apply.
      const result = Bun.spawnSync(["bunx", "--bun", "wagmi", "generate", "--config", config], { cwd: PACKAGE, stdout: "pipe", stderr: "pipe" });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      expect(readFileSync(out, "utf-8")).toBe(readFileSync(join(import.meta.dirname, "generated.ts"), "utf-8"));
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  test("holds the ABIs of forge's build", () => {
    expect(aHandCoreAbi).toStrictEqual(JSON.parse(readFileSync(artifactOf("AHandCore"), "utf-8")).abi);
    expect(aHandSignalsAbi).toStrictEqual(JSON.parse(readFileSync(artifactOf("AHandSignals"), "utf-8")).abi);
    expect(mockUsdAbi).toStrictEqual(JSON.parse(readFileSync(artifactOf("MockUSD"), "utf-8")).abi);
  });

  test("holds the deployment records, as parseDeployment reads them, and frozen", () => {
    const records = readRecords({ records: join(CONTRACTS, "deployments"), artifact: artifactOf("AHandCore"), pinned: PINNED_CORE_INITCODE_HASHES });
    expect(records.size).toBeGreaterThan(0);
    expect(DEPLOYMENTS).toStrictEqual(Object.fromEntries(records) as unknown as typeof DEPLOYMENTS);
    for (const record of Object.values(DEPLOYMENTS)) expect(Object.isFrozen(record)).toBe(true);
  });
});

// The plugin checks a record's values before it ships it, for every chain, not only Base Sepolia.
describe("a deployment record the plugin would ship", () => {
  const good = { ...DEPLOYMENTS[84532], chainId: 8453 };
  const built = good.initcodeHash;

  test("passes when it names the Core this tree builds, at its create2 address", () => {
    expect(() => checkRecord("8453.json", good, built)).not.toThrow();
  });

  test.each([
    ["another core", { ...good, core: "0x65aC707E2Ae7392583de5D6192C619F1d8862308" }, /core is .* but create2/],
    ["another factory", { ...good, factory: "0x0000000000FFe8B47B3e2130213B802212439497" }, /not the deterministic deployer/],
    ["another salt", { ...good, salt: keccak256(toHex("aHand.core/2")) }, /salt is/],
    ["another initcode", { ...good, initcodeHash: keccak256("0x00") }, /this tree builds hashes to/],
    ["a lowercase core", { ...good, core: good.core.toLowerCase() }, /core .* EIP-55 checksum/],
    ["a core with a wrong checksum", { ...good, core: "0x62b211dF8Cee1B1b30E2bC0E265dd22238C78251" }, /core .* EIP-55 checksum/],
  ])("refuses %s", (_, record, message) => {
    expect(() => checkRecord("8453.json", record as typeof good, built)).toThrow(message);
  });
});

// contracts/deployments/8453.json is a placeholder: the generation leaves Base out, and a placeholder
// filled in halfway stops it.
describe("a placeholder among the records", () => {
  const withRecords = (files: Record<string, unknown>) => {
    const dir = mkdtempSync(join(PACKAGE, "node_modules/.cache/records-"));
    for (const [name, value] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(value, null, 2));
    try {
      return readRecords({ records: dir, artifact: artifactOf("AHandCore"), pinned: PINNED_CORE_INITCODE_HASHES });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  test("is left out of DEPLOYMENTS", () => {
    expect(8453 in DEPLOYMENTS).toBe(false);
    expect([...withRecords({ "8453.json": placeholderOf(8453), "84532.json": DEPLOYMENTS[84532] }).keys()]).toEqual([84532]);
  });

  test("of another chain, or filled in halfway, stops the generation", () => {
    expect(() => withRecords({ "8453.json": placeholderOf(1) })).toThrow(/is the placeholder of chain 1/);
    expect(() => withRecords({ "8453.json": { ...placeholderOf(8453), deployBlock: 5 } })).toThrow(/core is the zero address/);
  });
});

// Base Sepolia and Ethereum Sepolia pin the Core this tree builds; the earlier Core of Base Sepolia is refused.
describe("the Core pinned per chain", () => {
  const read = (files: Record<string, unknown>) => {
    const dir = mkdtempSync(join(PACKAGE, "node_modules/.cache/records-"));
    for (const [name, value] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(value, null, 2));
    try {
      return readRecords({ records: dir, artifact: artifactOf("AHandCore"), pinned: PINNED_CORE_INITCODE_HASHES });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const base = DEPLOYMENTS[84532];
  const built = initcodeHashOf(artifactOf("AHandCore"));
  const of = (initcodeHash: `0x${string}`) =>
    getContractAddress({ opcode: "CREATE2", from: base.factory, salt: base.salt, bytecodeHash: initcodeHash });
  const sepolia = { ...base, chainId: 11155111, core: of(built), initcodeHash: built, tip: null };
  // The earlier Core of Base Sepolia, built before the audit's fixes (contracts/deployments/84532-history.json).
  const earlierInitcode = "0x9035af0b8f6d937b14a2ac5e4eb29ace1f3535ec773a7d3319ab8aeeaa0f97c8";
  const earlier = { ...base, core: of(earlierInitcode), initcodeHash: earlierInitcode, tip: null };

  test("Base Sepolia and Ethereum Sepolia name the Core this tree builds", () => {
    expect(built).toBe(CORE_INITCODE_HASH);
    expect(base.initcodeHash).toBe(CORE_INITCODE_HASH);
    expect(base.core).toBe("0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7");
    expect([...read({ "84532.json": base, "11155111.json": sepolia }).keys()]).toEqual([84532, 11155111]);
  });

  test("refuses the earlier Core on Base Sepolia and on Ethereum Sepolia", () => {
    expect(earlier.core).toBe("0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251");
    expect(() => read({ "84532.json": earlier })).toThrow(/84532.json: initcodeHash/);
    expect(() => read({ "11155111.json": { ...earlier, chainId: 11155111 } })).toThrow(/11155111.json: initcodeHash/);
  });
});
