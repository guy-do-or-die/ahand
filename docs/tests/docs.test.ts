/**
 * The documentation against the tree it describes. Each test holds one promise a page makes that
 * the code can break without anyone touching the page: the recipe for contracts/lib, the programs,
 * test-port variables and browser suites the README names, the stand's deployment file, the links
 * between pages, the paths and test titles they name, no test counts, Core's names on docs/core.md,
 * the glossary's words, the figures of the limits, defaults, deploy and how-it-works pages, the contract
 * tests the pages name, and the reviews page's hashes.
 * Run from the root: `bun run test:docs`.
 */
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { NETWORKS, aHandCoreAbi } from "@ahand/abi";
import { LONGEST_ROUTE, TX_BYTES_LIMIT, TX_GAS_LIMIT, shakesLeft, type Hand, type SignedShake } from "@ahand/sdk";
import { keccak256, stringToHex, zeroAddress, zeroHash } from "viem";
import { baseSepolia } from "viem/chains";

import { PUBLIC_NETWORKS, SITES } from "../../apps/web/deploy.ts";
import { LIMIT_COUNT } from "../../apps/web/src/screens/core/limits.ts";

const ROOT = resolve(import.meta.dir, "../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const README = read("README.md");

/** The current pages: the README and the pages at the top of docs/. The numbered folders are the history of the design. */
const PAGES = ["README.md", ...readdirSync(join(ROOT, "docs")).filter((name) => name.endsWith(".md")).map((name) => `docs/${name}`)].sort();

/** Every page of the repository, the numbered folders and the READMEs of its parts among them. */
const EVERY_PAGE = Bun.spawnSync(["git", "ls-files", "-z", "*.md"], { cwd: ROOT }).stdout.toString().split("\0").filter((path) => path !== "" && existsSync(join(ROOT, path)));

/** The pages in the numbered folders that say what holds now. */
const CURRENT_IN_FOLDERS = ["docs/30-architecture/sdk-and-link-protocol.md", "docs/30-architecture/subgraph.md", "docs/40-applications/README.md", "docs/50-implementation/README.md", "docs/50-implementation/testing.md", "docs/70-decisions/README.md"];

/** The pages that name every path from the repository's root. */
const FROM_ROOT = ["README.md", "docs/limits.md", "docs/defaults.md", "docs/runbook.md", "docs/deploy.md", "docs/core.md", "docs/glossary.md", "docs/how-it-works.md", "docs/app-duties.md", "docs/without-the-site.md", "docs/evidence.md", "docs/reviews.md"];

/** The configuration the site is built with. */
const SITE_CONFIG = `apps/web/src/config/${PUBLIC_NETWORKS[SITES.main.network].config}`;

/** Whether git ignores a path: a build's output (contracts/out, a dist folder) exists only after a build. */
function ignored(path: string): boolean {
  return Bun.spawnSync(["git", "check-ignore", "--no-index", path, `${path}/`], { cwd: ROOT }).exitCode === 0;
}

/** A Hand with only the terms the gas count reads. */
const handOf = (payoutGasK: number): Hand => ({ handId: 0n, raiser: zeroAddress, token: zeroAddress, rootKey: zeroAddress, payoutGasK, minClaimBps: 0, dataHash: zeroHash });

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
    expect(clones.length).toBe(3);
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

  test("the README names every program the checks call: Bun and Foundry at the versions CI sets up, jq and node", () => {
    const setup = read(".github/actions/setup/action.yml");
    const bun = /bun-version: (\S+)/.exec(setup)?.[1];
    const foundry = /foundry-toolchain@v1\s+with:\s+version: v(\S+)/.exec(setup)?.[1];
    expect(bun).toBeDefined();
    expect(foundry).toBeDefined();
    const start = README.indexOf("\n## What you need\n");
    expect(start).toBeGreaterThan(0);
    const need = README.slice(start, README.indexOf("\n## ", start + 1));
    expect(need).toContain(`[Bun](https://bun.sh) ${bun}`);
    expect(need).toContain(`[Foundry](https://getfoundry.sh) ${foundry}`);
    expect(need).toContain("`jq`");
    expect(need).toContain("`node`");
    // Each is still called: jq by the exit kit's self-test, node by the test of the Vercel Function.
    expect(read("contracts/exit/selftest.sh")).toContain("command -v jq");
    expect(read("apps/web/tests/vercel.test.ts")).toContain("process.env.NODE_BIN");
  });
});

describe("the README's state", () => {
  test("it names every record of a public network: Core's and Tip's, and Signals'", () => {
    const records = readdirSync(join(ROOT, "contracts/deployments")).filter((file) => /^\d+(-signals)?\.json$/.test(file) && !file.startsWith("31337"));
    const state = README.slice(README.indexOf("\n## State\n"), README.indexOf("\n## What you need\n"));
    expect(records.filter((file) => !state.includes(`](contracts/deployments/${file})`))).toEqual([]);
  });
});

describe("commands that need a deployment file", () => {
  test("manifest and core-check against a stand name the slot's file", () => {
    const stand = /ahand\.ts (manifest 31337|core-check --rpc http:\/\/(127\.0\.0\.1|localhost))/;
    const lines = PAGES.flatMap((page) => codeLines(read(page)).filter((line) => stand.test(line)).map((line) => `${page}: ${line}`));
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.filter((line) => !/--deployment contracts\/deployments\/31337-slot\d+\.json|STAND_SLOT=\d+/.test(line))).toEqual([]);
  });
});

describe("the tree", () => {
  test("every browser suite at the top of tests/e2e is named in the README", () => {
    const top = readdirSync(join(ROOT, "tests/e2e"), { withFileTypes: true });
    const specs = top.filter((entry) => entry.isFile() && entry.name.endsWith(".spec.ts")).map((entry) => entry.name);
    // lib holds the suites' helpers, not a suite.
    const folders = top.filter((entry) => entry.isDirectory() && entry.name !== "lib" && !ignored(`tests/e2e/${entry.name}`)).map((entry) => entry.name);
    expect(specs).toContain("shots.spec.ts");
    expect(folders).toContain("smoke");
    const missing = [...specs.filter((spec) => !README.includes(`\`${spec}\``)), ...folders.filter((dir) => !README.includes(`tests/e2e/${dir}`))];
    expect(missing).toEqual([]);
  });

  test("no page carries a test count that goes stale: docs/evidence.md names the check, never its result", () => {
    expect(read("docs/evidence.md")).toContain("Results are not written here: run the check.");
    const counts = /\b\d[\d ]*(?:files?, \d[\d ]* )?(?:tests|specs|test files|spec files)\b/;
    const pages = [...PAGES, ...["contracts", "packages", "apps", "infra", "tests"].flatMap((dir) => readdirSync(join(ROOT, dir)).map((name) => `${dir}/${name}/README.md`))].filter((path) => existsSync(join(ROOT, path)));
    const stale = pages.flatMap((page) =>
      read(page)
        .split("\n")
        .filter((line) => counts.test(line))
        .map((line) => `${page}: ${counts.exec(line)![0]}`),
    );
    expect(stale).toEqual([]);
  });
});

describe("pages", () => {
  test("every relative link points at a file that exists, and every anchor into a page at a heading of it", () => {
    const broken: string[] = [];
    expect(EVERY_PAGE).toContain("docs/README.md");
    for (const page of EVERY_PAGE) {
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

  test("the map names every page at the top of docs/, and a page in a numbered folder says at its top that it is history or, a decision, what of it holds", () => {
    const map = read("docs/README.md");
    expect(PAGES.filter((page) => page.startsWith("docs/") && page !== "docs/README.md" && !map.includes(`](${page.slice("docs/".length)})`))).toEqual([]);

    const folders = EVERY_PAGE.filter((page) => /^docs\/\d\d-/.test(page));
    expect(folders.length).toBeGreaterThan(CURRENT_IN_FOLDERS.length);
    const silent = folders.filter((page) => {
      const top = read(page).split("\n").slice(0, 6).join("\n");
      return !(page.includes("/70-decisions/0") ? /^(Now: |Superseded by )/m : /^> \*\*History\.\*\* /m).test(top);
    });
    expect(silent).toEqual(CURRENT_IN_FOLDERS);
  });

  test("a path named from the root exists, and a quoted test title stands in the test file of its cell", () => {
    const missing: string[] = [];
    for (const page of FROM_ROOT) {
      for (const line of read(page).split("\n")) {
        const paths = [...line.matchAll(/`((?:apps|packages|tests|contracts|infra|tools|docs|\.github)\/[^`\s]*)`/g)].map((m) => m[1]!);
        for (const path of paths) {
          if (/[<*{]/.test(path)) continue;
          const file = path.replace(/[:#].*$/, "");
          if (!existsSync(join(ROOT, file)) && !ignored(file)) missing.push(`${page}: ${path}`);
        }
        // In a table row, each cell's quoted titles must be found in a test file named in that cell.
        if (!line.startsWith("|")) continue;
        for (const cell of line.split("|")) {
          const files = [...cell.matchAll(/`((?:apps|packages|tests|contracts|infra|tools)\/[^`\s]*\.(?:test|spec)\.tsx?)`/g)].map((m) => read(m[1]!));
          if (files.length === 0) continue;
          for (const [, title] of cell.matchAll(/"([^"]{12,})"/g)) {
            if (!files.some((body) => body.includes(title!.replace(/…$/, "")))) missing.push(`${page}: "${title}"`);
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });

  test("Cyrillic stands only in the glossary", () => {
    for (const page of FROM_ROOT.filter((path) => path !== "docs/glossary.md")) expect(read(page), page).not.toMatch(/[\u0400-\u04ff]/);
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
    const hand = handOf;
    const route = section("Core");
    const own = JSON.parse(read(SITE_CONFIG)).defaults.payoutGasK as number;
    expect(route).toContain(`more than ${LONGEST_ROUTE} Shakes`);
    expect(route).toContain(`${spaced(TX_BYTES_LIMIT)} bytes and ${spaced(TX_GAS_LIMIT)} gas`);
    expect(route).toContain(`At 200 thousand gas per payout that is at most ${shakesLeft(hand(200), [])} paid Shakes`);
    expect(route).toContain(`at this site's default of ${own} thousand at most ${shakesLeft(hand(own), [])}`);
  });

  test("no limit speaks of the time before a launch that has been: Core and Signals are recorded on Base", () => {
    expect(BigInt(JSON.parse(read("contracts/deployments/8453.json")).core)).not.toBe(0n);
    expect(existsSync(join(ROOT, "contracts/deployments/8453-signals.json"))).toBe(true);
    expect(limits).not.toMatch(/before (the )?launch/i);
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
    for (const file of [SITE_CONFIG, "apps/web/src/config/base-sepolia.json", "apps/web/src/config/config.example.json"]) {
      expect(page, file).toContain(`${file.slice(file.lastIndexOf("/") + 1)}\``);
      const { minClaimBps, expiryDays, payoutGasK } = JSON.parse(read(file)).defaults;
      expect(page, file).toContain(`| \`minClaimBps\` | ${minClaimBps} | the giver keeps at least ${minClaimBps / 100}% `);
      expect(page, file).toContain(`| \`expiryDays\` | ${expiryDays} | the Hand is open for ${expiryDays} days`);
      expect(page, file).toContain(`| \`payoutGasK\` | ${payoutGasK} | each payout may use ${payoutGasK} thousand gas`);
    }
  });

  test("the table of the app's duties names the site's own configuration, with its values and its one token", () => {
    const page = read("docs/app-duties.md");
    const { defaults, tokens } = JSON.parse(read(SITE_CONFIG));
    expect([...new Set([...page.matchAll(/`(apps\/web\/src\/config\/[^`]+\.json)`/g)].map((match) => match[1]))]).toEqual([SITE_CONFIG]);
    expect(page).toContain(`\`expiryDays\` ${defaults.expiryDays} in \`${SITE_CONFIG}\``);
    expect(page).toContain(`\`payoutGasK\` ${defaults.payoutGasK} in \`${SITE_CONFIG}\``);
    expect(tokens).toHaveLength(1);
  });

  test("each of the three says the project has decided it: the share, the days and the payout gas", () => {
    const rows = read("docs/defaults.md").split("\n").filter((line) => /^\| `(minClaimBps|expiryDays|payoutGasK)` \|/.test(line));
    const decided = Object.fromEntries(rows.map((row) => [/`(\w+)`/.exec(row)![1], row.split("|").at(-2)!.trim()]));
    expect(decided).toEqual({ minClaimBps: "yes, by the project", expiryDays: "yes, by the project", payoutGasK: "yes, by the project" });
  });
});

describe("the two sites", () => {
  test("the test site's page says which network each stands on, as the build has it, and which of the two names Signals", () => {
    const page = read("docs/public-test-deployment.md");
    const nameOf = { base: "Base", "base-sepolia": "Base Sepolia" } as const;
    expect(page).toContain(`The site is on ${nameOf[SITES.main.network]} and the test site on ${nameOf[SITES.test.network]}, and each names the other`);
    const signalsOf = (site: keyof typeof SITES) => JSON.parse(read(`apps/web/src/config/${PUBLIC_NETWORKS[SITES[site].network].config}`)).signals;
    expect(page.includes("This file has none, as it names no `signals`")).toBe(signalsOf("test") === undefined);
  });

  test("it speaks of a Core that is not on its network as of any build's, in the screen's own words, since Core is recorded on Base Sepolia", () => {
    const page = read("docs/public-test-deployment.md");
    expect(BigInt(JSON.parse(read("contracts/deployments/84532.json")).core)).not.toBe(0n);
    expect(page).not.toMatch(/until Core is put on/i);
    const words = read("apps/web/src/i18n/common/en.ts");
    const said = (key: string) => new RegExp(`"${key.replaceAll(".", "\\.")}": "([^"]+)"`).exec(words)![1]!;
    expect(page).toContain(`A build whose Core is not on its network says so on every screen that reads Core ("${said("common.noCore.title").replace("{chain}", said("common.chain.84532"))}"`);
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

  test("the deployments page has one section for each network's record, and no two that disagree", () => {
    const page = read("contracts/deployments/README.md");
    const records = readdirSync(join(ROOT, "contracts/deployments")).filter((file) => /^\d+\.json$/.test(file) && !file.startsWith("31337"));
    expect([...page.matchAll(/^## `(\d+\.json)`/gm)].map((match) => match[1]!).sort()).toEqual(records.sort());
    for (const file of records) expect(page, file).toContain(JSON.parse(read(`contracts/deployments/${file}`)).core);
  });

  test("each package the advisories name is at the versions the lockfile holds, and the vitest UI is ruled out", () => {
    // `bun audit` asks the registry, so it is not run here: this holds the table to bun.lock, and a bump that
    // lifts an advisory fails until its row goes. A new advisory shows only in a fresh `bun audit`.
    const page = read("docs/deploy.md");
    const start = page.indexOf("\n## Advisories in dependencies\n");
    expect(start).toBeGreaterThan(0);
    const end = page.indexOf("\n## ", start + 1);
    const part = page.slice(start, end < 0 ? undefined : end);
    const lock = read("bun.lock");
    const rows = [...part.matchAll(/^\| `([^`]+)` \(([^)]+)\) \|/gm)].map(([, name, versions]) => ({ name: name!, versions: versions!.split(", ") }));
    expect(rows.map((row) => row.name).sort()).toEqual(["cross-spawn", "esbuild", "fflate", "glob", "minimatch", "path-to-regexp", "tar", "tinypool", "vite", "vitest", "ws", "zod"]);
    expect(rows.flatMap((row) => row.versions.filter((version) => !lock.includes(`["${row.name}@${version}"`)).map((version) => `${row.name}@${version}`))).toEqual([]);
    expect(part).toMatch(/[Nn]ever run the vitest UI/);
  });

  test("the replaced Cores are counted as the history holds them, the one just replaced is its last, and the remappings are foundry.toml's", () => {
    const page = read("docs/deploy.md");
    const words = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
    const { replaced } = JSON.parse(read("contracts/deployments/84532-history.json")) as { replaced: { address: string }[] };
    expect(page).toContain(`Base Sepolia has ${words[replaced.length]}.`);
    expect(page).toContain(`The earlier Core it replaced on Base Sepolia, \`${replaced.at(-1)!.address}\``);
    const remappings = /^remappings = \[\n([\s\S]*?)^\]/m.exec(read("contracts/foundry.toml"))![1]!.match(/^ {4}"/gm)!;
    expect(page).toContain(`names ${words[remappings.length]} relative ones`);
    expect(page).toContain("Core's source is published for its address on Base and on Base Sepolia, built with the settings of `contracts/deployments/8453.json` and `84532.json`");
    for (const chain of [8453, 84532]) expect(page).toContain(`https://repo.sourcify.dev/${chain}/${JSON.parse(read(`contracts/deployments/${chain}.json`)).core}`);
  });

  test("the line that rebuilds the initcode hash is the one /core prints", async () => {
    const { reproduceLine } = await import("../../apps/web/src/screens/core/facts.ts");
    expect(codeLines(read("docs/deploy.md"))).toContain(reproduceLine());
  });

  test("a current page names only addresses the records, the histories and the networks know, and a replaced Core only as earlier", () => {
    const records = readdirSync(join(ROOT, "contracts/deployments"));
    const own = records.filter((file) => /^\d+\.json$/.test(file) && !file.startsWith("31337")).map((file) => JSON.parse(read(`contracts/deployments/${file}`)));
    const signals = records.filter((file) => /^\d+-signals\.json$/.test(file) && !file.startsWith("31337")).map((file) => JSON.parse(read(`contracts/deployments/${file}`)));
    const histories = records.filter((file) => /^\d+-history\.json$/.test(file)).map((file) => JSON.parse(read(`contracts/deployments/${file}`)));
    const replaced = new Set<string>(histories.flatMap((h) => h.replaced.map((entry: { address: string }) => entry.address.toLowerCase())));
    const known = new Set<string>([
      ...own.flatMap((record) => [record.core, record.factory]),
      ...signals.flatMap((record) => [record.signals, record.meta]),
      ...histories.flatMap((h) => h.replaced.flatMap((entry: { address: string; deployer: string | null }) => [entry.address, entry.deployer ?? zeroAddress])),
      ...Object.values(NETWORKS).map((network) => network.usdc.address),
      ...JSON.parse(read("apps/web/src/config/base-sepolia.json")).tokens.map((token: { address: string }) => token.address),
      baseSepolia.contracts.multicall3.address,
    ].map((address) => address.toLowerCase()));
    known.delete(zeroAddress);
    const pages = [...PAGES, "contracts/deployments/history.md", ...["contracts", "packages", "apps", "infra"].flatMap((dir) => readdirSync(join(ROOT, dir)).map((name) => `${dir}/${name}/README.md`))].filter((path) => existsSync(join(ROOT, path)));
    const unknown: string[] = [];
    const asCurrent: string[] = [];
    for (const path of pages) {
      for (const line of read(path).split("\n")) {
        for (const [address] of line.matchAll(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/g)) {
          if (!known.has(address.toLowerCase())) unknown.push(`${path}: ${address}`);
          else if (replaced.has(address.toLowerCase()) && path !== "contracts/deployments/history.md" && !/earlier|replaced|previous/i.test(line)) asCurrent.push(`${path}: ${address}`);
        }
      }
    }
    expect(unknown).toEqual([]);
    expect(asCurrent).toEqual([]);
  });
});

describe("core", () => {
  test("every function, event and error of Core's ABI is on the page", () => {
    const page = read("docs/core.md");
    const names = [...new Set(aHandCoreAbi.filter((item) => "name" in item).map((item) => (item as { name: string }).name))];
    expect(names.length).toBeGreaterThan(40);
    expect(names.filter((name) => !new RegExp("`" + name + "[(`]").test(page))).toEqual([]);
  });
});

describe("glossary", () => {
  const page = read("docs/glossary.md");
  const catalogue = async (lang: "en" | "ru") => {
    const out: Record<string, string> = { ...(await import(`../../apps/web/src/i18n/common/${lang}.ts`)).default };
    for (const name of readdirSync(join(ROOT, "apps/web/src/screens"))) Object.assign(out, (await import(`../../apps/web/src/screens/${name}/${lang}.ts`)).default);
    return out;
  };

  test("each row's words stand in its key's message, in English and in Russian", async () => {
    const [en, ru] = [await catalogue("en"), await catalogue("ru")];
    const kit = read("apps/web/src/ui/words.data.ts");
    const rows = page.split("\n").filter((line) => /^\| [^-|]/.test(line) && !line.startsWith("| Concept"));
    expect(rows.length).toBeGreaterThan(25);
    const wrong: string[] = [];
    for (const row of rows) {
      const [, , english, russian, key] = row.split("|").map((cell) => cell.trim());
      const id = key!.replace(/`/g, "");
      if (!id.includes(".")) {
        if (!kit.includes(`${id}: "${english}"`) || !kit.includes(`${id}: "${russian}"`)) wrong.push(row);
        continue;
      }
      const has = (message: string | undefined, word: string) => message !== undefined && message.toLowerCase().includes(word.toLowerCase());
      if (!has(en[id], english!) || !has(ru[id], russian!)) wrong.push(row);
    }
    expect(wrong).toEqual([]);
  });

  test("the banned words are the words guard's", () => {
    const guard = read("apps/web/tests/guards/words.test.ts");
    const listOf = (name: string) => [...guard.slice(guard.indexOf(`const ${name}`), guard.indexOf("];", guard.indexOf(`const ${name}`))).matchAll(/\["([^"]+)", /g)].map((m) => m[1]!);
    const said = (lead: string) => page.split("\n").find((line) => line.startsWith(`- ${lead}: `))!.slice(lead.length + 4).replace(/\.$/, "").split(", ");
    expect(said("English")).toEqual(listOf("BANNED_EN"));
    expect(said("Russian")).toEqual(listOf("BANNED_RU"));
  });
});

describe("how it works", () => {
  test("the passes left after two paid passes, and the payouts of 10% and 5% of 40, are what the SDK and the arithmetic say", () => {
    const page = read("docs/how-it-works.md");
    const own = JSON.parse(read(SITE_CONFIG)).defaults.payoutGasK as number;
    const shake = (claimBps: number, nextClaimBps: number) => ({ shake: { claimBps, nextClaimBps } }) as unknown as SignedShake;
    expect(page).toContain(`each payout may use ${own} thousand gas`);
    expect(page).toContain(`passes left: ${shakesLeft(handOf(own), [shake(10_000, 9_000), shake(9_000, 8_500)])} more`);
    expect(page).toContain("| the first to pass it on | 10% | 4 |");
    expect(page).toContain("| the second | 5% | 2 |");
    expect(page).toContain("| the giver | 85% | 34 |");
  });

  test("the bundle is said to check its signatures and arithmetic with no network, and amounts to need the chain", () => {
    const page = read("docs/how-it-works.md");
    expect(page).toContain("The saved bundle checks its signatures and arithmetic with no network. Amounts need the chain");
    expect(page).toContain(`the bundle's events and views read "recorded" until \`--rpc\` re-reads them`);
    // What the SDK does: a row built on the file's events and views reads "recorded" offline, never true.
    expect(read("docs/sdk.md")).toContain('rows built on the file\'s events and views read `"recorded"`, never `true`');
    expect(read("packages/sdk/src/proof.ts")).toContain(`check.basis === "recorded" && check.verdict === true ? { ...check, verdict: "recorded" }`);
  });
});

describe("signals", () => {
  test("the page says who donates on the asking side while no asker is recorded, as the contract decides it", () => {
    const contract = read("contracts/src/AHandSignals.sol").replace(/\s+/g, " ");
    expect(contract).toContain("if (asker == address(0)) { if (dataHash != bytes32(0)) revert AskerNotRecorded(); asker = raiser; }");
    expect(read("docs/signals.md")).toContain("While it records nobody, that is the raiser of a Hand without data, and nobody on a Hand with data");
  });
});

describe("reviews", () => {
  const page = read("docs/reviews.md");

  test("each contract's SHA-256 on the reviews page is the hash of that file in this tree", () => {
    const rows = [...page.matchAll(/^\| `(contracts\/src\/[A-Za-z]+\.sol)` \| `([0-9a-f]{64})` \|/gm)];
    expect(rows.map((row) => row[1])).toEqual(["contracts/src/AHandCore.sol", "contracts/src/AHandTip.sol", "contracts/src/AHandSignals.sol"]);
    for (const [, path, hash] of rows) expect(createHash("sha256").update(readFileSync(join(ROOT, path!))).digest("hex"), path).toBe(hash!);
  });

  test("every contract test a current page names stands in contracts/test", () => {
    const tests = walk("contracts/test", (path) => path.endsWith(".sol")).map(read).join("\n");
    const namedOn = (path: string) => [...read(path).matchAll(/`((?:test|testFuzz)_[A-Za-z0-9_]+)`/g)].map((m) => m[1]!);
    for (const path of ["docs/reviews.md", "docs/signals.md"]) expect(namedOn(path).length, path).toBeGreaterThan(3);
    expect(PAGES.flatMap((path) => namedOn(path).filter((name) => !tests.includes(`function ${name}(`)).map((name) => `${path}: ${name}`))).toEqual([]);
  });
});
