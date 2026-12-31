/**
 * What rings and what does not: a trouble rings once after its looks, a new part of it rings
 * again, its end is told, and what could not be looked at changes nothing. Then the issues, against
 * a stand-in for GitHub, and what a public log says of money.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Found } from "../found.ts";
import { githubIssues } from "../issues.ts";
import { AGAIN_UNTIL } from "../marks.ts";
import { decide, emptyMemory, readMemory, writeMemory, type Memory } from "../memory.ts";
import type { SiteName } from "../../../apps/web/deploy.ts";
import { beginFrom, issueText, line, main, tell, tellLook } from "../watch.ts";

const found = (check: string, holds: boolean | undefined, more: Partial<Found> = {}): Found => ({ check, what: "it holds", holds, ...more });
const NONE: ReadonlySet<string> = new Set();

/** Looks a quarter of an hour apart, each with what it found; what rang and what was over at each. */
function looks(rows: Found[][], open = NONE): { ring: string[]; over: string[] }[] {
  let troubles: Memory["troubles"] = {};
  return rows.map((row, i) => {
    const told = decide(row, troubles, open, new Date(i * 15 * 60_000).toISOString());
    troubles = told.troubles;
    return { ring: told.ring.map((each) => each.check), over: told.over };
  });
}
const quiet = { ring: [], over: [] };

describe("decide", () => {
  test("money rings at the first look, once, and its end is told once", () => {
    const [bad, good] = [found("core-balance", false), found("core-balance", true)];
    expect(looks([[good], [bad], [bad], [bad], [good], [good], [bad]])).toEqual([quiet, { ring: ["core-balance"], over: [] }, quiet, quiet, { ring: [], over: ["core-balance"] }, quiet, { ring: ["core-balance"], over: [] }]);
  });

  test("a service that stumbles once does not ring; twice in a row it does, and two good looks end it", () => {
    const [bad, good] = [found("privy", false), found("privy", true)];
    expect(looks([[bad], [good], [bad], [bad], [bad], [good], [bad], [good], [good]])).toEqual([quiet, quiet, quiet, { ring: ["privy"], over: [] }, quiet, quiet, quiet, quiet, { ring: [], over: ["privy"] }]);
  });

  test("one relay rings only when it has been away for its time, at two looks at the least", () => {
    const told = looks(Array.from({ length: 10 }, () => [found("relay:a.example", false), found("relay:b.example", true)]));
    expect(told.map((each) => each.ring.length)).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 0, 0]);
    // Seen away once, however long ago the look before was: that look saw it well.
    expect(decide([found("relay:a.example", false)], {}, NONE, new Date().toISOString()).ring).toEqual([]);
  });

  test("a second payout that waits rings though the first one did; the same one does not", () => {
    const waiting = (marks: Record<string, number>) => [found("core-waiting", false, { marks })];
    expect(looks([waiting({ a: 1 }), waiting({ a: 1 }), waiting({ a: 1, b: 1 }), waiting({ b: 1 }), waiting({ b: 1 }), waiting({ a: 1, b: 1 })]).map((each) => each.ring.length)).toEqual([1, 0, 1, 0, 0, 1]);
  });

  test("the same trouble rings again each time it goes further, and not when it wavers by a step", () => {
    const short = (far: number) => [found("core-balance", false, { marks: { a: far } })];
    expect(looks([0, 0, 1, 1, 4, 3, 4, 3, 4, 5].map(short)).map((each) => each.ring.length)).toEqual([1, 0, 1, 0, 1, 0, 0, 0, 0, 1]);
  });

  test("a trouble mostly made good rings again when it grows again, though not past where it had been", () => {
    const short = (far: number) => [found("core-balance", false, { marks: { a: far } })];
    expect(looks([6, 0, 0, 3, 3, 4].map(short)).map((each) => each.ring.length)).toEqual([1, 0, 0, 1, 0, 1]);
  });

  test("what could not be looked at neither rings nor ends", () => {
    const [bad, unseen, good] = [found("core-balance", false), found("core-balance", undefined), found("core-balance", true)];
    expect(looks([[unseen], [bad], [unseen], [unseen], [bad], [good]])).toEqual([quiet, { ring: ["core-balance"], over: [] }, quiet, quiet, quiet, { ring: [], over: ["core-balance"] }]);
  });

  test("a check no longer made is over, but not because the watcher's own part broke", () => {
    const bad = found("privy", false);
    const broke = found("watcher:services", false);
    expect(looks([[bad], [bad], [broke], [bad], []])).toEqual([quiet, { ring: ["privy"], over: [] }, quiet, quiet, { ring: [], over: ["privy"] }]);
  });

  test("with the memory lost, an open issue says that a trouble has rung, and ends it; money rings once more, since how far it had gone is lost too", () => {
    const open = new Set(["core-balance", "privy"]);
    const bad = (far: number) => found("core-balance", false, { marks: { a: far } });
    const { ring, troubles } = decide([bad(3), found("privy", false)], {}, open, "now");
    expect(ring.map((each) => each.check)).toEqual(["core-balance"]);
    expect(decide([bad(3)], troubles, open, "later").ring).toEqual([]);
    expect(decide([bad(4)], troubles, open, "later").ring).toHaveLength(1);
    expect(decide([found("core-balance", true)], {}, open, "now").over).toEqual(["core-balance"]);
  });
});

const ends: (() => unknown)[] = [];
afterEach(() => {
  for (const end of ends.splice(0)) end();
});

describe("the memory", () => {
  test("is read back as written; an absent, cut short or other file is none", () => {
    const dir = mkdtempSync(join(tmpdir(), "ahand-watch-"));
    ends.push(() => rmSync(dir, { recursive: true }));
    const file = join(dir, "deeper/memory.json");
    expect(readMemory(file)).toBeUndefined();
    const memory: Memory = { ...emptyMemory(), troubles: { privy: { since: "now", bad: 1, good: 0, rung: false, marks: {} } } };
    writeMemory(file, memory);
    expect(readMemory(file)).toEqual(memory);
    for (const text of ['{"version":1,"flo', "[]", "null", '{"version":2}']) {
      writeFileSync(file, text);
      expect(readMemory(file)).toBeUndefined();
    }
  });
});

describe("tell", () => {
  /** A stand-in for GitHub's issues: who opened each, and what was said. */
  function github(options: { refuses?: boolean } = {}) {
    const rows: { number: number; title: string; state: string; user: { login: string }; said: string[]; assignees: string[] }[] = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        if (options.refuses) return new Response("{}", { status: 500 });
        if (request.headers.get("authorization") !== "Bearer token") return new Response("{}", { status: 401 });
        const [, , , , , number, comments] = new URL(request.url).pathname.split("/");
        const body = request.method === "GET" ? {} : ((await request.json()) as Record<string, never>);
        if (request.method === "GET") return Response.json(rows.filter((row) => row.state === "open"));
        if (!number) rows.push({ number: rows.length + 1, title: body.title!, state: "open", user: { login: "github-actions[bot]" }, said: [body.body!], assignees: body.assignees! });
        else if (comments) rows[Number(number) - 1]!.said.push(body.body!);
        else rows[Number(number) - 1]!.state = body.state!;
        return Response.json({});
      },
    });
    ends.push(() => server.stop(true));
    const issuesOf = (site: SiteName) => githubIssues({ repository: "some/where", token: "token", owner: "some", api: `http://127.0.0.1:${server.port}`, site });
    return { rows, issuesOf, issues: issuesOf("main") };
  }
  const look = (memory: Memory, issues: ReturnType<typeof githubIssues> | undefined, ...row: Found[]) => tell(row, memory, issues, { at: "now", site: "main", run: "https://run.example", print: () => {} });

  test("opens one issue for a trouble, adds a new part to it, and closes it at its end", async () => {
    const { rows, issues } = github();
    const memory = emptyMemory();
    const waiting = (...names: string[]) => found("core-waiting", false, { marks: Object.fromEntries(names.map((name) => [name, 1])), quiet: true, detail: "5 USDC for 0xabc" });
    expect(await look(memory, issues, waiting("a"))).toHaveLength(1);
    expect(await look(memory, issues, waiting("a"))).toHaveLength(0);
    expect(rows).toMatchObject([{ title: "watch: core-waiting", state: "open", assignees: ["some"] }]);
    expect(await look(memory, issues, waiting("a", "b"))).toHaveLength(1);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.said).toHaveLength(2);
    expect(rows[0]!.said.join()).not.toContain("0xabc");
    await look(memory, issues, found("core-waiting", true));
    expect(rows[0]).toMatchObject({ state: "closed", said: [expect.anything(), expect.anything(), expect.stringContaining("It is over")] });
    expect(memory.troubles).toEqual({});
  });

  test("the two sites' troubles never share an issue: the test site's is named after it, and its good looks leave the site's open", async () => {
    const { rows, issuesOf } = github();
    const at = (site: SiteName, memory: Memory, ...row: Found[]) => tell(row, memory, issuesOf(site), { at: "now", site, print: () => {} });
    const bad = found("core-balance", false, { quiet: true });
    await at("main", emptyMemory(), bad);
    // Not taken for one already told, and what it says of a clone is the test site's command.
    expect(await at("test", emptyMemory(), bad)).toHaveLength(1);
    expect(rows.map((row) => row.title)).toEqual(["watch: core-balance", "watch test: core-balance"]);
    expect(rows[1]!.said[0]).toContain("`bun run watch --site test`");
    await at("test", emptyMemory(), found("core-balance", true));
    expect(rows.map((row) => row.state)).toEqual(["open", "closed"]);
  });

  test("a stranger's issue of the same name is not the watcher's", async () => {
    const { rows, issues } = github();
    rows.push({ number: 1, title: "watch: core-balance", state: "open", user: { login: "stranger" }, said: [], assignees: [] });
    expect(await look(emptyMemory(), issues, found("core-balance", false))).toHaveLength(1);
    expect(rows).toHaveLength(2);
    await look(emptyMemory(), issues, found("core-balance", true));
    expect(rows.map((row) => row.state)).toEqual(["open", "closed"]);
  });

  /** A look and, when one is taken, the second look of the same run. */
  async function run(memory: Memory, issues: ReturnType<typeof githubIssues> | undefined, first: Found[], second: () => Promise<Found[]>) {
    const asked: (readonly string[])[] = [];
    const said: string[] = [];
    const ring = await tellLook(first, memory, issues, { site: "main", now: () => new Date().toISOString(), print: (text) => void said.push(text), again: (checks) => (asked.push(checks), second()), pauseMs: 0 });
    return { asked, said, ring: ring.map((each) => each.check) };
  }

  test("a service the app has one of, down at both looks of a run, rings in it with one issue; what it says is the second look's", async () => {
    const { rows, issues } = github();
    const memory = emptyMemory();
    const first = [found("core-balance", false, { quiet: true }), found("site-files", false, { detail: "early" }), found("relay:a.example", false), found("site-card", true)];
    const { asked, ring } = await run(memory, issues, first, async () => [found("site-files", false, { detail: "late" }), found("site-card", false)]);
    expect(asked).toEqual([["site-files"]]);
    expect(ring).toEqual(["core-balance", "site-files"]);
    expect(rows.map((row) => [row.title, row.said.length])).toEqual([["watch: core-balance", 1], ["watch: site-files", 1]]);
    expect(rows[1]!.said[0]).toContain("Seen: late");
    // The relay was looked at once, and what the second look saw of a check that held is not told.
    expect(memory.troubles["relay:a.example"]).toMatchObject({ bad: 1, rung: false });
    expect(memory.troubles["site-card"]).toBeUndefined();
    // Known now: no second look, and no second ring.
    delete memory.at;
    expect(await run(memory, issues, [found("site-files", false)], async () => [])).toMatchObject({ asked: [], ring: [] });
  });

  test("a stumble that is over at the second look is forgotten; a second look that breaks or is turned away leaves it for the next look", async () => {
    const bad = [found("privy", false)];
    const memory = emptyMemory();
    expect((await run(memory, undefined, bad, async () => [found("privy", true)])).ring).toEqual([]);
    expect(memory.troubles).toEqual({});
    for (const second of [async () => [found("privy", undefined)], async () => [], () => Promise.reject(new Error("no answer"))]) {
      const left = emptyMemory();
      expect((await run(left, undefined, bad, second)).ring).toEqual([]);
      expect(left.troubles.privy).toMatchObject({ bad: 1, rung: false });
      expect((await run(left, undefined, bad, second)).ring).toEqual(["privy"]);
    }
  });

  test("rings without GitHub, and when GitHub refuses", async () => {
    expect(await look(emptyMemory(), undefined, found("core-balance", false))).toHaveLength(1);
    expect(await look(emptyMemory(), github({ refuses: true }).issues, found("core-balance", false))).toHaveLength(1);
  });
});

describe("a look with no memory to carry on from", () => {
  test("is told: what must fail twice in a row could never ring otherwise; with a memory again it is over", async () => {
    const dir = mkdtempSync(join(tmpdir(), "ahand-watch-"));
    ends.push(() => rmSync(dir, { recursive: true }));
    const file = join(dir, "look.json");
    const look = async () => {
      const { memory, found: begun } = beginFrom(file);
      const said: string[] = [];
      await tell([begun, found("chain-nodes", false)], memory, undefined, { at: "now", site: "main", print: (text) => void said.push(text) });
      return { memory, said };
    };
    expect((await look()).said).toEqual(["RINGS memory"]);
    const { memory, said } = await look();
    expect(said).toEqual(["RINGS memory"]);
    writeMemory(file, memory);
    expect((await look()).said).toEqual(["RINGS chain-nodes", "OVER  memory"]);
  });
});

describe("a whole run of `look`", () => {
  /** One run as the workflow starts it, `tookSeconds` long before anything is told, with privy down. */
  async function run(site: SiteName, tookSeconds: number) {
    const dir = mkdtempSync(join(tmpdir(), "ahand-watch-"));
    const log = spyOn(console, "log").mockImplementation(() => {});
    ends.push(() => rmSync(dir, { recursive: true }), () => log.mockRestore());
    const file = join(dir, "look.json");
    writeMemory(file, emptyMemory());
    let clock = Date.parse("2026-12-24T00:57:00Z");
    const asked: unknown[] = [];
    const code = await main(["look", "--site", site, "--memory", file], {
      env: {},
      clock: () => clock,
      money: async () => ((clock += tookSeconds * 1_000), [found("core-balance", true)]),
      services: async (_settings, _memory, of, checks) => (asked.push([of, checks]), [found("privy", false), found("site-files", true)]),
      pauseMs: 0,
    });
    return { code, asked, trouble: readMemory(file)!.troubles.privy };
  }

  test("looks once more at what is down, on the same site, rings, fails and remembers it", async () => {
    for (const site of ["main", "test"] as const) {
      expect(await run(site, AGAIN_UNTIL - 1)).toMatchObject({ code: 1, asked: [[site, undefined], [site, ["privy"]]], trouble: { bad: 2, rung: true } });
    }
  });

  test("takes no second look when the first took too long: the trouble is kept for the next run", async () => {
    expect(await run("main", AGAIN_UNTIL)).toMatchObject({ code: 0, asked: [["main", undefined]], trouble: { bad: 1, rung: false } });
  });
});

describe("what is said in public", () => {
  const money = found("core-balance", false, { quiet: true, detail: "9 USDC held, 10 USDC owed" });

  test("of money, only which check failed; of a service, what was seen", () => {
    expect(line(money, true)).toMatch(/^NO {2}core-balance +it holds$/);
    expect(line(money, false)).toContain("9 USDC held");
    expect(issueText(money, undefined, "main")).not.toContain("9 USDC");
    const relay = found("relay:a.example", false, { detail: "no answer" });
    expect(line(relay, true)).toContain("no answer");
    expect(issueText(relay, undefined, "main")).toContain("no answer");
  });

  test("what could not be looked at is not said to hold", () => {
    expect(line(found("core-balance", undefined), true)).toStartWith("?");
  });
});
