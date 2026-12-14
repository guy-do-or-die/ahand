/**
 * The workflow that runs the watcher: GitHub matches a schedule by its text, so a cron line changed
 * in one place only would leave a job that never runs, and nobody would be told.
 */
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { REPO_ROOT } from "../../../apps/web/deploy.ts";

interface Workflow {
  on: { schedule: { cron: string }[] };
  permissions: Record<string, string>;
  concurrency: { group: string };
  jobs: Record<string, { if: string; permissions: Record<string, string>; steps: { run?: string; with?: Record<string, string>; env?: Record<string, string> }[] }>;
}
const workflow = Bun.YAML.parse(readFileSync(join(REPO_ROOT, ".github/workflows/watch.yml"), "utf8")) as Workflow;
const { look, day } = workflow.jobs as Record<"look" | "day", Workflow["jobs"][string]>;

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
  for (const job of [look, day]) expect(job.permissions).toEqual({ contents: "read", issues: "write" });
  const text = JSON.stringify(workflow);
  expect([...text.matchAll(/secrets\.(\w+)/g)].map((match) => match[1])).toEqual(["WATCH_ROBOT_KEY", "WATCH_ROBOT_KEY"]);
  expect(JSON.stringify(look)).not.toContain("secrets.");
});

test("the day carries on from the newest look's books, restored after its own so that no older copy stays", () => {
  const restored = day.steps.flatMap((step) => step.with?.["restore-keys"] ?? []);
  expect(restored).toEqual(["watch-day-", "watch-look-"]);
  const file = (job: typeof day, flag: string) => new RegExp(`${flag} "([^"]+)"`).exec(job.steps.map((step) => step.run ?? "").join("\n"))?.[1];
  expect(file(day, "--look")).toBe(file(look, "--memory")!);
});
