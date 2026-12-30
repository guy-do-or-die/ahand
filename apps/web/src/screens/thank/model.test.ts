import { describe, expect, test } from "bun:test";
import { CORE_ABI, TIP_ABI, type Give, type HandLog, type SignedShake } from "@ahand/sdk";
import { encodeAbiParameters, encodeEventTopics, zeroAddress, zeroHash, type Address, type Hex } from "viem";

import { readMoney } from "../../ui/judge";
import { closedTo, droppedMargins, handLogsOf, landedFlags, mostToName, payeeFindings, payeeRefusedIn, predictPayouts, predictTip, spentOf, tippedAsPredicted, tipPaysPasses, tipStops, totalSpent, usdOfWei, verifyThanked, type RawLog } from "./model";

const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const TOKEN: Address = "0x6B867aFa284Ce84eE76424373420E1170da2eE7b";
const RAISER: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const A: Address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const B: Address = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";
const GIVER: Address = "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65";
const KEY1: Address = "0x1111111111111111111111111111111111111111";
const KEY2: Address = "0x2222222222222222222222222222222222222222";
const TX: Hex = `0x${"ab".repeat(32)}`;

function shake(payee: Address, claimBps: number, nextClaimBps: number, nextKey: Address = KEY1): SignedShake {
  return { shake: { nextKey, payee, claimBps, nextClaimBps, dataHash: zeroHash }, keySig: "0x" };
}

const give = (claimBps: number, payee: Address = GIVER): Give => ({ signer: GIVER, payee, claimBps, routeHash: zeroHash, dataHash: zeroHash });

let index = 0;
function log(eventName: HandLog["eventName"], args: Record<string, unknown>): HandLog {
  return { eventName, args: { handId: 7n, ...args } as HandLog["args"], blockNumber: 10n, blockHash: `0x${"cd".repeat(32)}`, transactionHash: TX, logIndex: index++ };
}

describe("predictPayouts: Core's arithmetic", () => {
  test("a margin is the reward times its share, rounded down; the giver gets the rest", () => {
    const rows = predictPayouts(30_000_000n, [shake(A, 10_000, 9_500)], give(9_500));
    expect(rows.map((r) => [r.kind, r.payee, r.bps, r.amount])).toEqual([
      ["passed", A, 500, 1_500_000n],
      ["helped", GIVER, 9_500, 28_500_000n],
    ]);
  });

  test("rounding down leaves the remainder to the giver, so the rows add up to the reward", () => {
    const rows = predictPayouts(1_001n, [shake(A, 10_000, 9_667), shake(B, 9_667, 9_334)], give(9_334));
    expect(rows[0]!.amount).toBe(33n);
    expect(rows[1]!.amount).toBe(33n);
    expect(rows.reduce((sum, r) => sum + r.amount, 0n)).toBe(1_001n);
  });

  test("a reward of zero pays nothing to anyone", () => {
    const rows = predictPayouts(0n, [], give(10_000));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.amount).toBe(0n);
  });
});

describe("payeeFindings", () => {
  const ctx = { core: CORE, raiser: RAISER, token: TOKEN };
  test("Core's own address is refused, the raiser and the token flagged, a Shake that keeps nothing skipped", () => {
    const rows = predictPayouts(100n, [shake(CORE, 10_000, 9_000), shake(zeroAddress, 9_000, 9_000), shake(RAISER, 9_000, 8_000)], give(8_000, TOKEN));
    const found = payeeFindings(rows, ctx);
    expect(found.map((f) => [f.row, f.problem])).toEqual([
      [0, "core"],
      [2, "raiser"],
      [3, "token"],
    ]);
    expect(payeeRefusedIn(found)).toBe(true);
    expect(payeeRefusedIn(found.filter((f) => f.problem !== "core"))).toBe(false);
  });

  test("Tip's and Signals' own addresses are refused as Core's is: Core would pay them and they keep it", () => {
    const tip = "0x1111111111111111111111111111111111111111" as const;
    const signals = "0x2222222222222222222222222222222222222222" as const;
    const rows = predictPayouts(100n, [shake(tip, 10_000, 9_000)], give(9_000, signals));
    const found = payeeFindings(rows, { ...ctx, tip, signals });
    expect(found.map((f) => [f.row, f.problem])).toEqual([
      [0, "tip"],
      [1, "signals"],
    ]);
    expect(payeeRefusedIn(found)).toBe(true);
    expect(payeeRefusedIn(found.filter((f) => f.problem === "signals"))).toBe(true);
  });
});

describe("tipStops: the payees a tip is never sent to", () => {
  const signals = "0x2222222222222222222222222222222222222222" as const;
  const ctx = { core: CORE, raiser: RAISER, token: TOKEN, signals };

  test("the token's own address stops a tip, as Signals' does: the token refuses the share or keeps it", () => {
    const rows = predictPayouts(0n, [shake(TOKEN, 10_000, 9_000), shake(A, 9_000, 8_000, KEY2)], give(8_000, signals));
    expect(tipStops(rows, ctx).map((f) => [f.row, f.problem])).toEqual([
      [0, "token"],
      [2, "signals"],
    ]);
  });

  test("the raiser's own address is only flagged on a thank, and stops nothing; a pass that keeps nothing names no one", () => {
    const rows = predictPayouts(0n, [shake(RAISER, 10_000, 9_000), shake(TOKEN, 9_000, 9_000, KEY2)], give(9_000, GIVER));
    expect(payeeFindings(rows, ctx).map((f) => f.problem)).toEqual(["raiser"]);
    expect(tipStops(rows, ctx)).toEqual([]);
  });
});

describe("verifyThanked: success only from the transaction's own logs", () => {
  const shakes = [shake(A, 10_000, 9_500)];
  const thanked = () => {
    index = 0;
    return [
      log("Thanked", { token: TOKEN, reward: 30_000_000n, dataHash: zeroHash }),
      log("Shaken", { payee: A, position: 0n, margin: 1_500_000n, nextKey: KEY1, claimBps: 10_000, nextClaimBps: 9_500, dataHash: zeroHash }),
      log("Paid", { token: TOKEN, payee: A, amount: 1_500_000n }),
      log("Given", { signer: GIVER, payee: GIVER, amount: 28_500_000n, claimBps: 9_500, routeHash: zeroHash, dataHash: zeroHash }),
      log("Pending", { token: TOKEN, payee: GIVER, amount: 28_500_000n }),
    ];
  };

  test("Thanked, Given and one payout per nonzero row: success", () => {
    const verdict = verifyThanked(thanked(), { signedShakes: shakes, give: give(9_500) });
    expect(verdict.ok).toBe(true);
    if (verdict.ok) expect(verdict.receipt.rows.map((r) => r.eventName)).toEqual(["Thanked", "Shaken", "Paid", "Given", "Pending"]);
  });

  test("a missing payout is no success", () => {
    const logs = thanked().filter((l) => l.eventName !== "Paid");
    expect(verifyThanked(logs, { signedShakes: shakes, give: give(9_500) }).ok).toBe(false);
  });

  test("a Given for another signer is no success", () => {
    const other = { ...give(9_500), signer: B };
    expect(verifyThanked(thanked(), { signedShakes: shakes, give: other }).ok).toBe(false);
  });

  test("no Thanked is no success", () => {
    expect(verifyThanked(thanked().slice(1), { signedShakes: shakes, give: give(9_500) }).ok).toBe(false);
    expect(verifyThanked([], { signedShakes: shakes, give: give(9_500) }).ok).toBe(false);
  });

  test("a reward of zero: Thanked and Given with no payout is success", () => {
    index = 0;
    const logs = [
      log("Thanked", { token: TOKEN, reward: 0n, dataHash: zeroHash }),
      log("Given", { signer: GIVER, payee: GIVER, amount: 0n, claimBps: 10_000, routeHash: zeroHash, dataHash: zeroHash }),
    ];
    const verdict = verifyThanked(logs, { signedShakes: [], give: give(10_000) });
    expect(verdict.ok).toBe(true);
  });

  test("landed flags follow a second read of the chain's logs", () => {
    const logs = thanked();
    const verdict = verifyThanked(logs, { signedShakes: shakes, give: give(9_500) });
    if (!verdict.ok) throw new Error(verdict.why);
    expect(landedFlags(verdict.receipt, logs.slice(0, 3))).toEqual([true, true, true, false, false]);
    expect(landedFlags(verdict.receipt, logs)).toEqual([true, true, true, true, true]);
  });
});

describe("handLogsOf", () => {
  function raw(eventName: "Thanked" | "Paid", args: Record<string, unknown>, address: Address = CORE, logIndex = 0): RawLog {
    const topics = encodeEventTopics({ abi: CORE_ABI, eventName, args } as never) as Hex[];
    const data =
      eventName === "Thanked"
        ? encodeAbiParameters([{ type: "uint256" }, { type: "bytes32" }], [args.reward as bigint, zeroHash])
        : encodeAbiParameters([{ type: "uint256" }], [args.amount as bigint]);
    return { address, topics, data, blockNumber: 3n, blockHash: `0x${"01".repeat(32)}`, transactionHash: TX, logIndex };
  }

  test("keeps Core's events about this Hand, decoded; drops other Hands and other contracts", () => {
    const logs = [
      raw("Thanked", { handId: 7n, token: TOKEN, reward: 5n }, CORE, 0),
      raw("Paid", { handId: 8n, token: TOKEN, payee: A, amount: 5n }, CORE, 1),
      raw("Paid", { handId: 7n, token: TOKEN, payee: A, amount: 5n }, TOKEN, 2),
      raw("Paid", { handId: 7n, token: TOKEN, payee: A, amount: 5n }, CORE, 3),
    ];
    const out = handLogsOf(logs, CORE, 7n);
    expect(out.map((l) => [l.eventName, l.logIndex])).toEqual([
      ["Thanked", 0],
      ["Paid", 3],
    ]);
    expect(out[1]!.args.amount).toBe(5n);
  });
});

describe("droppedMargins", () => {
  test("a dropped shaker's share comes from the earlier route that holds its key", () => {
    const earlier = [{ keys: [RAISER, KEY1, KEY2], signedShakes: [shake(A, 10_000, 9_500, KEY1), shake(B, 9_500, 9_000, KEY2)] }];
    expect(droppedMargins([{ position: 1, key: KEY1, payee: B }], earlier)).toEqual([{ position: 1, key: KEY1, payee: B, bps: 500 }]);
  });
});

describe("spentOf: what a transaction cost its sender, from its receipt", () => {
  const receipt = { transactionHash: TX, from: RAISER, blockNumber: 194n, gasUsed: 178_996n, effectiveGasPrice: 1_000_000_007n };

  test("the fee is the gas used times the price paid, and the sender is the receipt's", () => {
    expect(spentOf(receipt)).toEqual({ hash: TX, from: RAISER, block: 194n, gasUsed: 178_996n, gasPrice: 1_000_000_007n, fee: 178_996_001_252_972n });
  });

  test("an OP Stack receipt's L1 data fee is added, whether it came as a number or as the node's hex", () => {
    expect(spentOf({ ...receipt, l1Fee: 5_000n }).fee).toBe(178_996_001_257_972n);
    expect(spentOf({ ...receipt, l1Fee: "0x1388" })).toMatchObject({ l1Fee: 5_000n, fee: 178_996_001_257_972n });
    expect(spentOf({ ...receipt, l1Fee: null }).l1Fee).toBeUndefined();
    expect(spentOf({ ...receipt, l1Fee: "not a number" }).l1Fee).toBeUndefined();
  });

  test("two steps add up: gas and fee of both", () => {
    // Who paid is read from EntryPoint's own record of the raiser's operation, with nobody charged for it.
    const ENTRY = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108" as const;
    const word = (value: bigint | string) => BigInt(value).toString(16).padStart(64, "0");
    const topic = (value: bigint | string) => `0x${word(value)}` as const;
    const operation = (sender: string, paymaster: bigint, charged: bigint, address: string = ENTRY) => ({
      ...receipt,
      logs: [{ address: address as typeof ENTRY, topics: ["0x49628fd1471006c1482da88028e9ce4dbb080b815c9b0344d39e5a8e6ec1419f" as const, topic(1n), topic(sender), topic(paymaster)], data: `0x${word(0n)}${word(1n)}${word(charged)}${word(9n)}` as const }],
    });
    const own = { raiser: RAISER, entryPoint: ENTRY };
    expect(spentOf(operation(RAISER, 0n, 0n), own).byAHand).toBe(true);
    // A smart account that paid in ETH, one paid in USDC, a stranger's in the same bundle, another contract's log, and a plain transaction.
    for (const other of [operation(RAISER, 0n, 5n), operation(RAISER, 7n, 0n), operation(TX.slice(0, 42), 0n, 0n), operation(RAISER, 0n, 0n, RAISER), receipt]) expect(spentOf(other, own).byAHand).toBeUndefined();
    const setup = spentOf({ ...receipt, gasUsed: 100_000n, effectiveGasPrice: 2n });
    const thanks = spentOf({ ...receipt, gasUsed: 50_000n, effectiveGasPrice: 4n, l1Fee: 7n });
    expect(totalSpent([setup, thanks])).toEqual({ gasUsed: 150_000n, fee: 400_007n });
    expect(totalSpent([])).toEqual({ gasUsed: 0n, fee: 0n });
  });

  test("dollars at the snapshot's ETH price, written as the cost line writes them", () => {
    expect(usdOfWei(178_996_001_252_972n, 2400)).toBe("0.43");
    expect(usdOfWei(1_073_976_000_000n, 2400)).toBe("0.0026");
    expect(usdOfWei(10n ** 18n, 2400)).toBe("2400.00");
    expect(usdOfWei(0n, 2400)).toBe("0");
  });
});

describe("predictTip: AHandTip's arithmetic", () => {
  const TIP: Address = "0x00000000000000000000000000000000000071b0";
  const USD = 1_000_000n;
  // Bob kept 10%, Vera 5%, as in the design's worked example.
  const route = [shake(A, 10_000, 9_000), shake(B, 9_000, 8_500, KEY2)];
  const ctx = { tipper: RAISER, tip: TIP, core: CORE };

  test("the thank's split of the tip: $10 is $1, $0.50 and $8.50", () => {
    const rows = predictTip(10n * USD, route, give(8_500), ctx);
    expect(rows.map((row) => row.amount)).toEqual([1n * USD, 500_000n, 8_500_000n]);
    expect(rows.at(-1)!.kind).toBe("helped");
  });

  test("the tipper's own share stays with the tipper and never passes to the giver", () => {
    const rows = predictTip(10n * USD, [shake(RAISER, 10_000, 9_000), route[1]!], give(8_500), ctx);
    expect(rows[0]).toMatchObject({ amount: 0n, stays: true });
    expect(rows.at(-1)!.amount).toBe(8_500_000n);
  });

  test("a share for Tip or Core is not moved, the giver's own included", () => {
    expect(predictTip(3n * USD, [shake(TIP, 10_000, 9_000)], give(9_000), ctx)[0]).toMatchObject({ amount: 0n, stays: true });
    expect(predictTip(3n * USD, [], give(10_000, CORE), ctx)[0]).toMatchObject({ amount: 0n, stays: true });
  });
});

describe("a helper who tips the passes after the thanks", () => {
  const ctx = { tipper: GIVER, tip: "0x00000000000000000000000000000000000071b0" as Address, core: CORE };

  test("with the helper as the Give's payee and the tipper, only the passes' kept shares leave", () => {
    const route = [shake(A, 10_000, 9_500), shake(B, 9_500, 9_200, KEY2)];
    const rows = predictTip(10_000_000n, route, give(9_200), ctx);
    expect(rows.map((row) => [row.payee, row.amount, row.stays ?? false])).toEqual([
      [A, 500_000n, false],
      [B, 300_000n, false],
      [GIVER, 0n, true],
    ]);
    expect(rows.reduce((sum, row) => sum + row.amount, 0n)).toBe(800_000n);
  });

  test("with no pass keeping a share, nothing would leave", () => {
    const rows = predictTip(10_000_000n, [shake(A, 10_000, 10_000)], give(10_000), ctx);
    expect(rows.every((row) => row.amount === 0n)).toBe(true);
  });
});

describe("tipPaysPasses: whether a tip from the helper pays a pass anything", () => {
  const TIP = "0x00000000000000000000000000000000000071b0" as Address;
  const SIGNALS = "0x00000000000000000000000000000000000051a1" as Address;
  const ctx = { tipper: GIVER, tip: TIP, core: CORE, raiser: RAISER, token: TOKEN, signals: SIGNALS };

  test("no share, no pass to tip", () => {
    expect(tipPaysPasses([], give(10_000), ctx)).toBe(false);
    expect(tipPaysPasses([shake(A, 10_000, 10_000), shake(B, 10_000, 10_000, KEY2)], give(10_000), ctx)).toBe(false);
  });

  test("a pass that kept a share for someone else is paid", () => {
    expect(tipPaysPasses([shake(A, 10_000, 9_500), shake(B, 9_500, 9_500, KEY2)], give(9_500), ctx)).toBe(true);
  });

  test("a share for the helper themself stays, so it pays no pass", () => {
    expect(tipPaysPasses([shake(GIVER, 10_000, 9_500)], give(9_500), ctx)).toBe(false);
    expect(tipPaysPasses([shake(GIVER, 10_000, 9_500), shake(B, 9_500, 9_200, KEY2)], give(9_200), ctx)).toBe(true);
  });

  test("a route that pays Signals' or the token's own address is not tipped at all", () => {
    expect(tipPaysPasses([shake(SIGNALS, 10_000, 9_500), shake(B, 9_500, 9_200, KEY2)], give(9_200), ctx)).toBe(false);
    expect(tipPaysPasses([shake(TOKEN, 10_000, 9_500), shake(B, 9_500, 9_200, KEY2)], give(9_200), ctx)).toBe(false);
  });

  test("a share with no payee is not counted (Core refuses it as AnonymousMargin)", () => {
    expect(tipPaysPasses([shake(zeroAddress, 10_000, 9_500)], give(9_500), ctx)).toBe(false);
  });
});

describe("mostToName: how much the field of a tip takes", () => {
  const ctx = { tipper: RAISER, tip: "0x00000000000000000000000000000000000071b0" as Address, core: CORE };
  const typed = (text: string, balance: bigint, route: SignedShake[], at: Give) => readMoney(text, 6, (amount) => mostToName(predictTip(amount, route, at, ctx), balance)).status;

  test("with every share leaving, no more than is held", () => {
    expect(typed("0.000002", 2n, [shake(A, 10_000, 9_000)], give(9_000))).toBe("ok");
    expect(typed("0.000003", 2n, [shake(A, 10_000, 9_000)], give(9_000))).toBe("too-much");
  });

  test("a unit that stays by rounding is not asked for: of 3 along two halves only 2 leave a giver who tips, so 2 is enough", () => {
    const halves = [shake(A, 10_000, 5_000), shake(B, 5_000, 0, KEY2)];
    expect(predictTip(3n, halves, give(0, RAISER), ctx).map((row) => row.amount)).toEqual([1n, 1n, 0n]);
    expect(typed("0.000003", 2n, halves, give(0, RAISER))).toBe("ok");
    // Of 2 nothing stays, so 2 units are asked for in full.
    expect(typed("0.000002", 1n, halves, give(0, RAISER))).toBe("too-much");
  });
});

describe("tippedAsPredicted: the tip's own record in the receipt", () => {
  const TIP: Address = "0x00000000000000000000000000000000000071b0";
  const ROUTE: Hex = `0x${"33".repeat(32)}`;
  const GIVE: Hex = `0x${"44".repeat(32)}`;
  const at = { tip: TIP, handId: 7n, tipper: RAISER, token: TOKEN, routeHash: ROUTE, giveHash: GIVE };
  const payouts = predictTip(10_000_000n, [shake(A, 10_000, 9_000)], give(9_000), { tipper: RAISER, tip: TIP, core: CORE });
  const logOf = (topics: unknown, types: string[], values: unknown[]) => ({ address: TIP, topics: topics as Hex[], data: encodeAbiParameters(types.map((type) => ({ type })), values) });
  /** What AHandTip logs for one tip: Tipped, then each payout. */
  const tipLogs = (handId: bigint, tipper: Address, [shaken, helped]: [bigint, bigint] = [1_000_000n, 9_000_000n], token = TOKEN, routeHash = ROUTE, giveHash = GIVE) =>
    [
      logOf(encodeEventTopics({ abi: TIP_ABI, eventName: "Tipped", args: { handId, tipper, token } }), ["uint256", "bytes32"], [shaken + helped, routeHash]),
      logOf(encodeEventTopics({ abi: TIP_ABI, eventName: "ShakerTipped", args: { handId, payee: A, tipper } }), ["uint256", "uint256"], [0n, shaken]),
      logOf(encodeEventTopics({ abi: TIP_ABI, eventName: "GiverTipped", args: { handId, signer: GIVER, tipper } }), ["address", "uint256", "bytes32"], [GIVER, helped, giveHash]),
    ] as never[];
  const told = (...logs: never[][]) => tippedAsPredicted({ logs: logs.flat() }, payouts, at);

  test("is the tip of this Hand by this payer, of the amounts shown", () => {
    expect(told(tipLogs(7n, RAISER))).toBe(true);
    expect(told(tipLogs(7n, RAISER, [1_000_000n, 8_999_999n]))).toBe(false);
    expect(told([])).toBe(false);
  });

  test("another Hand's, another payer's or another token's tip of the same amounts is not it", () => {
    expect(told(tipLogs(8n, RAISER))).toBe(false);
    expect(told(tipLogs(7n, B))).toBe(false);
    expect(told(tipLogs(7n, RAISER, undefined, B))).toBe(false);
  });

  test("the same amounts along another route, or to another Give, are not it", () => {
    expect(told(tipLogs(7n, RAISER, undefined, undefined, zeroHash))).toBe(false);
    expect(told(tipLogs(7n, RAISER, undefined, undefined, undefined, zeroHash))).toBe(false);
  });

  test("other tips in the same transaction do not hide it", () => {
    expect(told(tipLogs(8n, RAISER), tipLogs(7n, RAISER), tipLogs(7n, B))).toBe(true);
  });
});

describe("closedTo: what closes the thank screen", () => {
  const MINE: Hex = `0x${"11".repeat(32)}`;
  const OTHER: Hex = `0x${"22".repeat(32)}`;
  test("a refund closes it at once", () => {
    expect(closedTo("refunded", undefined, MINE)).toBe("refunded");
  });
  test("a thanks closes it only once Core's record names another Give", () => {
    expect(closedTo("thanked", OTHER, MINE)).toBe("other");
    // Not yet read: the thanks that just landed may be this very one.
    expect(closedTo("thanked", undefined, MINE)).toBeUndefined();
    // This very Give, in any case: the raiser's own thanks, never "another answer".
    expect(closedTo("thanked", MINE.toUpperCase().replace("0X", "0x") as Hex, MINE)).toBeUndefined();
  });
  test("an open or expired Hand is not closed by it", () => {
    expect(closedTo("open", OTHER, MINE)).toBeUndefined();
    expect(closedTo("expired", OTHER, MINE)).toBeUndefined();
  });
});
