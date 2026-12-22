/**
 * The deployment record of Base Sepolia (contracts/deployments/84532.json) is the one place where
 * Core's address, Tip's and the hash of Core's initcode are decided. Base's record names the same
 * Core and Tip, and the SDK reads the record through `@ahand/abi`. What cannot read it (the site's
 * configuration, the exit kit, the pages, the pins that hold the record to the code) repeats them.
 *
 *   bun tools/addresses.ts          # no file repeats the values of the Core replaced last
 *   bun tools/addresses.ts write    # after a redeployment: the replaced values become the record's
 *
 * After `write`: `bun run --cwd packages/abi generate`, the whitepaper's pages, `bun apps/web/deploy.ts write`.
 * A page may still name a replaced Core as an earlier one, and the docs test holds each to that.
 */
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const RECORD = "contracts/deployments/84532.json";
const HISTORY = "contracts/deployments/84532-history.json";
/** The test that holds the last entry of the history names it on purpose. */
const HISTORY_TEST = "contracts/test/Deploy.t.sol";

interface Named {
  core: string;
  tip?: string | null;
  initcodeHash: string;
}

/** What stood in the record before, each with what stands there now. */
export function replacements(record: Named, last: Named): [string, string][] {
  const pairs: [string, string | null | undefined][] = [
    [last.core, record.core],
    [last.initcodeHash, record.initcodeHash],
    ...(last.tip ? [[last.tip, record.tip] as [string, string | null | undefined]] : []),
  ];
  return pairs.filter((pair): pair is [string, string] => typeof pair[1] === "string" && pair[0].toLowerCase() !== pair[1].toLowerCase());
}

/** The lines of `text` that name a replaced value, in any case of its letters. */
export function stale(text: string, pairs: readonly [string, string][]): number[] {
  const old = pairs.map(([before]) => before.toLowerCase());
  return text.split("\n").flatMap((line, at) => (old.some((value) => line.toLowerCase().includes(value)) ? [at + 1] : []));
}

export function renewed(text: string, pairs: readonly [string, string][]): string {
  return pairs.reduce((now, [before, after]) => now.replace(new RegExp(before, "gi"), after), text);
}

/** Every tracked file that repeats the values by hand: not the records, their history, or what is generated from them. */
function files(): string[] {
  const listed = spawnSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 << 20 });
  if (listed.status !== 0) throw new Error(`git ls-files: ${listed.stderr}`);
  return listed.stdout.split("\0").filter((path) => path !== "" && path !== HISTORY_TEST && !/^contracts\/deployments\/(\d+(-\w+)?\.json|history\.md)$/.test(path));
}

function main(argv: string[]): number {
  if (argv.length > 1 || (argv[0] !== undefined && argv[0] !== "write")) {
    console.error("usage: bun tools/addresses.ts [write]");
    return 2;
  }
  const history = JSON.parse(readFileSync(join(ROOT, HISTORY), "utf8")) as { replaced: { record: Named | null }[] };
  const last = history.replaced.at(-1)?.record;
  if (!last) throw new Error(`${HISTORY}: its last entry has no record`);
  const pairs = replacements(JSON.parse(readFileSync(join(ROOT, RECORD), "utf8")) as Named, last);
  let found = 0;
  for (const path of files()) {
    let text: string;
    try {
      text = readFileSync(join(ROOT, path), "utf8");
    } catch {
      continue; // a link to a folder, or a file removed and not committed yet
    }
    const lines = stale(text, pairs);
    if (lines.length === 0) continue;
    if (argv[0] === "write") {
      writeFileSync(join(ROOT, path), renewed(text, pairs));
      console.log(`addresses: wrote ${path}`);
    } else if (!path.endsWith(".md")) {
      found += 1;
      console.error(`addresses: ${path}:${lines.join(",")} names the Core replaced last, its Tip or its initcode hash. Run: bun tools/addresses.ts write`);
    }
  }
  return found > 0 ? 1 : 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
