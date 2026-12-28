import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { before, commandOf, dayKey, freeKey, handKey, HAND_SECONDS, dayOf, giveBack, inTurn, LOCK, markOf, NONCE, spentOn, take, type Command, type Room } from "../src/store.ts";
import { memoryStore } from "./store.ts";

/**
 * The scripts on a real Redis behind a stand-in of Upstash's REST address, beside the store in
 * memory the other tests use. Without `redis-server` on this machine the real one is passed over.
 */
const program = Bun.which("redis-server");
const DAY = dayOf(Date.now());
const room = (i: number, more: Partial<Room> = {}): Room => ({ day: DAY, person: `person:${i}`, address: `address:${i}`, op: `op:${i}`, free: `address:${i}`, gwei: 100, ...more });

async function checks(command: Command): Promise<void> {
  expect(await spentOn(command, DAY)).toBe(0);
  expect(await take(command, room(1), 1_000)).toBe("taken");
  expect(await take(command, room(1), 1_000)).toBe("again");
  const none = { day: "2020-01-01", op: "op:0" };
  expect(await before(command, room(1), none)).toBe("again");
  expect(await before(command, room(2), { day: DAY, op: "op:1" })).toBe("again");
  expect(await before(command, room(2), none)).toBeUndefined();
  expect(await command("GET", freeKey("address:1"))).toBe("1");
  await giveBack(command, room(1));
  await giveBack(command, room(1));
  expect(await spentOn(command, DAY)).toBe(0);
  expect(await command("GET", freeKey("address:1"))).toBe("0");
  // One raise a day for a person, and one for an address.
  expect(await take(command, room(3, { person: "person:a" }), 1_000)).toBe("taken");
  expect(await take(command, room(4, { person: "person:a" }), 1_000)).toBe("person");
  expect(await take(command, room(5, { address: "address:3" }), 1_000)).toBe("person");
  expect(await before(command, room(6, { person: "person:a" }), none)).toBe("person");
  // A thanks is counted under its Hand, once whatever the day, and not under the person or the address,
  // and takes one of the address's free Hands: the raise of room 3 left one.
  const thanks = (i: number, hand = "hand:1") => room(i, { person: "person:a", address: "address:3", free: "address:3", thanks: { hand, op: `lasting:${i}` } });
  expect(await before(command, thanks(7), none)).toBeUndefined();
  expect(await take(command, thanks(7), 1_000)).toBe("taken");
  expect(await take(command, thanks(7), 1_000)).toBe("again");
  expect(await before(command, thanks(7), none)).toBe("again");
  expect(await take(command, thanks(8), 1_000)).toBe("hand");
  expect(await before(command, thanks(8), none)).toBe("hand");
  // None of the address's free Hands is left: another Hand's thanks waits for its next free raise.
  expect(await take(command, thanks(9, "hand:2"), 1_000)).toBe("none");
  expect(await before(command, thanks(9, "hand:2"), none)).toBe("none");
  const later = dayOf(Date.parse(`${DAY}T00:00:00Z`) + 86_400_000);
  expect(await take(command, room(10, { day: later, person: "person:a", address: "address:3", free: "address:3" }), 1_000)).toBe("taken");
  expect(await before(command, thanks(9, "hand:2"), none)).toBeUndefined();
  expect(await take(command, thanks(9, "hand:2"), 1_000)).toBe("taken");
  expect(await before(command, { ...thanks(7), day: later, op: "op:other" }, none)).toBe("again");
  expect(await take(command, { ...thanks(8), day: later }, 1_000)).toBe("hand");
  // Given back, the Hand's key goes with it, and another thanks may be paid.
  await giveBack(command, thanks(7));
  expect(await take(command, thanks(8), 1_000)).toBe("taken");
  await giveBack(command, thanks(9, "hand:2"));
  expect(await spentOn(command, DAY)).toBe(200);
  expect(await command("GET", freeKey("address:3"))).toBe("1");
  expect(await take(command, room(21, { gwei: 801 }), 1_000)).toBe("day");
  expect(await take(command, room(21, { gwei: 800 }), 1_000)).toBe("taken");
  expect(await take(command, room(22, { gwei: 1 }), 1_000)).toBe("day");
  expect(await spentOn(command, DAY)).toBe(1_000);

  // Turns: one at a time, and no nonce twice though the chain still says the first.
  let inside = 0;
  const nonces: number[] = [];
  const one = () =>
    inTurn(command, async () => 7, async (nonce) => {
      expect(++inside).toBe(1);
      await Bun.sleep(5);
      nonces.push(nonce);
      inside--;
      return { went: true, value: nonce };
    }, 5);
  await Promise.all([one(), one(), one()]);
  expect(nonces).toEqual([7, 8, 9]);
  // The turn is still this one's until another took it: asked before anything is sent.
  expect(await inTurn(command, async () => 7, async (_, stay) => ({ went: false, value: await stay() }), 5)).toBe(true);
  expect(await inTurn(command, async () => 7, async (_, stay) => (await command("SET", LOCK, "another"), { went: false, value: await stay() }), 5)).toBe(false);
  await command("DEL", LOCK);
  // One that did not go, or perhaps did, leaves the next its nonce, and one that threw leaves the turn free.
  await inTurn(command, async () => 7, async () => ({ went: false, value: 0 }), 5);
  await inTurn(command, () => Promise.reject(new Error("no node")), async () => ({ went: true, value: 0 }), 5).catch(() => undefined);
  expect(await inTurn(command, async () => 7, async (nonce) => ({ went: false, value: nonce }), 5)).toBe(10);
  expect(await command("GET", LOCK)).toBeNull();
  // A turn another holds is waited for, and not for ever.
  await command("SET", LOCK, "another", "NX", "PX", 60_000);
  expect(await inTurn(command, async () => 7, async () => ({ went: true, value: 1 }), 1)).toBeUndefined();
  expect(await command("GET", LOCK)).toBe("another");
  // With time to spare it is waited for past its tries, and only as long as the caller says.
  let asked = 0;
  expect(await inTurn(command, async () => 7, async () => ({ went: true, value: 1 }), 1, () => ++asked < 40)).toBeUndefined();
  expect(asked).toBe(40);
  setTimeout(() => void command("DEL", LOCK), 60);
  expect(await inTurn(command, async () => 7, async (nonce) => ({ went: false, value: nonce }), 1, () => true)).toBe(10);
  await command("SET", LOCK, "another", "NX", "PX", 60_000);
  expect(await command("GET", NONCE)).toBe("9");
}

test("the store in memory", () => checks(memoryStore().command));

test("a mark says nothing by itself, and is another each day and for each kind", () => {
  const marks = [markOf("s", "2026-12-21", "person", "x"), markOf("s", "2026-12-22", "person", "x"), markOf("s", "2026-12-21", "address", "x"), markOf("t", "2026-12-21", "person", "x")];
  expect(new Set(marks).size).toBe(4);
  expect(markOf("s", "2026-12-21", "person", "x")).toBe(marks[0]!);
});

describe.skipIf(!program)("a real Redis over REST", () => {
  let folder: string;
  let redis: Bun.Subprocess;
  let client: Bun.RedisClient;
  let front: Bun.Server<undefined>;
  let command: Command;

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "ahand-sponsor-redis-"));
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
    command = commandOf({ SPONSOR_REDIS_REST_URL: front.url.href, SPONSOR_REDIS_REST_TOKEN: "a-token" })!;
  });

  afterAll(async () => {
    client?.close();
    front?.stop(true);
    redis?.kill();
    await redis?.exited;
    rmSync(folder, { recursive: true, force: true });
  });

  test("the same, and a day's key ends a day after its day", async () => {
    await checks(command);
    expect(await command("EXPIRETIME", dayKey(DAY))).toBe(Date.parse(`${DAY}T00:00:00Z`) / 1_000 + 2 * 86_400);
    for (const key of [handKey("hand:1"), freeKey("address:3")]) {
      const left = Number(await command("TTL", key));
      expect({ key, left: left > HAND_SECONDS - 60 && left <= HAND_SECONDS }).toEqual({ key, left: true });
    }
  });
});
