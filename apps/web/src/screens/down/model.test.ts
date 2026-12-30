import { describe, expect, test } from "bun:test";
import { dataHashOf, describeHand, signalsListOf, whyKeysOf } from "@ahand/sdk";
import { encodeAbiParameters, encodeEventTopics, getAbiItem, getAddress, keccak256, pad, stringToBytes, zeroHash, type AbiEvent, type Address, type Hex, type Log } from "viem";

import { baresTitle, countAfter, countedAfterOf, downIn, onGiverTakes, onRaiserTakes, priceLineOf, SIGNALS_ABI, takesDown, textHashOf } from "./model";

describe("whether recording the thank puts the bare hash of the title on the chain", () => {
  test("only an unlisted hand's list does: a public one hides nothing, and a hidden one's names no title", () => {
    const bares = (mode: "public" | "unlisted" | "hidden") => {
      const { dataHash, publicPart, linkPart } = describeHand({ mode, title: "Who can lend a ladder?", content: "For one afternoon." });
      const root = [...(publicPart?.statements ?? []), ...(linkPart?.statements ?? [])].find((list) => dataHashOf(list) === dataHash);
      return baresTitle(signalsListOf(root!));
    };
    expect([bares("public"), bares("unlisted"), bares("hidden")]).toEqual([false, true, false]);
  });
});

describe("whether a Hand takes a 👎 at all", () => {
  const built: Address = "0x036cbd53842c5426634e7929541ec2318f3dcf7e";
  const onChain: Address = "0x00000000000000000000000000000000000000b2";

  test("after the owner changes the measure, the one on the chain decides, never the build's", () => {
    expect(takesDown({ token: built, reward: 25_000_000n }, onChain, 6)).toBe(false);
    expect(takesDown({ token: onChain, reward: 25_000_000n }, onChain, 6)).toBe(true);
  });

  test("with the measure or the decimals not read, nothing is promised", () => {
    expect(takesDown({ token: built, reward: 25_000_000n }, undefined, 6)).toBe(false);
    expect(takesDown({ token: built, reward: 25_000_000n }, built, undefined)).toBe(false);
  });

  test("a reward whose 1 % weighs nothing takes none", () => {
    expect(takesDown({ token: built, reward: 99n }, built, 6)).toBe(false);
  });
});

describe("what a 👎 leaves", () => {
  test("under a dollar it is counted and their 👎 does not grow; the next one shows at a whole dollar", () => {
    expect(countAfter(0n, 50_000n)).toEqual({ before: 0n, after: 0n, sum: 50_000n, next: 1_000_000n });
  });

  test("it grows when the sum reaches the next whole square", () => {
    expect(countAfter(950_000n, 50_000n)).toEqual({ before: 0n, after: 1n, sum: 1_000_000n, next: 4_000_000n });
    expect(countAfter(1_000_000n, 2_000_000n)).toEqual({ before: 1n, after: 1n, sum: 3_000_000n, next: 4_000_000n });
  });
});

describe("what a 👎 takes is paid in the token's units and counted in millionths of a whole token", () => {
  const nothing = { amount: 0n, weight: 0n };

  test("in a measure of six decimals the two are one number", () => {
    expect(onGiverTakes(25_000_000n, 6)).toEqual({ amount: 250_000n, weight: 250_000n });
    expect(onRaiserTakes(25_000_000n, 50_000_000n, 400_000n, 6)).toEqual({ price: { amount: 250_000n, weight: 250_000n }, takes: { amount: 100_000n, weight: 100_000n }, room: { amount: 100_000n, weight: 100_000n } });
  });

  test("in a measure of eighteen the weight is what is counted, and what is paid is rounded down to it", () => {
    const token = 10n ** 18n;
    // 1 % of 25 tokens is a quarter of one: 250 000 millionths, not 250 000 000 000 000 000.
    expect(onGiverTakes(25n * token, 18)).toEqual({ amount: token / 4n, weight: 250_000n });
    expect(onGiverTakes(25n * token + 99n, 18)).toEqual({ amount: token / 4n, weight: 250_000n });
    // Less than a millionth of a token weighs nothing, and Signals refuses it.
    expect(onGiverTakes(10n ** 14n - 1n, 18)).toEqual(nothing);
    const onRaiser = onRaiserTakes(25n * token, 50n * token, (4n * token) / 10n, 18);
    expect(onRaiser.takes).toEqual({ amount: token / 10n, weight: 100_000n });
    expect(onRaiserTakes(25n * token, 50n * token, token / 2n - 1n, 18)).toMatchObject({ takes: nothing, room: nothing });
  });

  test("a counted sum pays by the weight, in a measure of any decimals", () => {
    // $2 counted pays for a 👎 of a quarter of a token of eighteen decimals.
    expect(countedAfterOf(2_000_000n, onGiverTakes(25n * 10n ** 18n, 18).weight)).toBe(1_750_000n);
    expect(countedAfterOf(2_000_000n, onGiverTakes(25_000_000n, 6).weight)).toBe(1_750_000n);
    expect(countedAfterOf(250_000n, 250_000n)).toBe(0n);
    expect(countedAfterOf(249_999n, 250_000n)).toBeUndefined();
    expect(countedAfterOf(2_000_000n, 0n)).toBeUndefined();
  });
});

describe("which reward the line under the form says a 👎 is 1 % of", () => {
  const dollar = 1_000_000n;

  test("a reward added to after the reply: the card shows $10,000, and the line names the $1 the reply names", () => {
    const { price, takes } = onRaiserTakes(dollar, 10_000n * dollar, 0n, 6);
    expect(takes).toEqual({ amount: 10_000n, weight: 10_000n });
    expect(priceLineOf("raiser", dollar, 10_000n * dollar, takes.amount, price.amount)).toBe("reply");
    // One unit added is enough: the line says which reward, never "of the reward" over a card that shows another.
    expect(priceLineOf("raiser", 100n * dollar, 100n * dollar + 1n, dollar, dollar)).toBe("reply");
  });

  test("a reply that names the reward the card shows says 1 % of the reward, as before", () => {
    const { price, takes } = onRaiserTakes(100n * dollar, 100n * dollar, 0n, 6);
    expect(priceLineOf("raiser", 100n * dollar, 100n * dollar, takes.amount, price.amount)).toBe("raiser");
  });

  test("less room than the price: the line over it says what is left, and this one names no 1 %", () => {
    const { price, takes } = onRaiserTakes(dollar, 10_000n * dollar, 100n * dollar - 4_000n, 6);
    expect(takes.amount).toBe(4_000n);
    expect(priceLineOf("raiser", dollar, 10_000n * dollar, takes.amount, price.amount)).toBe("room");
  });

  test("the asker's 👎 on the helper is always 1 % of the hand's reward", () => {
    expect(priceLineOf("giver", 10_000n * dollar, 10_000n * dollar, 100n * dollar, 100n * dollar)).toBe("giver");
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

describe("what a 👎 put, read from its receipt", () => {
  const at = (n: number): Address => getAddress(pad(`0x${n.toString(16)}`, { size: 20 }));
  const SIGNALS = at(0x51);
  const OTHER = at(0x52);
  const ME = at(0xa1);
  const STRANGER = at(0xb1);
  const THEM = at(0xa2);
  const down = (address: Address, from: Address, weight: bigint, logIndex: number, handId = 7n) =>
    logOf(address, "Down", { handId, from, to: THEM, role: 1, amount: weight, weight, base: weight * 100n, byCounted: false, doneeId: 1n, textHash: zeroHash }, logIndex);

  test("in a bundle only Signals' own Down of this Hand by this sender is read, whatever comes after it", () => {
    const logs = [
      down(SIGNALS, ME, 50_000n, 0),
      // Somebody else's 👎 in Signals on the same Hand, and another contract's event of the same shape from this account.
      down(SIGNALS, STRANGER, 2_000_000n, 1),
      down(OTHER, ME, 3_000_000n, 2),
    ];
    expect(downIn(logs, SIGNALS, 7n, ME)).toMatchObject({ from: ME, weight: 50_000n, logIndex: 0, transactionHash: `0x${"02".repeat(32)}` });
  });

  test("none when Signals sent none for this sender on this Hand", () => {
    expect(downIn([down(OTHER, ME, 50_000n, 0), down(SIGNALS, STRANGER, 50_000n, 1), down(SIGNALS, ME, 50_000n, 2, 8n)], SIGNALS, 7n, ME)).toBeUndefined();
  });
});

describe("what a 👎's words commit to", () => {
  const keys = whyKeysOf("link", `0x${"5a".repeat(32)}`, { chainId: 8453, core: getAddress(pad("0x51", { size: 20 })), handId: 7n });

  test("nothing for no words, the bare hash on a public hand, and a keyed one where the hand hides its words", () => {
    expect(textHashOf("   ")).toBe(zeroHash);
    expect(textHashOf("   ", keys.commit)).toBe(zeroHash);
    expect(textHashOf(" no answer ")).toBe(keccak256(stringToBytes("no answer")));
    expect(textHashOf("no answer", keys.commit)).not.toBe(keccak256(stringToBytes("no answer")));
    expect(textHashOf("no answer", keys.commit)).toMatch(/^0x[0-9a-f]{64}$/);
  });
});
