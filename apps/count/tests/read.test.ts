import { expect, test } from "bun:test";

import { addOne, ALL, dayKey, MAX_EVENTS } from "../src/store.ts";
import { daysBack, readCounts, report } from "../src/read.ts";
import { memoryStore } from "./store.ts";

/** What the owner's tool prints, from a store written as the server writes it. */

const NOW = Date.parse("2026-12-14T23:59:59Z");

test("days, steps as funnels, reasons and crashes by build, each with its total", async () => {
  const { command } = memoryStore();
  const add = async (day: string, field: string, times: number) => {
    for (let i = 0; i < times; i++) await addOne(command, day, field);
  };
  await add("2026-12-13", "seen|||raise|", 4);
  await add("2026-12-14", "seen|||raise|", 12);
  await add("2026-12-14", "raise-begun|||raise|", 5);
  await add("2026-12-14", "raised|||raise|", 2);
  await add("2026-12-14", "not-sent|rejected||raise|", 3);
  await add("2026-12-14", "lcp|good||landing|", 1);
  await add("2026-12-13", "crash|TypeError|assets/a.js:1:2|hand|aaaaaaaaaaaa", 1);
  await add("2026-12-14", "crash|Error||my|older", 2);
  await add("2026-12-11", "raised|||raise|", 9);

  const days = daysBack(3, NOW);
  expect(days).toEqual(["2026-12-12", "2026-12-13", "2026-12-14"]);
  expect(report(days, await readCounts(command, days)).join("\n")).toBe(`Counts by day (UTC), 2026-12-12 to 2026-12-14. Each is a number of times, never of people.

Screens opened
         12-12  12-13  12-14  all
  raise      ·      4     12   16

Raising
                    12-12  12-13  12-14  all
  screen opened         ·      4     12   16
  first word typed      ·      ·      5    5
  raised                ·      ·      2    2

Not sent or lost, by screen and reason
                   12-12  12-13  12-14  all
  raise  rejected      ·      ·      3    3

Speed (LCP of the page, INP, CLS)
             12-12  12-13  12-14  all
  lcp  good      ·      ·      1    1

Crashes, by build, class, place and screen
                                                  12-12  12-13  12-14  all
  older  Error  place not kept  my                    ·      ·      2    2
  aaaaaaaaaaaa  TypeError  assets/a.js:1:2  hand      ·      1      ·    1`);
});

test("two weeks have a column each, and \"all\" covers every day asked for", async () => {
  const { command } = memoryStore();
  await addOne(command, "2026-11-20", "raised|||raise|");
  const days = daysBack(30, NOW);
  const lines = report(days, await readCounts(command, days));
  const heads = lines.find((line) => line.endsWith("12-14  all"));
  expect(heads).toContain("12-01");
  expect(heads).not.toContain("11-30");
  expect(lines.find((line) => line.startsWith("  raised"))).toMatch(/ 1$/);
});

test("a store that counted nothing is said in a line", async () => {
  expect(report(["2026-12-13", "2026-12-14"], await readCounts(memoryStore().command, ["2026-12-13", "2026-12-14"]))).toEqual(["Nothing was counted from 2026-12-13 to 2026-12-14 (UTC)."]);
});

test("a day that was full is named", async () => {
  const { command, days } = memoryStore();
  await addOne(command, "2026-12-14", "raised|||raise|");
  const read = async () => report(["2026-12-13", "2026-12-14"], await readCounts(command, ["2026-12-13", "2026-12-14"]));
  days.get(dayKey("2026-12-14"))!.set(ALL, MAX_EVENTS);
  expect((await read())[1]).toBe("");
  days.get(dayKey("2026-12-14"))!.set(ALL, MAX_EVENTS + 1);
  expect((await read())[1]).toBe("Full, and not counted to its end (5000 events a day): 12-14.");
});
