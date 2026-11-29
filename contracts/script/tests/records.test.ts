/**
 * The histories of replaced contracts (contracts/deployments/history.md) and script/retire.sh, which
 * adds to them. Offline: script/check-history.sh holds a history against its chain. Run from the
 * root: `bun run test:records`.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { getAddress } from "viem";

const CONTRACTS = resolve(import.meta.dir, "../..");
const RECORDS = join(CONTRACTS, "deployments");
const RETIRE = join(CONTRACTS, "script/retire.sh");

interface Entry {
  contract: string;
  address: string;
  replacedBy: string;
  deployTx: string | null;
  deployBlock: number | null;
  deployer: string | null;
  commit: string | null;
  built: "initcode" | "runtime" | null;
  runtimeHash: string;
  record: { chainId: number; core: string; runtimeHash: string; commit: string | null } | null;
}
interface History {
  format: number;
  chainId: number;
  replaced: Entry[];
}

const read = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;
const histories = readdirSync(RECORDS)
  .map((file) => ({ file, match: /^(\d+)-history\.json$/.exec(file) }))
  .filter(({ match }) => match !== null)
  .map(({ file, match }) => ({ file, chainId: Number(match![1]), history: read<History>(join(RECORDS, file)) }));

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const checksummed = (value: string) => getAddress(value) === value;

describe("the histories of replaced contracts", () => {
  test("Base Sepolia has one", () => {
    expect(histories.map(({ file }) => file)).toContain("84532-history.json");
  });

  for (const { file, chainId, history } of histories) {
    test(`${file}: format 1, of the chain its name gives, every entry in the fields of history.md`, () => {
      expect(history.format).toBe(1);
      expect(history.chainId).toBe(chainId);
      expect(history.replaced.length).toBeGreaterThan(0);
      for (const entry of history.replaced) {
        expect(Object.keys(entry).sort()).toEqual(
          ["address", "built", "commit", "contract", "deployBlock", "deployTx", "deployer", "record", "replacedBy", "runtimeHash"].sort(),
        );
        expect(entry.contract).toBe("AHandCore");
        expect([entry.address, entry.replacedBy, ...(entry.deployer ? [entry.deployer] : [])].every(checksummed)).toBe(true);
        expect(entry.deployTx === null || /^0x[0-9a-f]{64}$/.test(entry.deployTx)).toBe(true);
        expect(entry.deployBlock === null || (Number.isInteger(entry.deployBlock) && entry.deployBlock > 0)).toBe(true);
        expect(entry.commit === null || /^[0-9a-f]{40}$/.test(entry.commit)).toBe(true);
        expect([null, "initcode", "runtime"]).toContain(entry.built);
        expect(entry.built === null || entry.commit !== null).toBe(true);
        expect(entry.runtimeHash).toMatch(/^0x[0-9a-f]{64}$/);
        if (entry.record !== null) {
          expect(same(entry.record.core, entry.address) && entry.record.chainId === chainId).toBe(true);
          expect(entry.record.runtimeHash).toBe(entry.runtimeHash);
        }
      }
    });

    test(`${file}: one line from the first Core to the Core of ${chainId}.json, no address twice, blocks in order`, () => {
      const current = read<{ core: string }>(join(RECORDS, `${chainId}.json`)).core;
      const addresses = history.replaced.map((entry) => entry.address);
      expect(history.replaced.map((entry) => entry.replacedBy)).toEqual([...addresses.slice(1), current]);
      expect(new Set(addresses.map((a) => a.toLowerCase())).size).toBe(addresses.length);
      expect(addresses.some((a) => same(a, current))).toBe(false);
      const blocks = history.replaced.map((entry) => entry.deployBlock).filter((block) => block !== null);
      expect(blocks).toEqual([...blocks].sort((a, b) => a - b));
    });
  }
});

describe("retire.sh", () => {
  const scratch = mkdtempSync(join(tmpdir(), "ahand-retire-"));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  const sepolia = read<History>(join(RECORDS, "84532-history.json"));
  const earlier = sepolia.replaced.at(-1)!.record!;
  const current = read<{ core: string; chainId: number }>(join(RECORDS, "84532.json"));
  const retire = (old: string, now: string) => Bun.spawnSync(["bash", RETIRE, old, now], { cwd: CONTRACTS });

  /** A folder with the earlier record as `old.json`, the current one as `84532.json`, and the history given. */
  function folder(name: string, history?: unknown) {
    const dir = join(scratch, name);
    Bun.spawnSync(["mkdir", "-p", dir]);
    writeFileSync(join(dir, "old.json"), JSON.stringify(earlier));
    copyFileSync(join(RECORDS, "84532.json"), join(dir, "84532.json"));
    if (history !== undefined) writeFileSync(join(dir, "84532-history.json"), JSON.stringify(history));
    return dir;
  }

  test("writes the history when there is none, with the old record as its one entry", () => {
    const dir = folder("fresh");
    expect(retire(join(dir, "old.json"), join(dir, "84532.json")).exitCode).toBe(0);
    const written = read<History>(join(dir, "84532-history.json"));
    expect(written.format).toBe(1);
    expect(written.chainId).toBe(84532);
    expect(written.replaced).toEqual([
      {
        contract: "AHandCore",
        address: earlier.core,
        replacedBy: current.core,
        deployTx: null,
        deployBlock: null,
        deployer: null,
        commit: earlier.commit,
        built: "initcode",
        runtimeHash: earlier.runtimeHash,
        record: earlier,
      },
    ] as never);
  });

  test("adds at the end of a history that ends at the Core being replaced", () => {
    const before = { ...sepolia, replaced: sepolia.replaced.slice(0, -1) };
    const dir = folder("append", before);
    expect(retire(join(dir, "old.json"), join(dir, "84532.json")).exitCode).toBe(0);
    const written = read<History>(join(dir, "84532-history.json"));
    expect(written.replaced.slice(0, -1)).toEqual(before.replaced);
    expect(written.replaced.at(-1)!.address).toBe(earlier.core);
  });

  test("adds nothing when both records name the same Core", () => {
    const dir = folder("same");
    const run = retire(join(dir, "84532.json"), join(dir, "84532.json"));
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString()).toContain("nothing replaced");
    expect(readdirSync(dir)).not.toContain("84532-history.json");
  });

  test("refuses a history that ends elsewhere, and records of two chains", () => {
    const dir = folder("elsewhere", sepolia);
    const run = retire(join(dir, "old.json"), join(dir, "84532.json"));
    expect(run.exitCode).toBe(1);
    expect(run.stderr.toString()).toContain(`ends at ${current.core}, not at ${earlier.core}`);
    expect(read<History>(join(dir, "84532-history.json"))).toEqual(sepolia);

    const other = folder("chains");
    writeFileSync(join(other, "old.json"), JSON.stringify({ ...earlier, chainId: 8453 }));
    expect(retire(join(other, "old.json"), join(other, "84532.json")).stderr.toString()).toContain("is a record of chain 8453");
  });

  test("leaves built null when the old record names no clean commit", () => {
    const dir = folder("dirty");
    writeFileSync(join(dir, "old.json"), JSON.stringify({ ...earlier, dirty: true }));
    expect(retire(join(dir, "old.json"), join(dir, "84532.json")).exitCode).toBe(0);
    expect(read<History>(join(dir, "84532-history.json")).replaced[0]!.built).toBeNull();
  });
});
