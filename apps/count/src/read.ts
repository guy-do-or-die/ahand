/**
 * The counts, for the one who keeps the site (docs/count.md):
 *
 *   bun apps/count/src/read.ts [days]      the last days, seven unless said otherwise: screens, steps
 *                                          as funnels, speed, what was not sent, crashes by build
 *   bun apps/count/src/read.ts details     the texts people sent from the crash screen
 *
 * It reads the same store over REST, so it needs the same two variables, UPSTASH_REDIS_REST_URL and
 * UPSTASH_REDIS_REST_TOKEN, with the store's read-only token in the second: nothing here writes.
 */
import { EVENTS, LOGINS, SCREENS, SPEEDS, type EventName } from "./shape.ts";
import { commandOf, dayKey, detailsKey, KEEP_COUNTS_DAYS, KEEP_DETAILS_DAYS, type Command } from "./store.ts";

export interface Counted {
  day: string;
  name: string;
  detail: string;
  place: string;
  screen: string;
  build: string;
  count: number;
}

/** The last `count` days up to `now`, the oldest first. */
export function daysBack(count: number, now: number): string[] {
  return Array.from({ length: count }, (_, i) => new Date(now - (count - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

/** A day's hash as REST gives it, a flat list of fields and values, as rows. */
export function rowsOf(day: string, flat: readonly string[]): Counted[] {
  const rows: Counted[] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const [name = "", detail = "", place = "", screen = "", build = ""] = flat[i]!.split("|");
    rows.push({ day, name, detail, place, screen, build, count: Number(flat[i + 1]) });
  }
  return rows;
}

const sum = (rows: readonly Counted[]) => rows.reduce((all, row) => all + row.count, 0);

/** Columns lined up, the first to the left and the numbers to the right. */
function table(rows: readonly (readonly (string | number)[])[]): string[] {
  const text = rows.map((row) => row.map(String));
  const widths = text[0]?.map((_, i) => Math.max(...text.map((row) => row[i]!.length))) ?? [];
  return text.map((row) => `  ${row.map((cell, i) => (i === 0 ? cell.padEnd(widths[i]!) : cell.padStart(widths[i]!))).join("  ")}`.trimEnd());
}

/** The steps of a path in their order: each is a count of its own, so a later one may be higher. */
const FUNNELS: Record<string, readonly { label: string; name: EventName; screen?: string }[]> = {
  "Raising": [
    { label: "screen opened", name: "seen", screen: "raise" },
    { label: "first word typed", name: "raise-begun" },
    { label: "raised", name: "raised" },
  ],
  "Answering": [
    { label: "a hand opened", name: "hand-opened" },
    { label: "first word typed", name: "answer-begun" },
    { label: "answer signed", name: "answer-sent" },
    { label: "delivered", name: "answer-delivered" },
    { label: "not within a minute", name: "answer-late" },
  ],
  "Passing on": [
    { label: "a hand opened", name: "hand-opened" },
    { label: "link made", name: "passed" },
  ],
  "Thanking": [
    { label: "screen opened", name: "seen", screen: "thank" },
    { label: "pressed", name: "thank-begun" },
    { label: "thanked", name: "thanked" },
  ],
  "Money": [{ label: "taken out", name: "taken-out" }],
};

/** The days that get a column of their own, the latest; "all" covers every day asked for. */
const COLUMNS = 14;

/** The whole report, as lines. */
export function report(days: readonly string[], rows: readonly Counted[]): string[] {
  const shown = days.slice(-COLUMNS);
  const of = (name: EventName, more: Partial<Counted> = {}) => rows.filter((row) => row.name === name && Object.entries(more).every(([key, value]) => row[key as keyof Counted] === value));
  /** One line of days and their total; nothing where nothing was counted. */
  const line = (label: string, picked: readonly Counted[]) => (picked.length === 0 ? [] : [[label, ...shown.map((day) => sum(picked.filter((row) => row.day === day)) || "·"), sum(picked)]]);
  const part = (title: string, lines: readonly (readonly (string | number)[])[]) => (lines.length === 0 ? [] : ["", title, ...table([["", ...shown.map((day) => day.slice(5)), "all"], ...lines])]);

  if (rows.length === 0) return [`Nothing was counted from ${days[0]} to ${days.at(-1)} (UTC).`];
  const crashes = new Map<string, Counted[]>();
  for (const row of rows.filter(({ name }) => name === "crash")) {
    const key = [row.build, row.detail, row.place || "place not kept", row.screen].join("  ");
    crashes.set(key, [...(crashes.get(key) ?? []), row]);
  }
  return [
    `Counts by day (UTC), ${days[0]} to ${days.at(-1)}. Each is a number of times, never of people.`,
    ...part("Screens opened", SCREENS.flatMap((screen) => line(screen, of("seen", { screen })))),
    ...Object.entries(FUNNELS).flatMap(([title, steps]) => part(title, steps.flatMap(({ label, name, screen }) => line(label, of(name, screen ? { screen } : {}))))),
    ...part("Logged in", LOGINS.flatMap((detail) => line(detail, of("logged-in", { detail })))),
    ...part("Not sent or lost, by screen and reason", SCREENS.flatMap((screen) => EVENTS["not-sent"].flatMap((detail) => line(`${screen}  ${detail}`, of("not-sent", { screen, detail }))))),
    ...part("Speed (LCP of the page, INP, CLS)", (["lcp", "inp", "cls"] as const).flatMap((name) => SPEEDS.flatMap((detail) => line(`${name}  ${detail}`, of(name, { detail }))))),
    ...part("Crashes, by build, class, place and screen", [...crashes].sort((a, b) => sum(b[1]) - sum(a[1])).flatMap(([label, picked]) => line(label, picked))),
  ];
}

export async function readCounts(command: Command, days: readonly string[]): Promise<Counted[]> {
  const flat = await Promise.all(days.map((day) => command("HGETALL", dayKey(day))));
  return flat.flatMap((answer, i) => rowsOf(days[i]!, answer as string[]));
}

async function main(argv: readonly string[]): Promise<number> {
  const asked = argv[0] ?? "7";
  const count = asked === "details" ? KEEP_DETAILS_DAYS : Number(asked);
  if (argv.length > 1 || !Number.isInteger(count) || count < 1 || count > KEEP_COUNTS_DAYS) {
    console.error(`usage: bun apps/count/src/read.ts [days, 1 to ${KEEP_COUNTS_DAYS} | details]`);
    return 2;
  }
  const command = commandOf(process.env);
  if (!command) {
    console.error("set UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN (the store's read-only token)");
    return 1;
  }
  const days = daysBack(count, Date.now());
  if (asked === "details") {
    for (const day of days) for (const text of (await command("LRANGE", detailsKey(day), 0, -1)) as string[]) console.log(`── ${day}\n${text}\n`);
    return 0;
  }
  for (const line of report(days, await readCounts(command, days))) console.log(line);
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    console.error(`count: ${error instanceof Error ? error.message : "the store did not answer"}`);
    process.exitCode = 1;
  }
}
