import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createWalletClient,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  hashStruct,
  http,
  keccak256,
  pad,
  stringToBytes,
  toFunctionSelector,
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
  OBJECTION_WINDOW,
  SIGNALS_ABI,
  askingSideOf,
  authorTypedData,
  mintThankCall,
  namesAuthor,
  raiserObjectionTakes,
  readAsker,
  signalsListOf,
  checkReceiptOnChain,
  decodeSignalsError,
  downRaiserCall,
  downGiverCall,
  handEndOf,
  measuredPrice,
  objectionCalls,
  objectionWindowAt,
  objectionWindowEndOf,
  readAccountSignals,
  readDonees,
  readDowns,
  readObjectedBy,
  readObjectionWindow,
  readRoom,
  readSaid,
  readSignalsSetup,
  readThankedGiver,
  receiptObjectionPrice,
  roomOf,
  signalsErrorOf,
  signalsReceiptOf,
  thankedObjectionPrice,
} from "../src/objection.js";
import { replyAddressOf, signReply } from "../src/reply.js";
import { newKey, signGiveWithKey, signGiveWithWallet, toCoreSignature } from "../src/sign.js";
import { CORE_ABI, approveCall, type Call } from "../src/tx.js";
import { domain, type Give, type Hand } from "../src/types.js";
import { ANVIL_KEYS, REPO_ROOT } from "./helpers/anvil.js";
import { startChain, type Chain } from "./helpers/index.js";

const SIGNALS: Address = "0x5160000000000000000000000000000000000001";
const USD: Address = "0x5160000000000000000000000000000000000002";

describe("a Hand's end and its window", () => {
  it("is the thank when it came before the expiry, else the expiry, and lasts 30 days", () => {
    expect(handEndOf({ expiry: 1_000, closedAt: 400 })).toBe(400);
    expect(handEndOf({ expiry: 1_000, closedAt: 0 })).toBe(1_000);
    // A refund comes at or after the expiry: the end is still the expiry.
    expect(handEndOf({ expiry: 1_000, closedAt: 1_500 })).toBe(1_000);
    expect(handEndOf({ expiry: 0, closedAt: 0 })).toBeUndefined();
    expect(objectionWindowEndOf({ expiry: 1_000, closedAt: 400 })).toBe(400 + 30 * 86_400);
  });

  it("takes an objection from the end's second to the window's last, both included", () => {
    const hand = { expiry: 1_000, closedAt: 400 };
    expect(objectionWindowAt({ expiry: 0, closedAt: 0 }, 5)).toBe("missing");
    expect(objectionWindowAt(hand, 399)).toBe("before");
    expect(objectionWindowAt(hand, 400)).toBe("open");
    expect(objectionWindowAt(hand, 400 + OBJECTION_WINDOW)).toBe("open");
    expect(objectionWindowAt(hand, 401 + OBJECTION_WINDOW)).toBe("late");
  });
});

describe("the price of an objection", () => {
  it("is 1 % of what it is priced by, in whole millionths of one token", () => {
    expect(receiptObjectionPrice(25_000_000n, 6)).toEqual({ amount: 250_000n, weight: 250_000n });
    expect(thankedObjectionPrice(100_000_000n, 6)).toEqual({ amount: 1_000_000n, weight: 1_000_000n });
    // 18 decimals: the part under a millionth is neither paid nor weighed.
    expect(thankedObjectionPrice(10n ** 18n + 123n, 18)).toEqual({ amount: 10n ** 16n, weight: 10_000n });
    // Less than a millionth of a token weighs nothing: Signals refuses it.
    expect(measuredPrice(10n ** 11n, 18)).toBeUndefined();
    expect(receiptObjectionPrice(99n, 6)).toBeUndefined();
  });

  it("against a raiser is the receipt's price or the room left, whichever is less", () => {
    expect(roomOf(100_000_000n, 0n)).toBe(1_000_000n);
    expect(roomOf(100_000_000n, 1_000_000n)).toBe(0n);
    expect(raiserObjectionTakes(25_000_000n, 1_000_000n, 6)).toEqual({ amount: 250_000n, weight: 250_000n });
    expect(raiserObjectionTakes(100_000_000n, 300_000n, 6)).toEqual({ amount: 300_000n, weight: 300_000n });
    expect(raiserObjectionTakes(100_000_000n, 0n, 6)).toBeUndefined();
  });
});

describe("Signals' errors", () => {
  it("are named by their selectors, as checkReceipt answers", () => {
    for (const name of ["NotTheData", "NoReceiptKey", "NotReplied", "ImpossibleReward", "NotAHelper", "AlreadySaid"] as const) {
      expect(signalsErrorOf(toFunctionSelector(`${name}()`))).toBe(name);
    }
    expect(signalsErrorOf(toFunctionSelector("OwnableUnauthorizedAccount(address)"))).toBe("OwnableUnauthorizedAccount");
    expect(signalsErrorOf("0x00000000")).toBeUndefined();
    expect(decodeSignalsError(toFunctionSelector("NoRoom()"))).toBe("NoRoom");
  });
});

describe("the receipt and the calls", () => {
  const statements: Statement[] = [
    { name: "title", value: textValue("A quiet café") },
    { name: "reply.a1", value: pad("0x00000000000000000000000000000000000a11ce", { size: 32 }) },
    { name: "content", value: textValue("Sockets, Wi-Fi.") },
  ];

  it("carries the Hand's whole list sorted, so it hashes to the Hand's dataHash", () => {
    const receipt = signalsReceiptOf({ reward: 5n, sig: "0x01", statements });
    expect(receipt.names).toEqual([...receipt.names].sort());
    const hashed = keccak256(
      encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32[]" }, { type: "bytes32[]" }], [DATA_FORMAT, receipt.names, receipt.values]),
    );
    expect(hashed).toBe(dataHashOf(statements));
  });

  it("show Signals the list a receipt shows, and say whether it names an author", () => {
    const list = signalsListOf(statements);
    expect(list).toEqual({ names: signalsReceiptOf({ reward: 5n, sig: "0x01", statements }).names, values: signalsReceiptOf({ reward: 5n, sig: "0x01", statements }).values });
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
  });

  it("sign an author's consent to the Hand itself, by Core's Hand type, as Signals' AUTHOR_TYPEHASH has it", () => {
    const hand: Hand = { handId: 7n, raiser: getAddress("0x00000000000000000000000000000000000000a1"), token: USD, rootKey: getAddress("0x00000000000000000000000000000000000000a4"), payoutGasK: 200, minClaimBps: 5_000, dataHash: dataHashOf(statements) };
    const typehash = keccak256(stringToBytes("Author(Hand hand)Hand(uint256 handId,address raiser,address token,address rootKey,uint16 payoutGasK,uint16 minClaimBps,bytes32 dataHash)"));
    const handHash = hashStruct({ data: hand, primaryType: "Hand", types: AUTHOR_TYPES });
    expect(hashStruct({ data: { hand }, primaryType: "Author", types: AUTHOR_TYPES })).toBe(keccak256(encodeAbiParameters([{ type: "bytes32" }, { type: "bytes32" }], [typehash, handHash])));
    expect(authorTypedData({ chainId: 8453, signals: SIGNALS }, hand).domain).toEqual({ name: "aHand", version: "signals", chainId: 8453, verifyingContract: SIGNALS });
  });

  it("are Signals' downRaiser and downGiver, with the approval first only when paid in fresh units", () => {
    const receipt = signalsReceiptOf({ reward: 25_000_000n, sig: "0xabcd", statements });
    const textHash = textValue("No answer came.");
    const asker = downRaiserCall(SIGNALS, 7n, receipt, { payment: { byCounted: false, doneeId: 2n }, textHash });
    expect(asker.to).toBe(SIGNALS);
    expect(decodeFunctionData({ abi: SIGNALS_ABI, data: asker.data })).toEqual({
      functionName: "downRaiser",
      args: [7n, receipt, false, 2n, textHash],
    });

    const give: Give = { signer: getAddress("0x00000000000000000000000000000000000000a1"), payee: getAddress("0x00000000000000000000000000000000000000a2"), claimBps: 9_000, routeHash: zeroHash, dataHash: zeroHash };
    const giver = downGiverCall(SIGNALS, 7n, give, { payment: { byCounted: true }, textHash });
    expect(decodeFunctionData({ abi: SIGNALS_ABI, data: giver.data })).toEqual({ functionName: "downGiver", args: [7n, give, true, 0n, textHash] });

    expect(objectionCalls({ measure: USD, signals: SIGNALS, amount: 250_000n, payment: { byCounted: true }, objection: giver })).toEqual([giver]);
    expect(objectionCalls({ measure: USD, signals: SIGNALS, amount: 250_000n, payment: { byCounted: false, doneeId: 2n }, objection: asker })).toEqual([
      approveCall(USD, SIGNALS, 250_000n),
      asker,
    ]);
  });
});

const signalsBuilt = join(REPO_ROOT, "contracts/out/AHandSignals.sol/AHandSignals.json");

describe.skipIf(!existsSync(signalsBuilt))("objections on a running Signals beside Core", () => {
  const raiser = privateKeyToAccount(ANVIL_KEYS[1]!);
  const giver = privateKeyToAccount(ANVIL_KEYS[2]!);
  const helper = privateKeyToAccount(ANVIL_KEYS[4]!);
  const donee = privateKeyToAccount(ANVIL_KEYS[9]!).address;
  const REWARD = 100_000_000n;
  const replySecret = keccak256(stringToBytes("the Hand's reply key in the objection tests"));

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
    const receipt = await chain.client.waitForTransactionReceipt({ hash, pollingInterval: 50 });
    if (receipt.status !== "success") throw new Error(`${hash} reverted`);
    return receipt.blockNumber;
  }

  async function receiptFor(who: Address, reward: bigint) {
    const sig = await signReply(replySecret, { chainId: foundry.id, signals, handId, helper: who, reward, dataHash: hand.dataHash });
    return signalsReceiptOf({ reward, sig, statements });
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

    // A Hand whose root list names its reply key, raised and thanked to `giver`.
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
    give = { signer: giver.address, payee: giver.address, claimBps: 10_000, routeHash: zeroHash, dataHash: zeroHash };
    const at = domain(foundry.id, chain.core);
    const signedGive = {
      give,
      keySig: await signGiveWithKey(root.privateKey, at, hand, give),
      giverSig: toCoreSignature(await signGiveWithWallet(giver, at, hand, give)),
    };
    await send(raiser, { to: chain.core, data: encodeCore("thank", [handId, [], signedGive, zeroHash]) });
  }, 120_000);

  afterAll(async () => {
    await chain?.stop();
  });

  it("reads the setup, the donees, the giver Core keeps and the window", async () => {
    expect(await readSignalsSetup(chain.client, signals)).toEqual({ core: chain.core, measure: usd, decimals: 6 });
    expect(await readDonees(chain.client, signals)).toEqual([{ doneeId: 1n, account: donee }]);
    expect(await readThankedGiver(chain.client, chain.core, handId)).toMatchObject({ giver: giver.address, claimBps: 10_000, shakesCount: 0 });
    const window = await readObjectionWindow(chain.client, chain.core, handId);
    const closedAt = (await chain.client.readContract({ address: chain.core, abi: CORE_ABI, functionName: "hands", args: [handId] }))[3];
    expect(window).toEqual({ end: closedAt, windowEnd: closedAt + OBJECTION_WINDOW });
    expect(await readObjectionWindow(chain.client, chain.core, 999n)).toBeUndefined();
  });

  it("checks a receipt as downRaiser will, and names what fails", async () => {
    const good = await receiptFor(helper.address, 25_000_000n);
    const at = { signals, handId, helper: helper.address };
    expect(await checkReceiptOnChain(chain.client, at, good)).toEqual({ ok: true });
    expect(await checkReceiptOnChain(chain.client, at, { ...good, reward: 26_000_000n })).toMatchObject({ ok: false, error: "NotReplied" });
    expect(await checkReceiptOnChain(chain.client, at, { ...good, values: [...good.values].reverse() })).toMatchObject({ ok: false, error: "NotTheData" });
    expect(await checkReceiptOnChain(chain.client, at, await receiptFor(helper.address, REWARD + 1n))).toMatchObject({ ok: false, error: "ImpossibleReward" });
    const thanked = await receiptFor(giver.address, 25_000_000n);
    expect(await checkReceiptOnChain(chain.client, { ...at, helper: giver.address }, thanked)).toMatchObject({ ok: false, error: "NotAHelper" });
  });

  it("takes a helper's objection against the raiser out of the room, paid to the donee", async () => {
    const receipt = await receiptFor(helper.address, 25_000_000n);
    expect(await readRoom(chain.client, { signals, core: chain.core, handId })).toEqual({ room: 1_000_000n, taken: 0n, reward: REWARD });
    expect(await readObjectedBy(chain.client, signals, handId, helper.address)).toBe(false);

    const price = raiserObjectionTakes(receipt.reward, 1_000_000n, 6)!;
    const payment = { byCounted: false, doneeId: 1n } as const;
    const objection = downRaiserCall(signals, handId, receipt, { payment, textHash: textValue("Replied, then thanked someone else.") });
    let block = 0n;
    for (const call of objectionCalls({ measure: usd, signals, amount: price.amount, payment, objection })) block = await send(helper, call);

    expect(await readObjectedBy(chain.client, signals, handId, helper.address)).toBe(true);
    expect(await readRoom(chain.client, { signals, core: chain.core, handId })).toEqual({ room: 750_000n, taken: 250_000n, reward: REWARD });
    expect(await readAccountSignals(chain.client, signals, raiser.address)).toMatchObject({ objected: 250_000n, down: 0n });
    expect(await checkReceiptOnChain(chain.client, { signals, handId, helper: helper.address }, receipt)).toMatchObject({ ok: false, error: "AlreadySaid" });

    // Sent again, Signals refuses it, and the SDK names the refusal.
    const again = await chain.client
      .call({ account: helper.address, to: objection.to, data: objection.data })
      .then(() => undefined, (error: unknown) => decodeSignalsError(error));
    expect(again).toBe("AlreadySaid");

    const downs = await readDowns(chain.client, signals, handId, { fromBlock: block });
    expect(downs).toHaveLength(1);
    expect(downs[0]).toMatchObject({ from: helper.address, to: raiser.address, side: "raiser", amount: 250_000n, weight: 250_000n, base: 25_000_000n, byCounted: false, doneeId: 1n });
  });

  it("records nobody as having asked on a Hand with data until its list is shown, then the raiser", async () => {
    expect(await readAsker(chain.client, signals, handId)).toBeUndefined();
    expect(askingSideOf(hand, undefined)).toBeUndefined();
    const objection = downGiverCall(signals, handId, give, { payment: { byCounted: true }, textHash: zeroHash });
    const refused = await chain.client
      .call({ account: raiser.address, to: objection.to, data: objection.data })
      .then(() => undefined, (error: unknown) => decodeSignalsError(error));
    expect(refused).toBe("AskerNotRecorded");

    // Anyone shows the list; it names no author, so the raiser is recorded.
    await send(helper, mintThankCall(signals, handId, give, signalsListOf(statements)));
    expect(await readAsker(chain.client, signals, handId)).toBe(raiser.address);
    expect(await readAccountSignals(chain.client, signals, raiser.address)).toMatchObject({ thank: 1n });
  });

  it("takes the asker's objection against the giver at 1 % of the reward, once", async () => {
    const price = thankedObjectionPrice(REWARD, 6)!;
    const payment = { byCounted: false, doneeId: 1n } as const;
    expect(askingSideOf(hand, await readAsker(chain.client, signals, handId))).toBe(raiser.address);
    const objection = downGiverCall(signals, handId, give, { payment, textHash: zeroHash });
    for (const call of objectionCalls({ measure: usd, signals, amount: price.amount, payment, objection })) await send(raiser, call);

    expect(await readSaid(chain.client, signals, handId)).toEqual({ againstRaiser: 250_000n, againstGiver: true });
    // The mint before it gave the giver its 🙌.
    expect(await readAccountSignals(chain.client, signals, giver.address)).toEqual({ counted: 0n, objected: 1_000_000n, give: 1n, thank: 0n, up: 0n, down: 1n });
    const downs = await readDowns(chain.client, signals, handId, { fromBlock: 0n });
    expect(downs.map((down) => down.side)).toEqual(["raiser", "giver"]);
    expect(downs[1]).toMatchObject({ from: raiser.address, to: giver.address, amount: 1_000_000n, base: REWARD });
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
    const signedGive = { give, keySig: await signGiveWithKey(root.privateKey, at, second, give), giverSig: toCoreSignature(await signGiveWithWallet(giver, at, second, give)) };
    await send(raiser, { to: chain.core, data: encodeCore("thank", [id, [], signedGive, zeroHash]) });

    const list = signalsListOf(authored);
    expect(namesAuthor(list)).toBe(true);
    const byRaiser = mintThankCall(signals, id, give, list);
    const refused = await chain.client
      .call({ account: raiser.address, to: byRaiser.to, data: byRaiser.data })
      .then(() => undefined, (error: unknown) => decodeSignalsError(error));
    expect(refused).toBe("AuthorNamed");

    // The author signs once; the helper brings the consent and pays the gas.
    const consent = await author.signTypedData(authorTypedData({ chainId: foundry.id, signals }, second));
    await send(helper, {
      to: signals,
      data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "mintThankByAuthor", args: [id, give, list.names, list.values, consent] }),
    });
    expect(await readAsker(chain.client, signals, id)).toBe(author.address);
    expect(askingSideOf(second, author.address)).toBe(author.address);
  });
});

function encodeCore(functionName: "raise" | "thank", args: readonly unknown[]): Hex {
  return encodeFunctionData({ abi: CORE_ABI as Abi, functionName, args });
}

function encodeAddDonee(account: Address): Hex {
  return encodeFunctionData({ abi: SIGNALS_ABI, functionName: "addDonee", args: [account] });
}
