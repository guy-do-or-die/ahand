/**
 * The workflow that runs the watcher: GitHub matches a schedule by its text, so a cron line changed
 * in one place only would leave a job that never runs, and nobody would be told.
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "../../../apps/web/deploy.ts";
import { AGAIN_AFTER, AGAIN_UNTIL } from "../marks.ts";

interface Workflow {
  on: { schedule: { cron: string }[] };
  permissions: Record<string, string>;
  concurrency: { group: string };
  jobs: Record<string, { if: string; "timeout-minutes": number; permissions: Record<string, string>; steps: { run?: string; with?: Record<string, string>; env?: Record<string, string> }[] }>;
}
const workflow = Bun.YAML.parse(readFileSync(join(REPO_ROOT, ".github/workflows/watch.yml"), "utf8")) as Workflow;
const { look, "look-test": lookTest, day } = workflow.jobs as Record<"look" | "look-test" | "day", Workflow["jobs"][string]>;
const runs = (job: typeof day) => job.steps.map((step) => step.run ?? "").join("\n");

test("the daily schedule starts the day's job and no look, and every other schedule a look", () => {
  const [often, daily] = workflow.on.schedule.map((each) => each.cron) as [string, string];
  expect(workflow.on.schedule).toHaveLength(2);
  expect(look.if).toContain(`github.event.schedule != '${daily}'`);
  expect(day.if).toContain(`github.event.schedule == '${daily}'`);
  expect(workflow.concurrency.group).toContain(`github.event.schedule == '${daily}'`);
  // The site is asked no oftener than every fifteen minutes.
  const minutes = often.split(" ")[0]!.split(",").map(Number);
  expect(minutes.map((minute, i) => ((minutes[(i + 1) % minutes.length]! - minute + 60) % 60) >= 15)).not.toContain(false);
});

test("it may read the repository and write issues, and only the round and the numbers see the robot's key", () => {
  expect(workflow.permissions).toEqual({ contents: "read" });
  for (const job of [look, lookTest, day]) expect(job.permissions).toEqual({ contents: "read", issues: "write" });
  const text = JSON.stringify(workflow);
  expect([...text.matchAll(/secrets\.(\w+)/g)].map((match) => match[1])).toEqual(["WATCH_ROBOT_KEY", "WATCH_ROBOT_KEY"]);
  for (const job of [look, lookTest]) expect(JSON.stringify(job)).not.toContain("secrets.");
});

test("each site is looked at as often as the other, the test site with a memory of its own", () => {
  expect(lookTest.if).toBe(look.if);
  expect(runs(look)).not.toContain("--site");
  expect(runs(lookTest)).toContain("bun run watch look --site test ");
  const kept = (job: typeof day) => job.steps.flatMap((step) => step.with?.key ?? []).map((key) => key.split("$")[0]!);
  expect(new Set(kept(look))).toEqual(new Set(["watch-look-"]));
  // A cache is found by the beginning of its name, so neither name may begin the other.
  expect(new Set(kept(lookTest))).toEqual(new Set(["watch-test-look-"]));
  expect(lookTest.steps.flatMap((step) => step.with?.["restore-keys"] ?? [])).toEqual(["watch-test-look-"]);
  expect(/--memory "([^"]+)"/.exec(runs(lookTest))![1]).not.toBe(/--memory "([^"]+)"/.exec(runs(look))![1]);
});

test("a run that takes a second look has the time for it", () => {
  // The second look asks as much as the first at the most: every request to its end, some six minutes.
  const least = (AGAIN_UNTIL + AGAIN_AFTER) / 60 + 7;
  for (const job of [look, lookTest]) expect(job["timeout-minutes"]).toBeGreaterThanOrEqual(least);
});

test("the day carries on from the newest look's books, restored after its own so that no older copy stays", () => {
  const restored = day.steps.flatMap((step) => step.with?.["restore-keys"] ?? []);
  expect(restored).toEqual(["watch-day-", "watch-look-"]);
  const file = (job: typeof day, flag: string) => new RegExp(`${flag} "([^"]+)"`).exec(runs(job))?.[1];
  expect(file(day, "--look")).toBe(file(look, "--memory")!);
});
