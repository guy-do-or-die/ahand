/**
 * The watcher: looks at the money in Core and at the services the public site stands on, and says
 * what does not hold. It reads public things only and takes nothing from people (docs/watch.md).
 *
 *   bun infra/watch/watch.ts                 every check once, with what each saw; exit 1 when one does not hold
 *   bun infra/watch/watch.ts money           the money alone (no request to the site)
 *   bun infra/watch/watch.ts services        the services alone
 *   bun infra/watch/watch.ts day [date]      yesterday (UTC), or a date, in numbers
 *   bun infra/watch/watch.ts robot           a whole round on the test network, with WATCH_ROBOT_KEY
 *
 * `--site test` looks at the test site and its network instead of the site itself.
 *
 * `--memory FILE` (with look, day and robot) keeps what a look learnt for the next one. A trouble
 * then fails the run (exit 1) when it rings, not at every look. `day --look FILE` carries the books
 * on from a look's memory. With GITHUB_TOKEN and GITHUB_REPOSITORY each trouble is also an issue,
 * opened when it rings and closed when it is over. This is how .github/workflows/watch.yml runs it.
 * In a public log (GITHUB_ACTIONS) the money checks say which of them failed and no more.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";

import { aHandCoreAbi } from "@ahand/abi";
import { logWindowOf } from "@ahand/sdk";
import { privateKeyToAddress } from "viem/accounts";

import { REPO_ROOT, siteAddress, SITES, type SiteName } from "../../apps/web/deploy.ts";
import { dateOf, dayText, readDay } from "./day.ts";
import { need, said, type Found, type Patience } from "./found.ts";
import { githubIssues, type Issues } from "./issues.ts";
import { AGAIN_AFTER, AGAIN_UNTIL, DAY_WINDOW } from "./marks.ts";
import { decide, emptyMemory, inDoubt, readMemory, writeMemory, type Memory } from "./memory.ts";
import { flowsWith, freshness, isOf, judge, readTogether, type Books } from "./money.ts";
import { hostOf, sharedAnswer } from "./nodes.ts";
import { noRound, robotFound, robotKey } from "./robot.ts";
import { lookAtGas, lookAtPrivy, lookAtRelays, lookAtRpcs, lookAtSite, type Expected } from "./services.ts";
import { siteSettings, type Settings } from "./settings.ts";

const COMMANDS = ["look", "money", "services", "day", "robot"] as const;
type Command = (typeof COMMANDS)[number];

/** The machine's clock, in seconds: for what people's machines are compared with, never for a Hand. */
const now = () => Math.floor(Date.now() / 1000);

export async function lookAtMoney(settings: Settings, memory: Memory, patience?: Patience): Promise<Found[]> {
  const { nodes, money, marks } = settings;
  if (memory.books && !isOf(memory.books, money)) Object.assign(memory, { books: undefined, flows: [] });
  const { snapshot, found } = await readTogether(nodes, money, memory.books, { patience });
  if (snapshot) {
    memory.flows = flowsWith(memory.flows, snapshot.books);
    memory.books = snapshot.books;
  }
  return [...found, freshness(snapshot?.books, now()), ...judge(snapshot, money, marks, memory.flows)];
}

/** Core's newest Hand on the first node that says, when the money was not read. */
async function newestHand({ nodes, money }: Settings): Promise<number | undefined> {
  for (const { client } of nodes) {
    const count = await client.readContract({ address: money.core, abi: aHandCoreAbi, functionName: "handsCount" }).catch(() => undefined);
    if (count !== undefined) return Number(count);
  }
  return undefined;
}

/** Every service, or with `checks` only the parts those belong to. */
export async function lookAtServices(settings: Settings, memory: Memory, expected: Expected, checks?: readonly string[]): Promise<Found[]> {
  const { config, nodes } = settings;
  const part = async (name: string, look: () => Promise<Found[]>) => (!checks || checks.some((check) => check.startsWith(name)) ? look() : []);
  const site = async () => {
    const hand = memory.books?.hands ?? (await newestHand(settings));
    const { found, kept } = await lookAtSite(config, expected, { now: now(), kept: memory.kept, hand });
    memory.kept = kept;
    return found;
  };
  const parts = [
    part("site-", site),
    part("rpc:", () => lookAtRpcs(config, nodes, { now: now() })),
    part("relay:", () => lookAtRelays(config)),
    part("gas-", () => lookAtGas(config, nodes[0]!.client)),
    part("privy", () => lookAtPrivy(config)),
  ];
  return (await Promise.all(parts)).flat();
}

const git = (...args: string[]) => {
  const run = spawnSync("git", args, { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 1 << 24 });
  return run.status === 0 ? run.stdout : undefined;
};

/**
 * The memory a look carries on from. With none there it begins anew and says so: what rings only
 * after several looks in a row could never ring if no memory ever came back.
 */
export function beginFrom(file: string): { memory: Memory; found: Found } {
  const memory = readMemory(file);
  return { memory: memory ?? emptyMemory(), found: { check: "memory", what: "what the look before left is there to carry on from", holds: memory !== undefined } };
}

/** The head of main as the repository has it now, and the site's vercel.json at a commit this clone holds. */
function expectedOf(name: SiteName): Expected {
  const head = git("ls-remote", "origin", "refs/heads/main")?.slice(0, 40) ?? git("rev-parse", "origin/main")?.trim();
  need(head, "git does not say where main is");
  return { commit: head, vercelJson: (commit) => (/^[0-9a-f]{40}$/.test(commit) ? git("show", `${commit}:${SITES[name].root}/vercel.json`) : undefined) };
}

/** Yesterday, or `date`, as two nodes say it, with the books carried on from those of the last look. */
export async function lookAtDay(settings: Settings, books: Books | undefined, date: string | undefined, print: (text: string) => void, patience?: Patience): Promise<Found[]> {
  const key = robotKey(process.env.WATCH_ROBOT_KEY);
  const robot = key && privateKeyToAddress(key);
  const { nodes, money } = settings;
  const day = { check: "day", what: "two nodes say the same of the day's numbers" };
  const { snapshot, found } = await readTogether(nodes, money, books, { patience });
  if (!snapshot) return [{ ...day, holds: false, detail: found.find((each) => each.check === "chain-nodes")!.detail }];
  const which = date ?? dateOf(snapshot.books.time - 86_400);
  // Those that give the most blocks of logs at once first.
  const order = nodes.filter(({ client }) => logWindowOf(client) >= DAY_WINDOW).sort((a, b) => logWindowOf(b.client) - logWindowOf(a.client));
  const { value, by, odd, silent } = await sharedAnswer(order, (client) => readDay(client, money, snapshot.books, which, robot), patience);
  if (value) print(dayText(value));
  return [{ ...day, holds: value !== undefined, detail: [value ? `${which}, from ${by.map(hostOf).join(" and ")}` : which, ...odd, ...silent].join("; ") }];
}

/** One line a check: what should hold, whether it does, and what was seen, unless it is money in a public log. */
export function line(found: Found, isPublic: boolean): string {
  const state = found.holds === undefined ? "?   " : found.holds ? "ok  " : "NO  ";
  const detail = found.detail && !(found.quiet && isPublic) ? `  (${found.detail})` : "";
  return `${state}${found.check.padEnd(26)} ${found.what}${detail}`;
}

/** What an issue says: the check, what should hold, and where to see more. */
export function issueText(found: Found, run: string | undefined, site: SiteName): string {
  const own = site === "main" ? "" : ` --site ${site}`;
  return [
    `The check \`${found.check}\` of ${siteAddress(site)} failed. What should hold: ${found.what}.`,
    found.quiet ? `What it saw is not written here. In a clone, \`bun run watch${own}\` shows it.` : `Seen: ${found.detail ?? "nothing more"}`,
    ...(run ? [`Run: ${run}`] : []),
    "The watcher closes this issue when the check holds again.",
  ].join("\n\n");
}

/**
 * Tells what is new against the memory: opens an issue or adds to it, closes what is over. Returns
 * what rings. When GitHub does not take an issue the run still fails for what rings, which is the
 * alarm itself.
 */
export async function tell(found: readonly Found[], memory: Memory, issues: Issues | undefined, options: { at: string; site: SiteName; run?: string; print: (text: string) => void }): Promise<Found[]> {
  let open = new Map<string, number>();
  try {
    if (issues) open = await issues.open();
  } catch (error) {
    options.print(`the open issues could not be read: ${said(error)}`);
    issues = undefined;
  }
  const { troubles, ring, over } = decide(found, memory.troubles, new Set(open.keys()), options.at);
  memory.troubles = troubles;
  const tried = async (what: () => Promise<void>) => {
    try {
      await what();
    } catch (error) {
      options.print(`an issue could not be written: ${said(error)}`);
    }
  };
  for (const each of ring) {
    options.print(`RINGS ${each.check}`);
    const issue = open.get(each.check);
    if (issues) await tried(() => (issue === undefined ? issues!.create(each.check, issueText(each, options.run, options.site)) : issues!.comment(issue, issueText(each, options.run, options.site))));
  }
  for (const check of over) {
    options.print(`OVER  ${check}`);
    const issue = open.get(check);
    if (issues && issue !== undefined) {
      await tried(() => issues!.comment(issue, `It is over: the check holds again, or is no longer made.${options.run ? `\n\nRun: ${options.run}` : ""}`));
      await tried(() => issues!.close(issue));
    }
  }
  return ring;
}

/**
 * Tells what a look found and, since the next may be hours away, looks once more after a pause at
 * what is in doubt (`inDoubt`): a stumble is over by then, and what is down rings in this run.
 */
export async function tellLook(
  found: readonly Found[],
  memory: Memory,
  issues: Issues | undefined,
  options: { site: SiteName; run?: string; print: (text: string) => void; now: () => string; again: (checks: readonly string[]) => Promise<Found[]>; pauseMs?: number },
): Promise<Found[]> {
  const { print, now, again, pauseMs = AGAIN_AFTER * 1_000, ...rest } = options;
  const before = memory.at;
  memory.at = now();
  const ring = await tell(found, memory, issues, { ...rest, print, at: memory.at });
  const checks = inDoubt(found, memory.troubles, before, memory.at);
  if (!checks.length) return ring;
  print(`once more in ${Math.round(pauseMs / 1_000)} s: ${checks.join(", ")}`);
  await Bun.sleep(pauseMs);
  const second = await again(checks).catch((error): Found[] => (print(`the second look broke: ${said(error)}`), []));
  // Of the rest nothing is said, so nothing about it changes.
  const heard = found.map((each) => (checks.includes(each.check) && second.find(({ check }) => check === each.check)) || { ...each, holds: undefined });
  for (const each of heard) if (each.holds !== undefined) print(line(each, true));
  return [...ring, ...(await tell(heard, memory, issues, { ...rest, print, at: now() }))];
}

/** What a run stands on, apart from its words: a test plays a whole run with parts of its own and no network. */
export interface Parts {
  env: Readonly<Record<string, string | undefined>>;
  /** The machine's clock, in milliseconds. */
  clock: () => number;
  money: (settings: Settings, memory: Memory) => Promise<Found[]>;
  services: (settings: Settings, memory: Memory, site: SiteName, checks?: readonly string[]) => Promise<Found[]>;
  /** The pause before a second look, when it is not `AGAIN_AFTER`. */
  pauseMs?: number;
}
const PARTS: Parts = {
  env: process.env,
  clock: Date.now,
  money: lookAtMoney,
  services: async (settings, memory, site, checks) => lookAtServices(settings, memory, expectedOf(site), checks),
};

export async function main(argv: string[], { env, clock, money, services, pauseMs }: Parts = PARTS): Promise<number> {
  const started = clock();
  const words = [...argv];
  /** The word after a flag, taken out of `words`; "" when none follows. */
  const fileAfter = (flag: string) => {
    const at = words.indexOf(flag);
    return at < 0 ? undefined : (words.splice(at, 2)[1] ?? "");
  };
  const [file, lookFile, site = "main"] = [fileAfter("--memory"), fileAfter("--look"), fileAfter("--site") as SiteName | undefined];
  const command = (words[0] ?? "look") as Command;
  const wrong = !(site in SITES) || file === "" || lookFile === "" || (file && (command === "money" || command === "services")) || (lookFile && command !== "day");
  if (!COMMANDS.includes(command) || words.length > (command === "day" ? 2 : 1) || wrong || (words[1] && !/^\d{4}-\d{2}-\d{2}$/.test(words[1]))) {
    console.error("usage: bun infra/watch/watch.ts [money | services] | [look | day [YYYY-MM-DD] [--look FILE] | robot] [--memory FILE] [--site test]");
    return 2;
  }
  const isPublic = env.GITHUB_ACTIONS === "true";
  const settings = siteSettings(site);
  const { config } = settings;
  const begun = file ? beginFrom(file) : undefined;
  const memory = begun?.memory ?? emptyMemory();
  console.log(`aHand's watcher: ${config.chain.name}, ${config.site}, ${new Date(started).toISOString()}`);

  // The day and the round ring at their first failure, with a memory or without.
  const found: Found[] = begun && command === "look" ? [begun.found] : [];
  /** A part that breaks is a check that does not hold, not a run without it. */
  const part = async (name: string, look: () => Promise<Found[]>) => {
    try {
      found.push(...(await look()));
    } catch (error) {
      found.push({ check: `watcher:${name}`, what: "the watcher's own check runs to its end", holds: false, detail: said(error), quiet: name === "money" });
    }
  };
  if (command === "look" || command === "money") await part("money", () => money(settings, memory));
  if (command === "look" || command === "services") await part("services", () => services(settings, memory, site));
  if (command === "day") {
    await part("day", () =>
      lookAtDay(settings, lookFile ? readMemory(lookFile)?.books : undefined, words[1], (text) => {
        console.log(`\n${text}\n`);
        if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${text}\n`);
      }),
    );
  }
  if (command === "robot") {
    const key = robotKey(env.WATCH_ROBOT_KEY);
    const none = noRound(config, key);
    if (none) {
      console.log(`robot: ${none}`);
      return 0;
    }
    found.push(await robotFound(config, settings.nodes[0]!.client, key!));
  }

  for (const each of found) console.log(line(each, isPublic));
  if (!file) return found.some((each) => each.holds === false) ? 1 : 0;

  const run = env.GITHUB_RUN_ID ? `https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : undefined;
  const issues = env.GITHUB_TOKEN && env.GITHUB_REPOSITORY ? githubIssues({ repository: env.GITHUB_REPOSITORY, token: env.GITHUB_TOKEN, owner: env.GITHUB_REPOSITORY_OWNER, api: env.GITHUB_API_URL, site }) : undefined;
  const options = { site, run, print: console.log };
  const at = () => new Date(clock()).toISOString();
  const twice = command === "look" && clock() - started < AGAIN_UNTIL * 1_000;
  const ring = await (twice
    ? tellLook(found, memory, issues, { ...options, now: at, again: (checks) => services(settings, memory, site, checks), pauseMs })
    : tell(found, memory, issues, { ...options, at: at() }));
  const going = Object.entries(memory.troubles).filter(([check, trouble]) => trouble.rung && !ring.some((each) => each.check === check));
  for (const [check, trouble] of going) console.log(`going on since ${trouble.since}: ${check}`);
  writeMemory(file, memory);
  return ring.length ? 1 : 0;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`watch: ${said(error)}`);
      process.exit(1);
    },
  );
}
