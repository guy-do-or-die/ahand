import { expect, test } from "bun:test";

import type { ReceiptRow, SignedShake } from "@ahand/sdk";
import { zeroAddress, type Address } from "viem";

import { receiptPeople, thankedRoute } from "./receipt-people";
import type { RouteHand } from "./route-hands";

const key = (n: number) => `0x${String(n).repeat(40)}` as Address;
const shake = (nextKey: Address, claimBps: number, nextClaimBps: number, payee: Address = zeroAddress) => ({ shake: { nextKey, payee, claimBps, nextClaimBps } }) as unknown as SignedShake;
const shaken = (signed: SignedShake, position: number) => ({ eventName: "Shaken", position, log: { eventName: "Shaken", args: { ...signed.shake, position } } }) as unknown as ReceiptRow;
const other = (eventName: string) => ({ eventName, log: { eventName, args: {} } }) as unknown as ReceiptRow;

const ROUTE = [shake(key(1), 10_000, 10_000), shake(key(2), 10_000, 10_000), shake(key(3), 10_000, 9_700, key(7))];
const ROWS = [other("Thanked"), shaken(ROUTE[0]!, 0), shaken(ROUTE[1]!, 1), shaken(ROUTE[2]!, 2), other("Paid"), other("Given"), other("Paid")];
const HANDS: RouteHand[] = [{ role: "raiser", name: "raiser.eth" }, { role: "shaker", name: "@one" }, { role: "shaker", name: "@two" }, { role: "shaker", address: key(7) }];

test("the route that was thanked names its people, and whoever gave no name stays someone", () => {
  expect(receiptPeople(ROWS, ROUTE, HANDS)).toEqual([{ name: "@one" }, { name: "@two" }, undefined]);
  expect(thankedRoute(ROWS, ROUTE)).toBe(true);
});

test("a link passed on earlier on that route names the rows it reaches", () => {
  expect(receiptPeople(ROWS, ROUTE.slice(0, 1), HANDS.slice(0, 2))).toEqual([{ name: "@one" }]);
  expect(thankedRoute(ROWS, ROUTE.slice(0, 1))).toBe(false);
});

test("a link of another route names nobody past the place where the two part", () => {
  const list = [shake(key(9), 10_000, 10_000)];
  expect(receiptPeople(ROWS, list, [HANDS[0]!, { role: "shaker", name: "aHand" }])).toEqual([]);
  expect(receiptPeople(ROWS, [ROUTE[0]!, shake(key(8), 10_000, 10_000)], HANDS)).toEqual([{ name: "@one" }]);
});

test("the same key with another payee or share is another Shake", () => {
  expect(receiptPeople(ROWS, [ROUTE[0]!, ROUTE[1]!, shake(key(3), 10_000, 9_700, key(6))], HANDS)).toHaveLength(2);
  expect(receiptPeople(ROWS, [shake(key(1), 10_000, 9_000)], HANDS)).toEqual([]);
});

test("a link that goes on past the thanked route names only the thanked part", () => {
  const longer = [...ROUTE, shake(key(4), 9_700, 9_700)];
  expect(receiptPeople(ROWS, longer, [...HANDS, { role: "shaker", name: "@four" }])).toHaveLength(3);
  expect(thankedRoute(ROWS, longer)).toBe(false);
});
