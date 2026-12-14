import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { addOne, commandOf, dayKey, detailsKey, endOf, KEEP_COUNTS_DAYS, keepDetails, KEEP_DETAILS_DAYS, MAX_DETAILS, MAX_EVENTS, readDay, type Command } from "../src/store.ts";
import { memoryStore } from "./store.ts";

/**
 * The script on a real Redis behind a stand-in of Upstash's REST address, beside the store in
 * memory the other tests use. Without `redis-server` on this machine the real one is passed over.
 */
const program = Bun.which("redis-server");
/** Today: a key of a day long past would end as it is made. */
const DAY = new Date().toISOString().slice(0, 10);
/** One person's way, in the order it was lived. */
const VISIT = ["seen|||hand|", "hand-opened|||hand|", "seen|||give|", "answer-begun|||give|", "logged-in|passkey|||", "answer-sent|||give|", "seen|||my|", "landing|||a|"];

async function checks(command: Command): Promise<void> {
  // What a day gives back is told by what came and how often, not by what came first.
  const other = new Date(Date.parse(DAY) - 86_400_000).toISOString().slice(0, 10);
  for (const member of VISIT) await addOne(command, DAY, member);
  for (const member of VISIT.toReversed()) await addOne(command, other, member);
  const given = await readDay(command, dayKey(DAY));
  expect(given).toEqual(await readDay(command, dayKey(other)));
  expect(given).toEqual({ members: VISIT.toSorted().toReversed().map((member): [string, number] => [member, 1]), all: VISIT.length });

  for (let i = VISIT.length; i < MAX_EVENTS; i++) expect(await addOne(command, DAY, `crash|Error|assets/a.js:1:${i}|hand|b`)).toBe(true);
  expect([await addOne(command, DAY, VISIT[0]!), await addOne(command, DAY, "raised|||raise|")]).toEqual([false, false]);
  const day = await readDay(command, dayKey(DAY));
  expect([day.members.length, day.all, new Map(day.members).get(VISIT[0]!)]).toEqual([MAX_EVENTS, MAX_EVENTS + 2, 1]);

  for (let i = 0; i < MAX_DETAILS; i++) expect(await keepDetails(command, DAY, `text ${Math.max(1, i)}`)).toBe(true);
  expect(await keepDetails(command, DAY, "one more")).toBe(false);
  const texts = await readDay(command, detailsKey(DAY));
  expect([texts.members.length, texts.members[0], texts.all]).toEqual([MAX_DETAILS - 1, ["text 1", 2], MAX_DETAILS + 1]);
}

test("the store in memory", () => checks(memoryStore().command));

describe.skipIf(!program)("a real Redis over REST", () => {
  let folder: string;
  let redis: Bun.Subprocess;
  let client: Bun.RedisClient;
  let front: Bun.Server<undefined>;
  let command: Command;

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "ahand-count-redis-"));
    const socket = join(folder, "s");
    redis = Bun.spawn([program!, "--port", "0", "--unixsocket", socket, "--save", "", "--appendonly", "no", "--dir", folder], { stdout: "ignore", stderr: "ignore" });
    for (let i = 0; i < 100 && !(await Bun.file(socket).stat().then(() => true, () => false)); i++) await Bun.sleep(50);
    client = new Bun.RedisClient(`redis+unix://${socket}`);
    front = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        if (request.headers.get("authorization") !== "Bearer a-token") return Response.json({ error: "WRONGPASS invalid password" }, { status: 401 });
        const [name, ...args] = ((await request.json()) as unknown[]).map(String);
        try {
          const result: unknown = await client.send(name!, args);
          // RESP3 gives members and numbers in pairs; Upstash's REST answers with the flat list of RESP2.
          return Response.json({ result: Array.isArray(result) ? result.flat() : result });
        } catch (error) {
          return Response.json({ error: String(error) }, { status: 400 });
        }
      },
    });
    command = commandOf({ UPSTASH_REDIS_REST_URL: front.url.href, UPSTASH_REDIS_REST_TOKEN: "a-token" })!;
  });

  afterAll(async () => {
    client?.close();
    front?.stop(true);
    redis?.kill();
    await redis?.exited;
    rmSync(folder, { recursive: true, force: true });
  });

  test("the same, and each key ends at a moment told from its day alone", async () => {
    await checks(command);
    expect([await command("EXPIRETIME", dayKey(DAY)), await command("EXPIRETIME", detailsKey(DAY))]).toEqual([endOf(DAY, KEEP_COUNTS_DAYS), endOf(DAY, KEEP_DETAILS_DAYS)]);
    expect((endOf(DAY, KEEP_COUNTS_DAYS) - endOf(DAY, 0)) / 86_400).toBe(400);
    expect(endOf(DAY, 0) % 86_400).toBe(0);
  }, 30_000);

  test("a wrong token and a command Redis refuses are errors, never an answer", async () => {
    const wrong = commandOf({ UPSTASH_REDIS_REST_URL: front.url.href, UPSTASH_REDIS_REST_TOKEN: "another" })!;
    expect(wrong("ZRANGE", dayKey(DAY), 0, -1)).rejects.toThrow("401");
    expect(command("HGETALL", dayKey(DAY))).rejects.toThrow("400");
  });
});

test("with either value missing there is no store", () => {
  expect(commandOf({})).toBeUndefined();
  expect(commandOf({ UPSTASH_REDIS_REST_URL: "https://store.example" })).toBeUndefined();
  expect(commandOf({ UPSTASH_REDIS_REST_URL: "https://store.example", UPSTASH_REDIS_REST_TOKEN: " " })).toBeUndefined();
});
