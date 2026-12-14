/** The day's numbers against Core and Tip on a local chain whose clock is moved over two midnights. */
import { afterAll, beforeAll, expect, test } from "bun:test";

import { approveCall, openAddress, tipCall } from "@ahand/sdk";

import { ROLE } from "../../stand/seed.ts";
import { dateOf, dayText, readDay, span } from "../day.ts";
import { readTogether } from "../money.ts";
import { lookAtDay } from "../watch.ts";
import { HASTY, UNITS, nodeWith, startTown, type Town } from "./town.ts";

const DAY = 86_400;
let town: Town;
beforeAll(async () => {
  town = await startTown();
}, 60_000);
afterAll(() => town?.stop());

test("a day's Hands, thanks, refunds, tips and waiting payouts, and nothing of the days beside it", async () => {
  const { world } = town;
  const raise = (dollars: bigint, more = {}) => world.raise({ mode: "unlisted", title: "Who can tune a piano?", reward: dollars * UNITS, ...more });
  const thank = async (address: string) => {
    const given = await world.giveAs(address, ROLE.giver);
    await world.thank(given.address);
    return given;
  };
  const midnight = (Math.floor((await world.now()).timestamp / DAY) + 1) * DAY;
  const pass = (address: string, marginBps = 500) => world.shake(address, { payee: world.address(ROLE.shakerA), marginBps });

  // The day before: two raises, one thank.
  const early = await raise(1n);
  await thank((await raise(2n)).address);

  await world.jumpTo(midnight + 600);
  const [one, two, stranded] = [await raise(10n), await raise(20n), await raise(40n, { token: "blacklist" })];
  const ending = await raise(5n, { expirySeconds: 3_600 });
  await world.jumpTo(midnight + 4_200);
  const given = await thank(one.address); // an hour
  await thank((await pass((await pass(two.address)).address)).address); // an hour, two Shakes
  await world.send(ROLE.anyone, world.blockCall(town.blacklist, world.address(ROLE.shakerA), true));
  await thank((await pass(stranded.address)).address); // 2 of 40 wait
  await world.jumpTo(ending.coreHand.expiry);
  await world.refund(ending.handId);
  await thank(early.address);
  const opened = await openAddress(given.address, world.getHand, world.options);
  await world.send(ROLE.anyone, world.blockCall(town.blacklist, world.address(ROLE.shakerA), false));
  await world.send(ROLE.shakerB, approveCall(town.usd, town.tip, 3n * UNITS));
  await world.send(ROLE.shakerB, tipCall(town.tip, one.handId, opened.signedShakes, opened.signedGive!, 3n * UNITS));

  // The day after: one more raise.
  await world.jumpTo(midnight + DAY + 60);
  await raise(100n);
  await town.settle();

  const { money, nodes } = town.settings();
  const client = nodes[0]!.client;
  const { books } = (await readTogether(nodes, money, undefined, { patience: HASTY })).snapshot!;
  const day = await readDay(client, money, books, dateOf(midnight), world.address(ROLE.raiser));
  expect(day).toMatchObject({ raised: 4, robot: 4, thanked: 4, refunded: 1, tips: 1, pending: 1, openHands: 1 });
  expect(day.shakes.sort()).toEqual([0, 0, 1, 2]);
  expect(day.waits[0]).toBeGreaterThan(3_500);
  expect(day.waits[0]).toBeLessThan(3_700);
  expect(day.sums).toMatchObject([
    { raised: 35n * UNITS, thanked: 31n * UNITS, refunded: 5n * UNITS, tipped: 3n * UNITS, pending: 0n, openNow: 100n * UNITS, waitingNow: 0n },
    { raised: 40n * UNITS, thanked: 40n * UNITS, refunded: 0n, tipped: 0n, pending: 2n * UNITS, openNow: 0n, waitingNow: 2n * UNITS },
  ]);

  const text = dayText(day);
  expect(text).toContain("| Hands thanked | 4 |");
  expect(text).toContain("| Shakes on them | 3, on 2 of 4 |");
  expect(text).not.toMatch(/0x[0-9a-fA-F]/);
  expect(text).toContain("| waiting payouts now | 0 mUSD, 2 mUSD |");
  expect(dayText({ ...day, unread: 3 })).toContain("2 mUSD, with 3 thanked Hands not read yet |");
  expect(dayText({ ...day, thanked: 0, waits: [], shakes: [] })).toContain("| from raise to thanks | - |");
  // Read by nodes: one that leaves logs out is outvoted, and two that differ say nothing.
  const numbers = async (...urls: string[]) => {
    const said: string[] = [];
    const [found] = await lookAtDay(town.settings(urls), books, dateOf(midnight), (text) => void said.push(text), HASTY);
    return { said, found };
  };
  const half = nodeWith(town.chain.rpc, (method, _params, result) => (method === "eth_getLogs" ? (result as unknown[]).filter((_, i) => i % 2) : result));
  const other = `${town.chain.rpc}/`;
  expect(await numbers(half.url, town.chain.rpc, other)).toMatchObject({ said: [dayText({ ...day, robot: 0 })], found: { holds: true, detail: expect.stringContaining(`${new URL(half.url).host}: raised`) } });
  expect(await numbers(half.url, town.chain.rpc)).toMatchObject({ said: [], found: { check: "day", holds: false } });
  // Those that give the most blocks of logs at once are asked first, and one that gives few is not asked though nobody else is left.
  const askedForLogs = async (window: number, ...others: string[]) => {
    const node = nodeWith(town.chain.rpc, (_method, _params, result) => result);
    const [found] = await lookAtDay(town.settings([node.url, ...others], { nodes: { [node.url]: window } }), books, dateOf(midnight), () => {}, HASTY);
    node.stop();
    return [node.asked.includes("eth_getLogs"), found!.holds];
  };
  expect(await askedForLogs(1_000, town.chain.rpc, other)).toEqual([false, true]);
  expect(await askedForLogs(1_000, town.chain.rpc)).toEqual([true, true]);
  expect(await askedForLogs(100, town.chain.rpc)).toEqual([false, false]);
  half.stop();
  // With no node to read the money on, the day is what could not be read.
  expect(await numbers("http://127.0.0.1:1", town.chain.rpc)).toMatchObject({ said: [], found: { check: "day", holds: false } });

  await expect(readDay(client, money, books, dateOf(midnight + DAY))).rejects.toThrow("is not a day that has ended");
}, 30_000);

test("spans read as a person says them", () => {
  expect([45, 90, 120, 3_600, 7_200, 5 * 3_600, 2 * DAY].map(span)).toEqual(["45 s", "90 s", "2 min", "60 min", "2 h", "5 h", "2 days"]);
});
