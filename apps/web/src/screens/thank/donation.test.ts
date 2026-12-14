import { describe, expect, test } from "bun:test";
import { donationCounts, leastDonation, nameOf, type Donee, type Give, type SignalsList } from "@ahand/sdk";
import { getAddress, pad, zeroHash, type Address } from "viem";

import { exactMoney } from "../raise/exact";
import { donorOf, fundsFor, marksOf, marksText, minterOf, type DonatedHand } from "./donation";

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

  test("the marks alone are recorded by each side for itself, while some are left, and the raiser's need the hand's list", () => {
    const left = { asker: undefined, giveMinted: false };
    expect(minterOf("asking", hand(), give, left, list)).toEqual({ donor: RAISER, mint: true });
    expect(minterOf("asking", hand(zeroHash), give, left, undefined)).toEqual({ donor: RAISER, mint: true });
    expect(minterOf("asking", hand(), give, { asker: undefined, giveMinted: true }, list)).toEqual({ donor: RAISER, mint: true });
    expect(minterOf("giving", hand(), give, left, undefined)).toEqual({ donor: HELPER, mint: true });
    // Nothing left, a list that names an author, a list that is not here.
    expect(minterOf("asking", hand(), give, { asker: RAISER, giveMinted: true }, list)).toBeUndefined();
    expect(minterOf("giving", hand(), give, { asker: undefined, giveMinted: true }, undefined)).toBeUndefined();
    expect(minterOf("asking", hand(), give, left, authored)).toBeUndefined();
    expect(minterOf("asking", hand(), give, left, undefined)).toBeUndefined();
  });

  test("never to the raiser, the helper or the giver itself, as Signals refuses them", () => {
    const funds: Donee[] = [RAISER, HELPER, AUTHOR, FUND].map((account, index) => ({ doneeId: BigInt(index + 1), account }));
    expect(fundsFor(funds, hand(), give, RAISER).map((fund) => fund.account)).toEqual([AUTHOR, FUND]);
    expect(fundsFor(funds, hand(), give, AUTHOR).map((fund) => fund.account)).toEqual([FUND]);
  });
});

describe("the sums under a cent", () => {
  test("what leaves and what is counted to each side are said to the last digit, in both languages", () => {
    const small = leastDonation(5_000_000n);
    const { asking, giving } = donationCounts(small, 6, "asking");
    expect([small, asking, giving].map((sum) => exactMoney(sum, 6, "en"))).toEqual(["$0.05", "$0.025", "$0.025"]);
    expect([small, asking, giving].map((sum) => exactMoney(sum, 6, "ru"))).toEqual(["$0,05", "$0,025", "$0,025"]);
    // 1 % of $1.50, and half of it.
    expect([15_000n, 7_500n].map((sum) => exactMoney(sum, 6, "en"))).toEqual(["$0.015", "$0.0075"]);
  });
});

describe("the marks that appear", () => {
  const place = { asker: undefined, giveMinted: false };
  const none = { asking: 0n, giving: 0n };
  const marks = (over: Partial<Parameters<typeof marksOf>[0]>) => {
    const { asking, giving } = marksOf({ side: "asking", amount: 2_000_000n, decimals: 6, place, counted: none, ...over });
    return [marksText(asking), marksText(giving)].map((text) => text.replaceAll("\u00a0", " "));
  };

  test("1 % of $5 from the raiser leaves 🙏 on one card and 🙌 on the other, 1 % of $200 a 👍 on each as well", () => {
    expect(marks({ amount: leastDonation(5_000_000n) })).toEqual(["🙏", "🙌"]);
    expect(marks({ amount: leastDonation(199_000_000n) })).toEqual(["🙏", "🙌"]);
    expect(marks({ amount: leastDonation(200_000_000n) })).toEqual(["🙏 👍", "🙌 👍"]);
  });

  test("a mark minted before is not promised again, by this hand's own raiser or by anyone else", () => {
    expect(marks({ place: { asker: RAISER, giveMinted: true } })).toEqual(["👍", "👍"]);
    expect(marks({ place: { asker: undefined, giveMinted: true } })).toEqual(["🙏 👍", "👍"]);
  });

  test("👍 is the root of the whole dollars counted: less than two dollars adds none, and what was counted before matters", () => {
    expect(marks({ amount: 1_990_000n })).toEqual(["🙏", "🙌"]);
    expect(marks({ amount: 1_990_000n, place: { asker: RAISER, giveMinted: true } })).toEqual(["", ""]);
    // Three counted: a dollar more makes four, and a second 👍.
    expect(marks({ counted: { asking: 3_000_000n, giving: 1_000_000n }, place: { asker: RAISER, giveMinted: true } })).toEqual(["👍", ""]);
    expect(marks({ amount: 18_000_000n })).toEqual(["🙏 👍 +3", "🙌 👍 +3"]);
  });

  test("a mint with no money leaves what is not there yet, and never a 👍", () => {
    expect(marks({ amount: 0n, counted: { asking: 3_999_999n, giving: 3_999_999n } })).toEqual(["🙏", "🙌"]);
    expect(marks({ amount: 0n, place: { asker: undefined, giveMinted: true } })).toEqual(["🙏", ""]);
    expect(marks({ amount: 0n, side: "giving" })).toEqual(["", "🙌"]);
  });

  test("a helper's own adds to the helper's card alone", () => {
    expect(marks({ side: "giving" })).toEqual(["", "🙌 👍"]);
  });
});
