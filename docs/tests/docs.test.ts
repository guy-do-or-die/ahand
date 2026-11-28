/**
 * The documentation against the tree it describes. Each test holds one promise a page makes that
 * the code can break without anyone touching the page: the recipe for contracts/lib, the test-port
 * variables, the links between pages, the figures of docs/limits.md and docs/defaults.md, and the
 * salt in docs/deploy.md. Run from the root: `bun run test:docs`.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { LONGEST_ROUTE, TX_BYTES_LIMIT, TX_GAS_LIMIT, passesLeft, type Hand } from "@ahand/sdk";
import { keccak256, stringToHex, zeroAddress, zeroHash } from "viem";

import { LIMIT_COUNT } from "../../apps/web/src/screens/core/limits.ts";

const ROOT = resolve(import.meta.dir, "../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const README = read("README.md");

/** The current pages: the README and the pages at the top of docs/. The numbered folders describe the earlier Core. */
const PAGES = ["README.md", ...readdirSync(join(ROOT, "docs")).filter((name) => name.endsWith(".md")).map((name) => `docs/${name}`)].sort();

function walk(dir: string, keep: (path: string) => boolean): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(ROOT, dir))) {
    const path = join(dir, name);
    if (/(^|\/)(node_modules|dist|view|\.run|out|cache|lib|test-results)$/.test(path)) continue;
    if (statSync(join(ROOT, path)).isDirectory()) out.push(...walk(path, keep));
    else if (keep(path)) out.push(path);
  }
  return out;
}

/** The lines inside ``` blocks of a page. */
function codeLines(text: string): string[] {
  const lines: string[] = [];
  let inside = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("```")) inside = !inside;
    else if (inside) lines.push(line);
  }
  return lines;
}

/** GitHub's anchor for a heading: lower case, punctuation dropped, spaces as dashes. */
function anchor(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} _-]/gu, "")
    .replace(/ /g, "-");
}

function anchorsOf(text: string): Set<string> {
  const out = new Set<string>();
  for (const line of text.split("\n")) {
    const heading = /^#{1,6} (.+)$/.exec(line);
    if (heading) out.add(anchor(heading[1]!.replace(/`/g, "")));
  }
  return out;
}

/** A number as the pages write it: thousands apart by a space. */
const spaced = (n: number) => n.toLocaleString("en-US").replace(/,/g, " ");

describe("a fresh clone builds from the README alone", () => {
  test("the README fetches contracts/lib with the libraries and versions CI fetches, before bun install", () => {
    const setup = read(".github/actions/setup/action.yml");
    const clones = [...setup.matchAll(/git clone [^\n]*--branch (\S+) (\S+) (contracts\/lib\/\S+)/g)];
    expect(clones.length).toBe(2);
    const install = README.indexOf("bun install");
    expect(install).toBeGreaterThan(0);
    for (const [, tag, url, dir] of clones) {
      const line = codeLines(README).find((l) => l.includes(`--branch ${tag} ${url} ${dir}`));
      expect(line, `README clones ${url} ${tag}`).toBeDefined();
      expect(README.indexOf(line!)).toBeLessThan(install);
    }
  });

  test("every port variable a test or the stand reads is named in the README", () => {
    const code = ["packages", "apps/web", "apps/view", "infra", "tools", "contracts/exit"].flatMap((dir) =>
      walk(dir, (path) => /\.(ts|tsx|sh)$/.test(path)),
    );
    const names = new Set<string>();
    for (const path of code) {
      for (const [name] of read(path).matchAll(/\b[A-Z][A-Z_]*(?:TEST_PORTS?|TEST_PORT_BASE|TEST_SLOTS|SELFTEST_PORT|STAND_PORT_BASE)\b/g)) names.add(name);
    }
    expect(names.size).toBeGreaterThan(5);
    expect([...names].filter((name) => !README.includes(`\`${name}\``)).sort()).toEqual([]);
  });
});

describe("pages", () => {
  test("every relative link points at a file that exists, and every anchor into a page at a heading of it", () => {
    const broken: string[] = [];
    for (const page of PAGES) {
      for (const [, target] of read(page).matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^(https?:|mailto:)/.test(target!)) continue;
        const [path, hash] = target!.split("#") as [string, string | undefined];
        const file = path === "" ? join(ROOT, page) : resolve(ROOT, dirname(page), path);
        if (!existsSync(file)) {
          broken.push(`${page} → ${target}`);
          continue;
        }
        if (hash && file.endsWith(".md") && !anchorsOf(readFileSync(file, "utf8")).has(hash)) broken.push(`${page} → ${target}`);
      }
    }
    expect(broken).toEqual([]);
  });

  test("headings take no full stop", () => {
    const stops = PAGES.flatMap((page) =>
      read(page)
        .split("\n")
        .filter((line) => /^#{1,6} .*\.$/.test(line))
        .map((line) => `${page}: ${line}`),
    );
    expect(stops).toEqual([]);
  });
});

describe("limits", () => {
  const limits = read("docs/limits.md");
  const section = (title: string) => {
    const start = limits.indexOf(`\n## ${title}\n`);
    expect(start, title).toBeGreaterThan(0);
    const end = limits.indexOf("\n## ", start + 1);
    return limits.slice(start, end < 0 ? undefined : end);
  };

  test("Core's part lists as many limits as /core does, numbered from 1, and the rest go on counting", () => {
    expect(section("Core").match(/^### \d+\. /gm)).toHaveLength(LIMIT_COUNT);
    const numbers = [...limits.matchAll(/^### (\d+)\. /gm)].map((match) => Number(match[1]));
    expect(numbers).toEqual(numbers.map((_, index) => index + 1));
  });

  test("the route's figures are the SDK's: the longest route, the transaction's limits and the paid Shakes at 200 and at the default", () => {
    const hand = (payoutGasK: number): Hand => ({ handId: 0n, raiser: zeroAddress, token: zeroAddress, rootKey: zeroAddress, payoutGasK, minClaimBps: 0, dataHash: zeroHash });
    const route = section("Core");
    const own = JSON.parse(read("apps/web/src/config/base-sepolia.json")).defaults.payoutGasK as number;
    expect(route).toContain(`more than ${LONGEST_ROUTE} Shakes`);
    expect(route).toContain(`${spaced(TX_BYTES_LIMIT)} bytes and ${spaced(TX_GAS_LIMIT)} gas`);
    expect(route).toContain(`At 200 thousand gas per payout that is at most ${passesLeft(hand(200), [])} paid Shakes`);
    expect(route).toContain(`at this site's default of ${own} thousand at most ${passesLeft(hand(own), [])}`);
  });

  test("the expiry cap is Core's", () => {
    const core = read("contracts/src/AHandCore.sol");
    const days = Number(/MAX_EXPIRY_PERIOD = (\d+) days;/.exec(core)?.[1]);
    expect(days).toBeGreaterThan(0);
    expect(section("Core")).toContain(`### 8. At most ${days} days at a time`);
  });
});

describe("defaults", () => {
  test("the three settings of a new Hand are the public build's and the example's", () => {
    const page = read("docs/defaults.md");
    for (const file of ["apps/web/src/config/base-sepolia.json", "apps/web/src/config/config.example.json"]) {
      const { minClaimBps, expiryDays, payoutGasK } = JSON.parse(read(file)).defaults;
      expect(page, file).toContain(`| \`minClaimBps\` | ${minClaimBps} | the helper keeps at least ${minClaimBps / 100}% `);
      expect(page, file).toContain(`| \`expiryDays\` | ${expiryDays} | the Hand is open for ${expiryDays} days`);
      expect(page, file).toContain(`| \`payoutGasK\` | ${payoutGasK} | each payout may use ${payoutGasK} thousand gas`);
    }
  });
});

describe("deploy", () => {
  test("the salt and the deployer are the script's and the deployment file's", () => {
    const page = read("docs/deploy.md");
    const salt = keccak256(stringToHex("aHand.core/1"));
    const record = JSON.parse(read("contracts/deployments/84532.json"));
    expect(record.salt).toBe(salt);
    expect(page).toContain(`# ${salt}`);
    expect(page).toContain(record.factory);
    expect(read("contracts/script/Deploy.s.sol")).toContain('SALT = keccak256("aHand.core/1")');
  });

  test("the line that rebuilds the initcode hash is the one /core prints", async () => {
    const { reproduceLine } = await import("../../apps/web/src/screens/core/facts.ts");
    expect(codeLines(read("docs/deploy.md"))).toContain(reproduceLine());
  });
});
