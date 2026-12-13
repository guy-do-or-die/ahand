import { describe, expect, test } from "bun:test";
import { nameOf, type Donee, type Give, type SignalsList } from "@ahand/sdk";
import { getAddress, pad, zeroHash, type Address } from "viem";

import { donorOf, firstAmount, fundsFor, marksOf, marksText, type DonatedHand } from "./donation";

const at = (n: number): Address => getAddress(pad(`0x${n.toString(16)}`, { size: 20 }));
const RAISER = at(0xa1);
const HELPER = at(0xa2);
const AUTHOR = at(0xa3);
const FUND = at(0xf1);
const DATA = `0x${"11".repeat(32)}` as const;
const hand = (dataHash: `0x${string}` = DATA): DonatedHand => ({ raiser: RAISER, token: at(0xcc), reward: 5_000_000n, dataHash });
const give: Give = { signer: HELPER, payee: HELPER, claimBps: 10_000, routeHash: zeroHash, dataHash: zeroHash };
const list: SignalsList = { names: [nameOf("title")], values: [DATA] };
const authored: SignalsList = { names: [nameOf("author"), nameOf("title")], values: [pad(AUTHOR, { size: 32 }), DATA] };

describe("who gives on a side of a thanked hand", () => {
  test("the raiser of a hand with data gives after the mint its list allows; once somebody is recorded, that account gives with no mint", () => {
    expect(donorOf("asking", hand(), give, undefined, list)).toEqual({ donor: RAISER, mint: true });
    expect(donorOf("asking", hand(), give, RAISER, undefined)).toEqual({ donor: RAISER, mint: false });
    expect(donorOf("asking", hand(), give, AUTHOR, authored)).toEqual({ donor: AUTHOR, mint: false });
    expect(donorOf("asking", hand(zeroHash), give, undefined, undefined)).toEqual({ donor: RAISER, mint: false });
  });

  test("nobody on the asking side when the list names an author, or is not here to be shown", () => {
    expect(donorOf("asking", hand(), give, undefined, authored)).toBeUndefined();
    expect(donorOf("asking", hand(), give, undefined, undefined)).toBeUndefined();
  });

  test("the helper gives as the account that signed its answer, whoever asked", () => {
    expect(donorOf("giving", hand(), give, undefined, undefined)).toEqual({ donor: HELPER, mint: false });
  });

  test("never to the raiser, the helper or the giver itself, as Signals refuses them", () => {
    const funds: Donee[] = [RAISER, HELPER, AUTHOR, FUND].map((account, index) => ({ doneeId: BigInt(index + 1), account }));
    expect(fundsFor(funds, hand(), give, RAISER).map((fund) => fund.account)).toEqual([AUTHOR, FUND]);
    expect(fundsFor(funds, hand(), give, AUTHOR).map((fund) => fund.account)).toEqual([FUND]);
  });
});

describe("the amount offered first", () => {
  test("is two whole dollars, or the least Signals takes when that is more, in whole dollars", () => {
    expect(firstAmount(5_000_000n, 6)).toBe(2_000_000n);
    expect(firstAmount(0n, 6)).toBe(2_000_000n);
    expect(firstAmount(200_000_000n, 6)).toBe(2_000_000n);
    expect(firstAmount(250_000_000n, 6)).toBe(3_000_000n);
  });
});

describe("the marks that appear", () => {
  const place = { asker: undefined, giveMinted: false };
  const none = { asking: 0n, giving: 0n };
  const marks = (over: Partial<Parameters<typeof marksOf>[0]>) => {
    const { asking, giving } = marksOf({ side: "asking", amount: 2_000_000n, decimals: 6, place, counted: none, ...over });
    return [marksText(asking), marksText(giving)].map((text) => text.replaceAll("\u00a0", " "));
  };

  test("two dollars from the raiser leave 🙏 and 👍 on one card, 🙌 and 👍 on the other", () => {
    expect(marks({})).toEqual(["🙏 +1, 👍 +1", "🙌 +1, 👍 +1"]);
  });

  test("a mark minted before is not promised again, by this hand's own raiser or by anyone else", () => {
    expect(marks({ place: { asker: RAISER, giveMinted: true } })).toEqual(["👍 +1", "👍 +1"]);
    expect(marks({ place: { asker: undefined, giveMinted: true } })).toEqual(["🙏 +1, 👍 +1", "👍 +1"]);
  });

  test("👍 is the root of the whole dollars counted: less than two dollars adds none, and what was counted before matters", () => {
    expect(marks({ amount: 1_990_000n })).toEqual(["🙏 +1", "🙌 +1"]);
    expect(marks({ amount: 1_990_000n, place: { asker: RAISER, giveMinted: true } })).toEqual(["", ""]);
    // Three counted: a dollar more makes four, and a second 👍.
    expect(marks({ counted: { asking: 3_000_000n, giving: 1_000_000n }, place: { asker: RAISER, giveMinted: true } })).toEqual(["👍 +1", ""]);
    expect(marks({ amount: 18_000_000n })).toEqual(["🙏 +1, 👍 +3", "🙌 +1, 👍 +3"]);
  });

  test("a helper's own adds to the helper's card alone", () => {
    expect(marks({ side: "giving" })).toEqual(["", "🙌 +1, 👍 +1"]);
  });
});
