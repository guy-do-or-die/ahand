import { describe, expect, test } from "bun:test";
import { donationCounts, donationOf, nameOf, SIGNALS_ABI, type Donee, type Give, type SignalsList } from "@ahand/sdk";
import { encodeAbiParameters, encodeEventTopics, getAbiItem, getAddress, pad, zeroHash, type AbiEvent, type Address, type Hex, type Log } from "viem";

import { exactMoney } from "../raise/exact";
import { donatedIn, donorOf, fundsFor, marksOf, marksText, minterOf, type DonatedHand } from "./donation";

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
    const small = donationOf(5_000_000n);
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
    expect(marks({ amount: donationOf(5_000_000n) })).toEqual(["🙏", "🙌"]);
    expect(marks({ amount: donationOf(199_000_000n) })).toEqual(["🙏", "🙌"]);
    expect(marks({ amount: donationOf(200_000_000n) })).toEqual(["🙏 👍", "🙌 👍"]);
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

/** A log as a receipt carries it, of one of Signals' events, emitted at `address`. */
function logOf(address: Address, eventName: "Donated" | "Down", args: Record<string, unknown>, logIndex: number): Log {
  const event = getAbiItem({ abi: SIGNALS_ABI, name: eventName }) as AbiEvent;
  const topics = encodeEventTopics({ abi: [event], eventName, args } as never) as [Hex, ...Hex[]];
  const plain = event.inputs.filter((input) => !input.indexed);
  const data = encodeAbiParameters(plain, plain.map((input) => args[input.name!]));
  return { address, topics, data, blockHash: `0x${"01".repeat(32)}`, blockNumber: 9n, logIndex, transactionHash: `0x${"02".repeat(32)}`, transactionIndex: 0, removed: false };
}

describe("what a donation gave, read from its receipt", () => {
  const SIGNALS = at(0x51);
  const OTHER = at(0x52);
  const STRANGER = at(0xb1);
  const donated = (address: Address, payer: Address, doneeId: bigint, amount: bigint, logIndex: number, handId = 7n) => logOf(address, "Donated", { handId, doneeId, amount, reached: amount, payer }, logIndex);

  test("in a bundle only Signals' own Donated of this Hand by this payer is read, whatever comes before it", () => {
    const logs = [
      // Another contract with an event of the same shape, in somebody else's operation.
      donated(OTHER, RAISER, 9n, 1n, 0),
      // Somebody else's donation in Signals, to another Hand and to this one.
      donated(SIGNALS, STRANGER, 3n, 70_000n, 1, 8n),
      donated(SIGNALS, STRANGER, 3n, 70_000n, 2),
      donated(SIGNALS, RAISER, 1n, 50_000n, 3),
    ];
    expect(donatedIn(logs, SIGNALS, 7n, RAISER)).toMatchObject({ handId: 7n, doneeId: 1n, amount: 50_000n, payer: RAISER });
  });

  test("none when Signals sent none for this payer: a foreign event never stands in for it", () => {
    expect(donatedIn([donated(OTHER, RAISER, 1n, 50_000n, 0), donated(SIGNALS, STRANGER, 1n, 50_000n, 1)], SIGNALS, 7n, RAISER)).toBeUndefined();
  });

  test("with no payer known, Signals' own of this Hand still comes before a foreign one", () => {
    expect(donatedIn([donated(OTHER, RAISER, 9n, 1n, 0), donated(SIGNALS, RAISER, 1n, 50_000n, 1)], SIGNALS, 7n, undefined)).toMatchObject({ doneeId: 1n, amount: 50_000n });
  });
});
