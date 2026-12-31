import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ContractFunctionZeroDataError,
  createWalletClient,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  getAddress,
  hashStruct,
  hashTypedData,
  http,
  keccak256,
  pad,
  stringToBytes,
  toFunctionSelector,
  zeroAddress,
  zeroHash,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { DATA_FORMAT, dataHashOf, textValue, type Statement } from "../src/data.js";
import {
  AUTHOR_NAME,
  AUTHOR_TYPES,
  DOWN_WINDOW,
  SHAKER_TYPES,
  SIGNAL,
  SIGNALS_ABI,
  askingSideOf,
  authorTypedData,
  mintGiveCall,
  mintRaiseCall,
  mintShakeCall,
  mintThankCall,
  namesAuthor,
  raiserDownBase,
  raiserDownTakes,
  readAsker,
  signalsListOf,
  checkReplyOnChain,
  decodeSignalsError,
  downRaiserCall,
  downGiverCall,
  handEndOf,
  measuredPrice,
  downCalls,
  downWindowAt,
  downWindowEndOf,
  readAccountSignals,
  readDonees,
  readDowns,
  findDownsOn,
  readRaiseMinted,
  readRaiserDownedBy,
  readDownWindow,
  readRoom,
  readShakeMinted,
  readHandDowns,
  readSignalsSetup,
  readThankedGiver,
  replyDownPrice,
  roomOf,
  shakerTypedData,
  signalsErrorOf,
  signalsReplyOf,
  giverDownPrice,
} from "../src/down.js";
import { donateCall, donationCalls, donationCounts, donationOf, readDonation, rootOf } from "../src/donation.js";
import { routeHash } from "../src/hash.js";
import { collectRecord, routeOf } from "../src/proof.js";
import { replyAddressOf, signReply } from "../src/reply.js";
import { verifyWhy, whyHandOf } from "../src/why.js";
import { newKey, signGiveWithKey, signGiveWithWallet, signShake, toCoreSignature } from "../src/sign.js";
import { CORE_ABI, approveCall, type Call } from "../src/tx.js";
import { domain, type Give, type Hand, type Shake, type SignedShake } from "../src/types.js";
import { ANVIL_KEYS, REPO_ROOT } from "./helpers/anvil.js";
import { startChain, type Chain } from "./helpers/index.js";

const SIGNALS: Address = "0x5160000000000000000000000000000000000001";
const USD: Address = "0x5160000000000000000000000000000000000002";

describe("the Downs on an account where a node answers with no data", () => {
  const signals: Address = "0x5160000000000000000000000000000000000001";
  const account: Address = "0x5160000000000000000000000000000000000003";
  /** A node whose `downed` is 3 from block 100 on, and that answers nothing at the blocks in `blank`. */
  const nodeOf = (blank: (block: bigint) => boolean) =>
    ({
      getBlockNumber: async () => 200n,
      readContract: async ({ blockNumber }: { blockNumber: bigint }) => {
        if (blank(blockNumber)) throw new ContractFunctionZeroDataError({ functionName: "downed" });
        return blockNumber >= 100n ? 3n : 0n;
      },
      getContractEvents: async () => [],
    }) as never;

  it("counts no data as nothing before Signals' deployment, and throws after it", async () => {
    // Deployed at 50: a node with nothing before it is right, and the halving reads on.
    await expect(findDownsOn(nodeOf((block) => block < 50n), signals, account, { fromBlock: 50n })).resolves.toEqual([]);
    // A node that keeps no state past some blocks answers nothing there: that is not "nothing downed yet".
    await expect(findDownsOn(nodeOf((block) => block > 50n && block < 100n), signals, account, { fromBlock: 50n })).rejects.toThrow();
    // Where the deployment is not known, no data counts as nothing anywhere.
    await expect(findDownsOn(nodeOf((block) => block < 100n), signals, account)).resolves.toEqual([]);
  });
});

describe("a Hand's end and its window", () => {
  it("is the thank when it came before the expiry, else the expiry, and lasts 30 days", () => {
    expect(handEndOf({ expiry: 1_000, closedAt: 400 })).toBe(400);
    expect(handEndOf({ expiry: 1_000, closedAt: 0 })).toBe(1_000);
    // A refund comes at or after the expiry: the end is still the expiry.
    expect(handEndOf({ expiry: 1_000, closedAt: 1_500 })).toBe(1_000);
    expect(handEndOf({ expiry: 0, closedAt: 0 })).toBeUndefined();
    expect(downWindowEndOf({ expiry: 1_000, closedAt: 400 })).toBe(400 + 30 * 86_400);
  });

  it("takes a Down from the end's second to the window's last, both included", () => {
    const hand = { expiry: 1_000, closedAt: 400 };
    expect(downWindowAt({ expiry: 0, closedAt: 0 }, 5)).toBe("missing");
    expect(downWindowAt(hand, 399)).toBe("before");
    expect(downWindowAt(hand, 400)).toBe("open");
    expect(downWindowAt(hand, 400 + DOWN_WINDOW)).toBe("open");
    expect(downWindowAt(hand, 401 + DOWN_WINDOW)).toBe("late");
  });
});

describe("the price of a Down", () => {
  it("is 1 % of what it is priced by, in whole millionths of one token", () => {
    expect(replyDownPrice(25_000_000n, 6)).toEqual({ amount: 250_000n, weight: 250_000n });
    expect(giverDownPrice(100_000_000n, 6)).toEqual({ amount: 1_000_000n, weight: 1_000_000n });
    // 18 decimals: the part under a millionth is neither paid nor weighed.
    expect(giverDownPrice(10n ** 18n + 123n, 18)).toEqual({ amount: 10n ** 16n, weight: 10_000n });
    // Less than a millionth of a token weighs nothing: Signals refuses it.
    expect(measuredPrice(10n ** 11n, 18)).toBeUndefined();
    expect(replyDownPrice(99n, 6)).toBeUndefined();
  });

  it("against a raiser is the signed reply's price or the room left, whichever is less", () => {
    expect(roomOf(100_000_000n, 0n)).toBe(1_000_000n);
    expect(roomOf(100_000_000n, 1_000_000n)).toBe(0n);
    expect(raiserDownTakes(25_000_000n, 1_000_000n, 6)).toEqual({ amount: 250_000n, weight: 250_000n });
    expect(raiserDownTakes(100_000_000n, 300_000n, 6)).toEqual({ amount: 300_000n, weight: 300_000n });
    expect(raiserDownTakes(100_000_000n, 0n, 6)).toBeUndefined();
  });

  it("against a raiser is priced by the reply's reward or, as the giver chooses, by the Hand's whole reward", () => {
    // Replied to at $1, the Hand funded to $10,000: a cent by the reply, $100 by the whole reward, within a room of $100.
    const room = roomOf(10_000_000_000n, 0n);
    expect(raiserDownTakes(raiserDownBase(1_000_000n, 10_000_000_000n, false), room, 6)).toEqual({ amount: 10_000n, weight: 10_000n });
    expect(raiserDownTakes(raiserDownBase(1_000_000n, 10_000_000_000n, true), room, 6)).toEqual({ amount: 100_000_000n, weight: 100_000_000n });
    // A reply of zero takes nothing by itself, and the Hand's price by the whole reward.
    expect(raiserDownTakes(raiserDownBase(0n, 100_000_000n, false), 1_000_000n, 6)).toBeUndefined();
    expect(raiserDownTakes(raiserDownBase(0n, 100_000_000n, true), 1_000_000n, 6)).toEqual({ amount: 1_000_000n, weight: 1_000_000n });
  });
});

describe("a donation's arithmetic", () => {
  it("is 1 % of the reward, rounded up as Signals works it out, and nothing of no reward", () => {
    expect(donationOf(5_000_000n)).toBe(50_000n);
    expect(donationOf(101n)).toBe(2n);
    expect(donationOf(1n)).toBe(1n);
    expect(donationOf(0n)).toBe(0n);
  });

  it("counts half to each side when the asking side donates, and half to the giver alone when the giver does", () => {
    expect(donationCounts(2_000_001n, 6, "asking")).toEqual({ asking: 1_000_001n, giving: 1_000_000n });
    expect(donationCounts(2_000_001n, 6, "giving")).toEqual({ asking: 0n, giving: 1_000_000n });
    expect(donationCounts(2n * 10n ** 18n, 18, "asking")).toEqual({ asking: 1_000_000n, giving: 1_000_000n });
  });

  it("shows the square root of the whole tokens counted", () => {
    const at = (dollars: number) => rootOf(BigInt(Math.round(dollars * 1e6)));
    expect([0, 0.999999, 1, 3.99, 4, 8.5, 9, 99, 100, 1_000_000].map(at)).toEqual([0n, 0n, 1n, 1n, 2n, 2n, 3n, 9n, 10n, 1_000n]);
  });
});

describe("Signals' errors", () => {
  it("are named by their selectors, as checkReply answers", () => {
    for (const name of ["NotTheData", "NoReplyKey", "NotReplied", "ImpossibleReward", "CannotDownRaiser", "AlreadyDowned", "NotRaised", "InvalidRoute", "NoShaker", "NoConsent"] as const) {
      expect(signalsErrorOf(toFunctionSelector(`${name}()`))).toBe(name);
    }
    expect(signalsErrorOf(toFunctionSelector("OwnableUnauthorizedAccount(address)"))).toBe("OwnableUnauthorizedAccount");
    expect(signalsErrorOf("0x00000000")).toBeUndefined();
    expect(decodeSignalsError(toFunctionSelector("NoRoom()"))).toBe("NoRoom");
  });
});

describe("the signed reply and the calls", () => {
  const statements: Statement[] = [
    { name: "title", value: textValue("A quiet café") },
    { name: "reply.a1", value: pad("0x00000000000000000000000000000000000a11ce", { size: 32 }) },
    { name: "content", value: textValue("Sockets, Wi-Fi.") },
  ];

  it("carries the Hand's whole list sorted, so it hashes to the Hand's dataHash", () => {
    const reply = signalsReplyOf({ reward: 5n, sig: "0x01", statements });
    expect(reply.names).toEqual([...reply.names].sort());
    const hashed = keccak256(
      encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32[]" }, { type: "bytes32[]" }], [DATA_FORMAT, reply.names, reply.values]),
    );
    expect(hashed).toBe(dataHashOf(statements));
  });

  it("show Signals the list a signed reply shows, and say whether it names an author", () => {
    const list = signalsListOf(statements);
    expect(list).toEqual({ names: signalsReplyOf({ reward: 5n, sig: "0x01", statements }).names, values: signalsReplyOf({ reward: 5n, sig: "0x01", statements }).values });
    expect(namesAuthor(list)).toBe(false);
    const authored = signalsListOf([...statements, { name: "author", value: pad("0x00000000000000000000000000000000000000a3", { size: 32 }) }]);
    expect(namesAuthor(authored)).toBe(true);
    // Any value under the name counts, as it does for mintThank: the name alone keeps the raiser out.
    expect(namesAuthor(signalsListOf([{ name: "author", value: textValue("not an account") }]))).toBe(true);
    expect(AUTHOR_NAME).toBe(`0x${Buffer.from("author").toString("hex").padEnd(64, "0")}`);
  });

  it("name who asked: the one recorded, else the raiser of a Hand without data, else nobody until a mint", () => {
    const raiser = getAddress("0x00000000000000000000000000000000000000a1");
    const author = getAddress("0x00000000000000000000000000000000000000a3");
    expect(askingSideOf({ raiser, dataHash: zeroHash }, undefined)).toBe(raiser);
    expect(askingSideOf({ raiser, dataHash: dataHashOf(statements) }, undefined)).toBeUndefined();
    expect(askingSideOf({ raiser, dataHash: dataHashOf(statements) }, author)).toBe(author);
    expect(askingSideOf({ raiser, dataHash: zeroHash }, author)).toBe(author);
  });

  it("mint the thank with the Hand's list, and none for a Hand without data", () => {
    const give: Give = { signer: getAddress("0x00000000000000000000000000000000000000a1"), payee: getAddress("0x00000000000000000000000000000000000000a2"), claimBps: 9_000, routeHash: zeroHash, dataHash: zeroHash };
    const list = signalsListOf(statements);
    expect(decodeFunctionData({ abi: SIGNALS_ABI, data: mintThankCall(SIGNALS, 7n, give, list).data })).toEqual({ functionName: "mintThank", args: [7n, give, list.names, list.values] });
    expect(decodeFunctionData({ abi: SIGNALS_ABI, data: mintThankCall(SIGNALS, 7n, give).data })).toEqual({ functionName: "mintThank", args: [7n, give, [], []] });
    expect(decodeFunctionData({ abi: SIGNALS_ABI, data: mintGiveCall(SIGNALS, 7n, give).data })).toEqual({ functionName: "mintGive", args: [7n, give] });
  });

  it("sign an author's consent to the Hand itself, by Core's Hand type, as Signals' AUTHOR_TYPEHASH has it", () => {
    const hand: Hand = { handId: 7n, raiser: getAddress("0x00000000000000000000000000000000000000a1"), token: USD, rootKey: getAddress("0x00000000000000000000000000000000000000a4"), payoutGasK: 200, minClaimBps: 5_000, dataHash: dataHashOf(statements) };
    const typehash = keccak256(stringToBytes("Author(Hand hand)Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"));
    const handHash = hashStruct({ data: hand, primaryType: "Hand", types: AUTHOR_TYPES });
    expect(hashStruct({ data: { hand }, primaryType: "Author", types: AUTHOR_TYPES })).toBe(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [typehash, handHash])));
    expect(authorTypedData({ chainId: 8453, signals: SIGNALS }, hand).domain).toEqual({ name: "aHand", version: "signals", chainId: 8453, verifyingContract: SIGNALS });
  });

  it("mint the raiser's Signal by the Hand's number, and a payee's by the thanked Give, its route and the Shake's place", () => {
    const address = (last: string) => getAddress(`0x${last.padStart(40, "0")}`);
    const give: Give = { signer: address("a1"), payee: address("a2"), claimBps: 9_000, routeHash: zeroHash, dataHash: zeroHash };
    const shakes: Shake[] = [
      { nextKey: address("b1"), payee: address("a5"), claimBps: 10_000, nextClaimBps: 9_000, dataHash: zeroHash },
      { nextKey: address("b2"), payee: address("a6"), claimBps: 9_000, nextClaimBps: 9_000, dataHash: textValue("Passing it on.") },
    ];
    expect(decodeFunctionData({ abi: SIGNALS_ABI, data: mintRaiseCall(SIGNALS, 7n).data })).toEqual({ functionName: "mintRaise", args: [7n] });
    const own = mintShakeCall(SIGNALS, 7n, give, shakes, 1);
    expect(own.to).toBe(SIGNALS);
    expect(decodeFunctionData({ abi: SIGNALS_ABI, data: own.data })).toEqual({ functionName: "mintShake", args: [7n, give, shakes, 1n, "0x"] });
    expect(decodeFunctionData({ abi: SIGNALS_ABI, data: mintShakeCall(SIGNALS, 7n, give, shakes, 0, "0xabcd").data }).args).toEqual([7n, give, shakes, 0n, "0xabcd"]);
  });

  it("sign a payee's consent to the Hand, the account, the Shake's place and its next key, as Signals' SHAKER_TYPEHASH has it", () => {
    const address = (last: string) => getAddress(`0x${last.padStart(40, "0")}`);
    const hand: Hand = { handId: 7n, raiser: address("a1"), token: USD, rootKey: address("a4"), payoutGasK: 200, minClaimBps: 5_000, dataHash: `0x${"11".repeat(32)}` };
    const typed = shakerTypedData({ chainId: 8453, signals: SIGNALS }, hand, { account: address("a5"), position: 1, nextKey: address("a6") });
    expect(typed.domain).toEqual({ name: "aHand", version: "signals", chainId: 8453, verifyingContract: SIGNALS });
    // The three values below were computed outside the SDK and viem, with Foundry's `cast keccak` and `cast abi-encode`.
    expect(keccak256(stringToBytes("Shaker(Hand hand,address account,uint256 position,address nextKey)Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"))).toBe("0x3e59c07a660ff65336cccd6bedcbec572aed0d9aaaf1586153331cd227a0e73f");
    expect(hashStruct({ data: typed.message, primaryType: "Shaker", types: SHAKER_TYPES })).toBe("0x093feab8a02a11c472aab4cfb893e521a1865319032c53c069204e7a3ff5a580");
    expect(hashTypedData(typed)).toBe("0x840d547f7b58c9c0f841cb71c52a72ef06f0625efd11df90630ab58bfc56c685");
  });

  it("are Signals' downRaiser and downGiver, with the approval first only when paid in fresh units", () => {
    const reply = signalsReplyOf({ reward: 25_000_000n, sig: "0xabcd", statements });
    const textHash = textValue("No answer came.");
    const asker = downRaiserCall(SIGNALS, 7n, reply, { payment: { byCounted: false, doneeId: 2n }, textHash, byWhole: false });
    expect(asker.to).toBe(SIGNALS);
    expect(decodeFunctionData({ abi: SIGNALS_ABI, data: asker.data })).toEqual({
      functionName: "downRaiser",
      args: [7n, reply, false, false, 2n, textHash],
    });
    const byWhole = downRaiserCall(SIGNALS, 7n, reply, { payment: { byCounted: true }, textHash, byWhole: true });
    expect(decodeFunctionData({ abi: SIGNALS_ABI, data: byWhole.data }).args).toEqual([7n, reply, true, true, 0n, textHash]);
    // The two choices stand side by side in the call: one alone shows that neither takes the other's place.
    const wholeInMoney = downRaiserCall(SIGNALS, 7n, reply, { payment: { byCounted: false, doneeId: 2n }, textHash, byWhole: true });
    expect(decodeFunctionData({ abi: SIGNALS_ABI, data: wholeInMoney.data }).args).toEqual([7n, reply, true, false, 2n, textHash]);

    const give: Give = { signer: getAddress("0x00000000000000000000000000000000000000a1"), payee: getAddress("0x00000000000000000000000000000000000000a2"), claimBps: 9_000, routeHash: zeroHash, dataHash: zeroHash };
    const giver = downGiverCall(SIGNALS, 7n, give, { payment: { byCounted: true }, textHash });
    expect(decodeFunctionData({ abi: SIGNALS_ABI, data: giver.data })).toEqual({ functionName: "downGiver", args: [7n, give, true, 0n, textHash] });

    expect(downCalls({ measure: USD, signals: SIGNALS, amount: 250_000n, payment: { byCounted: true }, down: giver })).toEqual([giver]);
    expect(downCalls({ measure: USD, signals: SIGNALS, amount: 250_000n, payment: { byCounted: false, doneeId: 2n }, down: asker })).toEqual([
      approveCall(USD, SIGNALS, 250_000n),
      asker,
    ]);
  });
});

const signalsBuilt = join(REPO_ROOT, "contracts/out/AHandSignals.sol/AHandSignals.json");

describe.skipIf(!existsSync(signalsBuilt))("downs and donations on a running Signals beside Core", () => {
  const raiser = privateKeyToAccount(ANVIL_KEYS[1]!);
  const thankedGiver = privateKeyToAccount(ANVIL_KEYS[2]!);
  const giver = privateKeyToAccount(ANVIL_KEYS[4]!);
  const donee = privateKeyToAccount(ANVIL_KEYS[9]!).address;
  const REWARD = 100_000_000n;
  const replySecret = keccak256(stringToBytes("the Hand's reply key in the down tests"));

  let chain: Chain;
  let signals: Address;
  let usd: Address;
  let handId: bigint;
  let hand: Hand;
  let give: Give;
  let statements: Statement[];

  async function send(account: typeof raiser, call: Call): Promise<bigint> {
    const wallet = createWalletClient({ account, chain: foundry, transport: http(chain.rpc) });
    const hash = await wallet.sendTransaction({ to: call.to, data: call.data, chain: foundry });
    const reply = await chain.client.waitForTransactionReceipt({ hash, pollingInterval: 50 });
    if (reply.status !== "success") throw new Error(`${hash} reverted`);
    return reply.blockNumber;
  }

  async function replyFor(who: Address, reward: bigint) {
    const sig = await signReply(replySecret, { chainId: foundry.id, signals, handId, giver: who, reward, dataHash: hand.dataHash });
    return signalsReplyOf({ reward, sig, statements });
  }

  beforeAll(async () => {
    chain = await startChain();
    usd = chain.tokens.find((token) => token.kind === "usd")!.address;

    // Signals as DeploySignals deploys it, with no Uniswap: Core stands in for both swap contracts.
    const artifact = JSON.parse(readFileSync(signalsBuilt, "utf8")) as { abi: Abi; bytecode: { object: Hex } };
    const hash = await chain.wallet.deployContract({
      abi: artifact.abi,
      bytecode: artifact.bytecode.object,
      args: [chain.core, chain.deployer.address, usd, chain.core, chain.core, "0x0000000000000000000000000000000000000000"],
      account: chain.deployer,
      chain: foundry,
    });
    signals = getAddress((await chain.client.waitForTransactionReceipt({ hash })).contractAddress!);
    await send(chain.deployer, { to: signals, data: encodeAddDonee(donee) });

    // A Hand whose root list names its reply key, raised and thanked to `thankedGiver`.
    const root = newKey();
    statements = [
      { name: "content", value: textValue("Who can fix a 1978 Vespa in Lisbon?") },
      { name: "reply.a1", value: pad(replyAddressOf(replySecret), { size: 32 }) },
    ];
    const dataHash = dataHashOf(statements);
    const { timestamp } = await chain.client.getBlock();
    await send(raiser, approveCall(usd, chain.core, REWARD));
    await send(raiser, {
      to: chain.core,
      data: encodeCore("raise", [usd, REWARD, Number(timestamp) + 86_400, root.address, 200, 5_000, dataHash]),
    });
    handId = await chain.client.readContract({ address: chain.core, abi: CORE_ABI, functionName: "handsCount" });
    hand = { handId, raiser: raiser.address, token: usd, rootKey: root.address, payoutGasK: 200, minClaimBps: 5_000, dataHash };
    give = { signer: thankedGiver.address, payee: thankedGiver.address, claimBps: 10_000, routeHash: zeroHash, dataHash: zeroHash };
    const at = domain(foundry.id, chain.core);
    const signedGive = {
      give,
      keySig: await signGiveWithKey(root.privateKey, at, hand, give),
      giverSig: toCoreSignature(await signGiveWithWallet(thankedGiver, at, hand, give)),
    };
    await send(raiser, { to: chain.core, data: encodeCore("thank", [handId, [], signedGive, zeroHash]) });
  }, 120_000);

  afterAll(async () => {
    await chain?.stop();
  });

  it("reads the setup, the donees, the giver Core keeps and the window", async () => {
    expect(await readSignalsSetup(chain.client, signals)).toEqual({ core: chain.core, measure: usd, decimals: 6 });
    expect(await readDonees(chain.client, signals)).toEqual([{ doneeId: 1n, account: donee }]);
    expect(await readThankedGiver(chain.client, chain.core, handId)).toMatchObject({ giver: thankedGiver.address, claimBps: 10_000, shakesCount: 0 });
    const window = await readDownWindow(chain.client, chain.core, handId);
    const closedAt = (await chain.client.readContract({ address: chain.core, abi: CORE_ABI, functionName: "hands", args: [handId] }))[3];
    expect(window).toEqual({ end: closedAt, windowEnd: closedAt + DOWN_WINDOW });
    expect(await readDownWindow(chain.client, chain.core, 999n)).toBeUndefined();
  });

  it("checks a signed reply as downRaiser will, and names what fails", async () => {
    const good = await replyFor(giver.address, 25_000_000n);
    const at = { signals, handId, giver: giver.address };
    expect(await checkReplyOnChain(chain.client, at, good)).toEqual({ ok: true });
    expect(await checkReplyOnChain(chain.client, at, { ...good, reward: 26_000_000n })).toMatchObject({ ok: false, error: "NotReplied" });
    expect(await checkReplyOnChain(chain.client, at, { ...good, values: [...good.values].reverse() })).toMatchObject({ ok: false, error: "NotTheData" });
    expect(await checkReplyOnChain(chain.client, at, await replyFor(giver.address, REWARD + 1n))).toMatchObject({ ok: false, error: "ImpossibleReward" });
    // A reply of zero holds: by its own reward it takes nothing, by the Hand's whole reward it takes the Hand's price.
    expect(await checkReplyOnChain(chain.client, at, await replyFor(giver.address, 0n))).toEqual({ ok: true });
    const thanked = await replyFor(thankedGiver.address, 25_000_000n);
    expect(await checkReplyOnChain(chain.client, { ...at, giver: thankedGiver.address }, thanked)).toMatchObject({ ok: false, error: "CannotDownRaiser" });
  });

  it("takes a giver's Down on the raiser out of the room, paid to the donee", async () => {
    const reply = await replyFor(giver.address, 25_000_000n);
    expect(await readRoom(chain.client, { signals, core: chain.core, handId })).toEqual({ room: 1_000_000n, taken: 0n, reward: REWARD });
    expect(await readRaiserDownedBy(chain.client, signals, handId, giver.address)).toBe(false);

    const price = raiserDownTakes(reply.reward, 1_000_000n, 6)!;
    const payment = { byCounted: false, doneeId: 1n } as const;
    const down = downRaiserCall(signals, handId, reply, { payment, textHash: textValue("Replied, then thanked someone else."), byWhole: false });
    let block = 0n;
    for (const call of downCalls({ measure: usd, signals, amount: price.amount, payment, down })) block = await send(giver, call);

    expect(await readRaiserDownedBy(chain.client, signals, handId, giver.address)).toBe(true);
    expect(await readRoom(chain.client, { signals, core: chain.core, handId })).toEqual({ room: 750_000n, taken: 250_000n, reward: REWARD });
    expect(await readAccountSignals(chain.client, signals, raiser.address)).toMatchObject({ downed: 250_000n, down: 0n });
    expect(await checkReplyOnChain(chain.client, { signals, handId, giver: giver.address }, reply)).toMatchObject({ ok: false, error: "AlreadyDowned" });

    // Sent again, Signals refuses it, and the SDK names the refusal.
    const again = await chain.client
      .call({ account: giver.address, to: down.to, data: down.data })
      .then(() => undefined, (error: unknown) => decodeSignalsError(error));
    expect(again).toBe("AlreadyDowned");

    const downs = await readDowns(chain.client, signals, handId, { fromBlock: block });
    expect(downs).toHaveLength(1);
    expect(downs[0]).toMatchObject({ from: giver.address, to: raiser.address, role: "raiser", amount: 250_000n, weight: 250_000n, base: 25_000_000n, byCounted: false, doneeId: 1n });
  });

  it("records nobody as having asked on a Hand with data until its list is shown, then the raiser", async () => {
    expect(await readAsker(chain.client, signals, handId)).toBeUndefined();
    expect(askingSideOf(hand, undefined)).toBeUndefined();
    const down = downGiverCall(signals, handId, give, { payment: { byCounted: true }, textHash: zeroHash });
    const refused = await chain.client
      .call({ account: raiser.address, to: down.to, data: down.data })
      .then(() => undefined, (error: unknown) => decodeSignalsError(error));
    expect(refused).toBe("AskerNotRecorded");

    // Anyone shows the list; it names no author, so the raiser is recorded.
    await send(giver, mintThankCall(signals, handId, give, signalsListOf(statements)));
    expect(await readAsker(chain.client, signals, handId)).toBe(raiser.address);
    expect(await readAccountSignals(chain.client, signals, raiser.address)).toMatchObject({ thank: 1n });
  });

  it("takes the asker's Down on the thanked giver at 1 % of the reward, once", async () => {
    const price = giverDownPrice(REWARD, 6)!;
    const payment = { byCounted: false, doneeId: 1n } as const;
    expect(askingSideOf(hand, await readAsker(chain.client, signals, handId))).toBe(raiser.address);
    const down = downGiverCall(signals, handId, give, { payment, textHash: zeroHash });
    for (const call of downCalls({ measure: usd, signals, amount: price.amount, payment, down })) await send(raiser, call);

    expect(await readHandDowns(chain.client, signals, handId)).toEqual({ againstRaiser: 250_000n, againstGiver: true });
    // The mint before it gave the thanked giver its 🙌.
    expect(await readAccountSignals(chain.client, signals, thankedGiver.address)).toEqual({ counted: 0n, downed: 1_000_000n, raise: 0n, shake: 0n, give: 1n, thank: 0n, up: 0n, down: 1n });
    const downs = await readDowns(chain.client, signals, handId, { fromBlock: 0n });
    expect(downs.map((down) => down.role)).toEqual(["raiser", "giver"]);
    expect(downs[1]).toMatchObject({ from: raiser.address, to: thankedGiver.address, amount: 1_000_000n, base: REWARD });
  });

  it("finds the Downs on an account by `downed` at past blocks, and proves a 👎's words by its receipt alone", async () => {
    const onRaiser = await findDownsOn(chain.client, signals, raiser.address);
    expect(onRaiser).toHaveLength(1);
    expect(onRaiser[0]).toMatchObject({ from: giver.address, to: raiser.address, role: "raiser", weight: 250_000n });
    const onGiver = await findDownsOn(chain.client, signals, thankedGiver.address, { fromBlock: 1n });
    expect(onGiver.map((one) => one.role)).toEqual(["giver"]);
    expect(await findDownsOn(chain.client, signals, donee)).toEqual([]);
    // The same as a search of the Hand's logs gives.
    const all = await readDowns(chain.client, signals, handId, { fromBlock: 0n });
    expect([...onRaiser, ...onGiver].map((one) => one.transactionHash).sort()).toEqual(all.map((one) => one.transactionHash).sort());

    const put = onRaiser[0]!;
    const hand = { chainId: foundry.id, core: chain.core, handId };
    const record = { v: 1 as const, hand: whyHandOf(hand), kind: "down" as const, text: "Replied, then thanked someone else.", tx: put.transactionHash, log: put.logIndex };
    expect(await verifyWhy(chain.client, record, { signals, hand })).toMatchObject({ from: giver.address, role: "raiser" });
    expect(await verifyWhy(chain.client, { ...record, text: "Something else." }, { signals, hand })).toBeUndefined();
    // Another emitter at that place, another Hand, another place: none of them is this 👎.
    expect(await verifyWhy(chain.client, record, { signals: chain.core, hand })).toBeUndefined();
    expect(await verifyWhy(chain.client, { ...record, hand: whyHandOf({ ...hand, handId: handId + 1n }) }, { signals, hand: { ...hand, handId: handId + 1n } })).toBeUndefined();
    expect(await verifyWhy(chain.client, { ...record, log: put.logIndex + 1 }, { signals, hand })).toBeUndefined();
    expect(await verifyWhy(chain.client, { ...record, tx: `0x${"ee".repeat(32)}` }, { signals, hand })).toBeUndefined();
  });

  it("takes one donation a side, straight to the donee, counted half and half, the giver's own half to it alone", async () => {
    const at = { measure: usd, signals, handId, give, doneeId: 1n };
    const call = (account: Address, to: Call) =>
      chain.client.call({ account, to: to.to, data: to.data }).then(() => undefined, (error: unknown) => decodeSignalsError(error));
    const held = () => chain.client.readContract({ address: usd, abi: erc20Abi, functionName: "balanceOf", args: [donee] });

    // Recorded by the mint above: the raiser asked, and the giver has its 🙌.
    expect(await readDonation(chain.client, signals, handId, "asking")).toEqual({ asker: raiser.address, giveMinted: true, donation: undefined });
    expect(await call(giver.address, donateCall(signals, handId, give, 1n))).toBe("NotADonor");
    expect(await call(raiser.address, donateCall(signals, handId, give, 9n))).toBe("UnlistedDonee");

    const before = await held();
    const asked = donationCalls({ ...at, reward: REWARD, allowance: 0n });
    expect(asked.map((one) => one.step)).toEqual(["approve", "donate"]);
    for (const one of asked) await send(raiser, one.call);
    expect((await held()) - before).toBe(donationOf(REWARD));
    expect(await readDonation(chain.client, signals, handId, "asking")).toMatchObject({ donation: { doneeId: 1n, reached: 1_000_000n } });
    expect(await readAccountSignals(chain.client, signals, raiser.address)).toMatchObject({ counted: 500_000n, up: 0n });
    expect(await readAccountSignals(chain.client, signals, thankedGiver.address)).toMatchObject({ counted: 500_000n, up: 0n });
    expect(await call(raiser.address, donateCall(signals, handId, give, 1n))).toBe("AlreadyDonated");

    // The giver's side is its own: still open, and it counts to the giver alone.
    expect(await readDonation(chain.client, signals, handId, "giving")).toMatchObject({ donation: undefined });
    for (const one of donationCalls({ ...at, reward: REWARD, allowance: 0n })) await send(thankedGiver, one.call);
    expect(await readAccountSignals(chain.client, signals, thankedGiver.address)).toMatchObject({ counted: 1_000_000n, up: 1n });
    expect(await readAccountSignals(chain.client, signals, raiser.address)).toMatchObject({ counted: 500_000n, up: 0n });
  });

  it("asks for each step of a donation only when it is needed", () => {
    const mint = mintThankCall(signals, handId, give, signalsListOf(statements));
    const at = { measure: usd, signals, handId, give, doneeId: 1n, reward: REWARD };
    expect(donationCalls({ ...at, allowance: 0n, mint }).map((one) => one.step)).toEqual(["mint", "approve", "donate"]);
    expect(donationCalls({ ...at, allowance: donationOf(REWARD) }).map((one) => one.step)).toEqual(["donate"]);
    expect(donationCalls({ ...at, allowance: 0n })[0]!.call).toEqual(approveCall(usd, signals, donationOf(REWARD)));
  });

  it("records the author a Hand's list names, by its consent signed to the Hand, never the raiser", async () => {
    const author = privateKeyToAccount(ANVIL_KEYS[3]!);
    const root = newKey();
    const authored: Statement[] = [
      { name: "content", value: textValue("Asked for a friend: a ride to Nairobi on Friday.") },
      { name: "author", value: pad(author.address, { size: 32 }) },
    ];
    const dataHash = dataHashOf(authored);
    const { timestamp } = await chain.client.getBlock();
    await send(raiser, approveCall(usd, chain.core, REWARD));
    await send(raiser, { to: chain.core, data: encodeCore("raise", [usd, REWARD, Number(timestamp) + 86_400, root.address, 200, 5_000, dataHash]) });
    const id = await chain.client.readContract({ address: chain.core, abi: CORE_ABI, functionName: "handsCount" });
    const second: Hand = { handId: id, raiser: raiser.address, token: usd, rootKey: root.address, payoutGasK: 200, minClaimBps: 5_000, dataHash };
    const at = domain(foundry.id, chain.core);
    const signedGive = { give, keySig: await signGiveWithKey(root.privateKey, at, second, give), giverSig: toCoreSignature(await signGiveWithWallet(thankedGiver, at, second, give)) };
    await send(raiser, { to: chain.core, data: encodeCore("thank", [id, [], signedGive, zeroHash]) });

    const list = signalsListOf(authored);
    expect(namesAuthor(list)).toBe(true);
    const byRaiser = mintThankCall(signals, id, give, list);
    const refused = await chain.client
      .call({ account: raiser.address, to: byRaiser.to, data: byRaiser.data })
      .then(() => undefined, (error: unknown) => decodeSignalsError(error));
    expect(refused).toBe("AuthorNamed");

    // The giver's 🙌 waits for nobody: no list and no author, once, and the mint of the thank after it adds no second.
    const given = async () => (await readAccountSignals(chain.client, signals, thankedGiver.address)).give;
    const before = await given();
    const own = mintGiveCall(signals, id, give);
    await send(thankedGiver, own);
    expect(await given()).toBe(before + 1n);
    expect(await readDonation(chain.client, signals, id, "giving")).toEqual({ asker: undefined, giveMinted: true, donation: undefined });
    const again = await chain.client
      .call({ account: thankedGiver.address, to: own.to, data: own.data })
      .then(() => undefined, (error: unknown) => decodeSignalsError(error));
    expect(again).toBe("AlreadyMinted");

    // The author signs once; the giver brings the consent and pays the gas.
    const consent = await author.signTypedData(authorTypedData({ chainId: foundry.id, signals }, second));
    await send(giver, {
      to: signals,
      data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "mintThankByAuthor", args: [id, give, list.names, list.values, consent] }),
    });
    expect(await readAsker(chain.client, signals, id)).toBe(author.address);
    expect(askingSideOf(second, author.address)).toBe(author.address);
    expect(await given()).toBe(before + 1n);
  });

  it("gives the raiser one for raising the Hand, and each payee of the thanked route one for passing it on, by its own call or its consent", async () => {
    const keeper = privateKeyToAccount(ANVIL_KEYS[5]!); // keeps 10 %, and names itself twice
    const passer = privateKeyToAccount(ANVIL_KEYS[6]!); // keeps nothing and names itself
    const refusal = (account: Address, to: Call) =>
      chain.client.call({ account, to: to.to, data: to.data }).then(() => undefined, (error: unknown) => decodeSignalsError(error));
    for (const [name, id] of [["SIGNAL_RAISE", SIGNAL.raise], ["SIGNAL_SHAKE", SIGNAL.shake], ["SIGNAL_GIVE", SIGNAL.give], ["SIGNAL_THANK", SIGNAL.thank], ["SIGNAL_UP", SIGNAL.up], ["SIGNAL_DOWN", SIGNAL.down]] as const) {
      expect(await chain.client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: name })).toBe(id);
    }

    const keys = [newKey(), newKey(), newKey(), newKey(), newKey(), newKey()];
    const { timestamp } = await chain.client.getBlock();
    await send(raiser, approveCall(usd, chain.core, REWARD));
    await send(raiser, { to: chain.core, data: encodeCore("raise", [usd, REWARD, Number(timestamp) + 86_400, keys[0]!.address, 200, 5_000, zeroHash]) });
    const id = await chain.client.readContract({ address: chain.core, abi: CORE_ABI, functionName: "handsCount" });
    const passed: Hand = { handId: id, raiser: raiser.address, token: usd, rootKey: keys[0]!.address, payoutGasK: 200, minClaimBps: 5_000, dataHash: zeroHash };

    // The raiser's is minted while the Hand is open, by anyone, once.
    expect(await readRaiseMinted(chain.client, signals, id)).toBe(false);
    await send(giver, mintRaiseCall(signals, id));
    expect(await readRaiseMinted(chain.client, signals, id)).toBe(true);
    expect(await readAccountSignals(chain.client, signals, raiser.address)).toMatchObject({ raise: 1n, shake: 0n });
    expect(await refusal(giver.address, mintRaiseCall(signals, id))).toBe("AlreadyMinted");
    expect(await refusal(giver.address, mintRaiseCall(signals, 999n))).toBe("NotRaised");

    // Five Shakes: the keeper with a margin, the passer without one, nobody, the raiser, the keeper again.
    const at = domain(foundry.id, chain.core);
    const route: SignedShake[] = [];
    for (const [position, payee] of [keeper.address, passer.address, zeroAddress, raiser.address, keeper.address].entries()) {
      const shake: Shake = { nextKey: keys[position + 1]!.address, payee, claimBps: position === 0 ? 10_000 : 9_000, nextClaimBps: 9_000, dataHash: zeroHash };
      route.push({ shake, keySig: await signShake(keys[position]!.privateKey, at, passed, shake) });
    }
    // The passer consents as it passes the Hand on, before any thank.
    const consent = await passer.signTypedData(shakerTypedData({ chainId: foundry.id, signals }, passed, { account: passer.address, position: 1, nextKey: keys[2]!.address }));
    const last: Give = { ...give, claimBps: 9_000, routeHash: routeHash(passed, route.map(({ shake }) => shake)) };
    const signedGive = { give: last, keySig: await signGiveWithKey(keys[5]!.privateKey, at, passed, last), giverSig: toCoreSignature(await signGiveWithWallet(thankedGiver, at, passed, last)) };
    await send(raiser, { to: chain.core, data: encodeCore("thank", [id, route, signedGive, zeroHash]) });

    // What Signals is shown comes from Core's events alone.
    const rebuilt = routeOf(await collectRecord(chain.client, chain.core, id))!;
    expect(rebuilt).toEqual({ hand: passed, shakes: route.map(({ shake }) => shake), give: last });
    const mint = (position: number, sig?: Hex) => mintShakeCall(signals, id, rebuilt.give, rebuilt.shakes, position, sig);

    expect(await refusal(giver.address, mint(1))).toBe("NoConsent");
    expect(await refusal(giver.address, mint(0, consent))).toBe("NoConsent");
    await send(giver, mint(1, consent));
    expect(await readShakeMinted(chain.client, signals, id, passer.address)).toBe(true);
    expect(await readAccountSignals(chain.client, signals, passer.address)).toMatchObject({ raise: 0n, shake: 1n });

    expect(await readShakeMinted(chain.client, signals, id, keeper.address)).toBe(false);
    await send(keeper, mint(0));
    expect(await readShakeMinted(chain.client, signals, id, keeper.address)).toBe(true);
    expect(await refusal(keeper.address, mint(4))).toBe("AlreadyMinted");
    expect(await readAccountSignals(chain.client, signals, keeper.address)).toMatchObject({ shake: 1n });

    expect(await refusal(giver.address, mint(2))).toBe("NoShaker");
    expect(await refusal(raiser.address, mint(3))).toBe("NoShaker");
    expect(await refusal(giver.address, mint(5))).toBe("InvalidRoute");
    expect(await refusal(keeper.address, mintShakeCall(signals, id, rebuilt.give, rebuilt.shakes.slice(0, 4), 0))).toBe("InvalidRoute");
  });
});

function encodeCore(functionName: "raise" | "thank", args: readonly unknown[]): Hex {
  return encodeFunctionData({ abi: CORE_ABI as Abi, functionName, args });
}

function encodeAddDonee(account: Address): Hex {
  return encodeFunctionData({ abi: SIGNALS_ABI, functionName: "addDonee", args: [account] });
}
