import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { addOne, commandOf, dayKey, detailsKey, KEEP_COUNTS_DAYS, keepDetails, KEEP_DETAILS_DAYS, MAX_DETAILS, MAX_FIELDS, type Command } from "../src/store.ts";
import { memoryStore } from "./store.ts";

/**
 * The two scripts on a real Redis behind a stand-in of Upstash's REST address, beside the store in
 * memory the other tests use. Without `redis-server` on this machine the real one is passed over.
 */
const program = Bun.which("redis-server");
const DAY = "2026-12-14";

async function checks(command: Command): Promise<void> {
  await addOne(command, DAY, "raised|||raise|0123456789ab", "raised|||raise|0123456789ab");
  for (let i = 0; i < MAX_FIELDS + 10; i++) await addOne(command, DAY, `crash|Error|assets/a.js:1:${i}|hand|b`, "crash|Error||hand|b");
  const flat = (await command("HGETALL", dayKey(DAY))) as string[];
  const day = new Map(Array.from({ length: flat.length / 2 }, (_, i) => [flat[2 * i]!, flat[2 * i + 1]!]));
  expect(day.size).toBe(MAX_FIELDS + 1);
  expect([day.get("raised|||raise|0123456789ab"), day.get("crash|Error||hand|b"), day.get("crash|Error|assets/a.js:1:0|hand|b")]).toEqual(["1", "11", "1"]);

  for (let i = 0; i < MAX_DETAILS; i++) expect(await keepDetails(command, DAY, `text ${i}`)).toBe(true);
  expect(await keepDetails(command, DAY, "one more")).toBe(false);
  const texts = (await command("LRANGE", detailsKey(DAY), 0, -1)) as string[];
  expect([texts.length, texts[0], texts.at(-1)]).toEqual([MAX_DETAILS, "text 0", `text ${MAX_DETAILS - 1}`]);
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
          // RESP3 gives a hash as an object; Upstash's REST answers with the flat list of RESP2.
          return Response.json({ result: name === "HGETALL" ? Object.entries(result as Record<string, string>).flat() : result });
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

  test("the same, and each key ends by itself", async () => {
    await checks(command);
    const lives = [Number(await command("TTL", dayKey(DAY))), Number(await command("TTL", detailsKey(DAY)))];
    expect(lives[0]).toBeGreaterThan((KEEP_COUNTS_DAYS - 1) * 86_400);
    expect(lives[0]).toBeLessThanOrEqual(KEEP_COUNTS_DAYS * 86_400);
    expect(lives[1]).toBeGreaterThan((KEEP_DETAILS_DAYS - 1) * 86_400);
    expect(lives[1]).toBeLessThanOrEqual(KEEP_DETAILS_DAYS * 86_400);
  }, 30_000);

  test("a wrong token and a command Redis refuses are errors, never an answer", async () => {
    const wrong = commandOf({ UPSTASH_REDIS_REST_URL: front.url.href, UPSTASH_REDIS_REST_TOKEN: "another" })!;
    expect(wrong("HGETALL", dayKey(DAY))).rejects.toThrow("401");
    expect(command("HGETALL", detailsKey(DAY))).rejects.toThrow("400");
  });
});

test("with either value missing there is no store", () => {
  expect(commandOf({})).toBeUndefined();
  expect(commandOf({ UPSTASH_REDIS_REST_URL: "https://store.example" })).toBeUndefined();
  expect(commandOf({ UPSTASH_REDIS_REST_URL: "https://store.example", UPSTASH_REDIS_REST_TOKEN: " " })).toBeUndefined();
});
