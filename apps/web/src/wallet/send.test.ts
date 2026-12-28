import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import {
  approveCall,
  chainNow,
  checkGiveOnChain,
  checkRoute,
  CORE_ABI,
  domain,
  expiryAfter,
  keyOfSeed,
  newSeed,
  readHand,
  readLimits,
  refundCall,
  raiseCall,
  setupCall,
  signGiveWithKey,
  thankCall,
  TX_GAS_LIMIT,
  type Call,
  type Eip712Domain,
  type Give,
  type Hand,
  type SignedGive,
} from "@ahand/sdk";
import {
  createWalletClient,
  custom,
  encodeFunctionData,
  http,
  keccak256,
  numberToHex,
  parseAbi,
  parseEventLogs,
  RpcRequestError,
  serializeErc6492Signature,
  stringToBytes,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount, privateKeyToAddress } from "viem/accounts";
import { foundry } from "viem/chains";

import { ANVIL_KEYS, startChain, type Chain } from "../../../../packages/sdk/tests/helpers/anvil";
import { raisedProbe } from "./effects";
import type { FreePorts, FreeRoute } from "./freeop";
import { lookAgain, resume, sendCalls, type Intent, type SendEnv, type SendProgress, type SendResult, type SignedInWallet } from "./send";
import type { Before, OpReceipt, PreparedOp, Signing, UserOpPorts, UsdcRoute } from "./userop";
const HAND_PORT_BASE = process.env.HAND_TEST_PORT_BASE ? Number(process.env.HAND_TEST_PORT_BASE) : undefined;

/**
 * The sending engine on a real anvil (automine; `--slots-in-an-epoch 1`, so `safe` and
 * `finalized` are one and two blocks behind), with a test double of a wallet: an EIP-1193 provider
 * that signs with an anvil key and, when told to, answers EIP-5792 with atomic support, landing a
 * batch's calls in one block. Each "look" at the chain (`tick`) mines one block, so the four
 * states arrive in a known order. Port 16111 is this file's; HAND_TEST_PORT_BASE=B moves it to B+1.
 */

const DAY = 86_400;
const USD = 1_000_000n;

let chain: Chain;
let client: PublicClient;
let usd: Address;
let dom: Eip712Domain;

const raiserKey = ANVIL_KEYS[1]!;
const giverOwnerKey = ANVIL_KEYS[6]!;
const raiser = privateKeyToAccount(raiserKey).address;

const rpc = (method: string, params: unknown[] = []) =>
  (client.request as (args: { method: string; params: unknown[] }) => Promise<unknown>)({ method, params });
const mine = () => rpc("evm_mine").then(() => undefined);

interface Double {
  wallet: SignedInWallet;
  /** Every method the engine asked the wallet for, in order. */
  asked: string[];
  sendTransactions: () => number;
  sendBatches: () => number;
  /** The gas each `eth_sendTransaction` named, in order; undefined where it named none. */
  gasAsked: (bigint | undefined)[];
}

/**
 * A wallet for tests: the account of `key`, signing with viem. `atomic` makes it report EIP-5792
 * atomic support and run `wallet_sendCalls` with all calls in one block; with `undone` the calls fail
 * inside a transaction that goes through, as a smart account's can. `beforeSend` runs inside
 * `eth_sendTransaction` before it is signed (to change the chain under a simulated call).
 */
function walletDouble(key: Hex, opts: { atomic?: boolean; undone?: boolean; beforeSend?: () => Promise<void>; holdMining?: boolean } = {}): Double {
  const account = privateKeyToAccount(key);
  const signer = createWalletClient({ account, chain: foundry, transport: http(chain.rpc) });
  const asked: string[] = [];
  const batches = new Map<string, Hex[]>();
  const gasAsked: (bigint | undefined)[] = [];
  const request = async ({ method, params }: { method: string; params?: unknown }): Promise<unknown> => {
    asked.push(method);
    const list = (params ?? []) as unknown[];
    switch (method) {
      case "eth_chainId":
        return numberToHex(foundry.id);
      case "eth_accounts":
      case "eth_requestAccounts":
        return [account.address];
      case "wallet_getCapabilities":
        return { [numberToHex(foundry.id)]: { atomic: { status: opts.atomic ? "supported" : "unsupported" } } };
      case "eth_sendTransaction": {
        await opts.beforeSend?.();
        const [tx] = list as [{ to: Address; data: Hex; value?: Hex; gas?: Hex }];
        gasAsked.push(tx.gas === undefined ? undefined : BigInt(tx.gas));
        if (opts.holdMining) await rpc("evm_setAutomine", [false]);
        // The gas the engine named, as a wallet takes it; else an explicit limit of the double's
        // own: what the chain does is the test's point, not a wallet's estimate.
        return signer.sendTransaction({ to: tx.to, data: tx.data, value: tx.value ? BigInt(tx.value) : 0n, gas: tx.gas === undefined ? 3_000_000n : BigInt(tx.gas) });
      }
      case "wallet_sendCalls": {
        const [{ calls, atomicRequired }] = list as [{ calls: { to: Address; data: Hex }[]; atomicRequired: boolean }];
        if (!atomicRequired) throw new Error("the engine must ask for an atomic batch");
        await rpc("evm_setAutomine", [false]);
        const hashes: Hex[] = [];
        try {
          if (opts.undone) hashes.push(await signer.sendTransaction({ to: account.address, gas: 100_000n }));
          else for (const call of calls) hashes.push(await signer.sendTransaction({ to: call.to, data: call.data, gas: 3_000_000n }));
          await mine();
        } finally {
          await rpc("evm_setAutomine", [true]);
        }
        const id = `0x${(batches.size + 1).toString(16).padStart(64, "0")}`;
        batches.set(id, hashes);
        return { id };
      }
      case "wallet_getCallsStatus": {
        const hashes = batches.get(list[0] as string) ?? [];
        const receipts = await Promise.all(hashes.map((hash) => client.getTransactionReceipt({ hash })));
        return {
          version: "2.0.0",
          id: list[0],
          chainId: numberToHex(foundry.id),
          atomic: true,
          status: !opts.undone && receipts.every((r) => r.status === "success") ? 200 : 500,
          receipts: receipts.map((r) => ({
            logs: [],
            status: r.status === "success" ? "0x1" : "0x0",
            blockHash: r.blockHash,
            blockNumber: numberToHex(r.blockNumber),
            gasUsed: numberToHex(r.gasUsed),
            transactionHash: r.transactionHash,
          })),
        };
      }
      default:
        return rpc(method, list);
    }
  };
  const wallet = createWalletClient({ account: account.address, chain: foundry, transport: custom({ request }) }) as SignedInWallet;
  return {
    wallet,
    asked,
    sendTransactions: () => asked.filter((m) => m === "eth_sendTransaction").length,
    sendBatches: () => asked.filter((m) => m === "wallet_sendCalls").length,
    gasAsked,
  };
}

const env = (signal?: AbortSignal): SendEnv => ({ client, chainId: foundry.id, tick: mine, ...(signal ? { signal } : {}) });

async function raiseTerms(opts: { reward?: bigint; seconds?: number } = {}) {
  const { timestamp } = await chainNow(client);
  const { maxExpiryPeriod } = await readLimits(client, chain.core);
  const rootSeed = newSeed();
  return {
    rootKey: keyOfSeed(rootSeed),
    terms: {
      token: usd,
      reward: opts.reward ?? 10n * USD,
      expiry: expiryAfter(timestamp, opts.seconds ?? 30 * DAY, maxExpiryPeriod),
      rootKey: privateKeyToAddress(keyOfSeed(rootSeed)),
      payoutGasK: 250,
      minClaimBps: 5_000,
      dataHash: keccak256(stringToBytes("a ride to the airport on Sunday")),
    },
  };
}

function handIdOf(result: SendResult): bigint {
  if (!result.ok) throw new Error(`not sent: ${result.reason}`);
  const [raised] = parseEventLogs({ abi: CORE_ABI, logs: result.receipt.logs, eventName: "Raised" });
  if (!raised) throw new Error("no Raised in the receipt");
  return raised.args.handId;
}

/** Raises a Hand directly (not through the engine), for the thank and refund cases. */
async function raiseHand(opts: { seconds?: number } = {}): Promise<{ handId: bigint; hand: Hand; rootKey: Hex }> {
  const { terms, rootKey } = await raiseTerms(opts);
  const raiserWallet = createWalletClient({ account: privateKeyToAccount(raiserKey), chain: foundry, transport: http(chain.rpc) });
  for (const call of [approveCall(usd, chain.core, terms.reward), raiseCall(chain.core, terms)]) {
    const hash = await raiserWallet.sendTransaction({ to: call.to, data: call.data });
    const receipt = await client.waitForTransactionReceipt({ hash, pollingInterval: 50 });
    if (call.to === chain.core) {
      const [raised] = parseEventLogs({ abi: CORE_ABI, logs: receipt.logs, eventName: "Raised" });
      const { hand } = await readHand(client, chain.core, raised!.args.handId);
      return { handId: raised!.args.handId, hand, rootKey };
    }
  }
  throw new Error("unreachable");
}

const factoryAbi = parseAbi(["function createAccount(address owner, uint256 salt) returns (address)", "function getAddress(address owner, uint256 salt) view returns (address)"]);
let nextSalt = 1000n;

/** A Give from a smart account that is not deployed yet: the giver's answer wrapped per ERC-6492. */
async function undeployedGive(raised: { hand: Hand; rootKey: Hex }) {
  const owner = privateKeyToAccount(giverOwnerKey).address;
  const salt = nextSalt++;
  const factory = chain.accountFactory!;
  const account = await client.readContract({ address: factory, abi: factoryAbi, functionName: "getAddress", args: [owner, salt] });
  const factoryData = encodeFunctionData({ abi: factoryAbi, functionName: "createAccount", args: [owner, salt] });
  const { routeHash } = await checkRoute(dom, raised.hand, []);
  const give: Give = { signer: account, payee: account, claimBps: 10_000, routeHash, dataHash: zeroHash };
  const inner = await signGiveWithKey(giverOwnerKey, dom, raised.hand, give);
  const signedGive: SignedGive = {
    give,
    keySig: await signGiveWithKey(raised.rootKey, dom, raised.hand, give),
    giverSig: serializeErc6492Signature({ address: factory, data: factoryData, signature: inner }),
  };
  const setup = { forwarder: chain.forwarder!, factory, factoryData };
  return { account, signedGive, setup, calls: [setupCall(setup), thankCall(chain.core, raised.hand.handId, [], signedGive)] as Call[] };
}

beforeAll(async () => {
  chain = await startChain({ port: HAND_PORT_BASE === undefined ? 16111 : HAND_PORT_BASE + 1, slotsInAnEpoch: 1 });
  client = chain.client;
  usd = chain.tokens.find((token) => token.kind === "usd")!.address;
  dom = domain(chain.chainId, chain.core);
}, 60_000);

afterAll(async () => {
  await chain?.stop();
});

beforeEach(async () => {
  await rpc("evm_setAutomine", [true]);
});

describe("a refusal comes from the simulation, before anything is sent", () => {
  test("one call: Core's error by name, and the wallet is never asked to send", async () => {
    const { terms } = await raiseTerms();
    const { timestamp } = await chainNow(client);
    const double = walletDouble(raiserKey);
    const result = await sendCalls(env(), double.wallet, [raiseCall(chain.core, { ...terms, reward: 0n, expiry: timestamp + 400 * DAY })]);
    expect(result).toMatchObject({ ok: false, reason: "refused", step: 0, sent: [], refusal: { name: "ExpiryTooLate" } });
    expect(double.sendTransactions() + double.sendBatches()).toBe(0);
  });

  test("a later call that would fail after the earlier one: refused at step 1, nothing sent", async () => {
    const { terms } = await raiseTerms();
    const { timestamp } = await chainNow(client);
    const double = walletDouble(raiserKey);
    const result = await sendCalls(env(), double.wallet, [approveCall(usd, chain.core, terms.reward), raiseCall(chain.core, { ...terms, expiry: timestamp - 1 })]);
    expect(result).toMatchObject({ ok: false, reason: "refused", step: 1, sent: [], refusal: { name: "ExpiryTooEarly" } });
    expect(double.sendTransactions()).toBe(0);
  });

  test("a call that depends on the one before it passes the check as a sequence", async () => {
    // raise alone would fail (no allowance yet); after the approve in the same simulation it passes.
    const { terms } = await raiseTerms({ reward: 3n * USD });
    const double = walletDouble(raiserKey);
    const progress: SendProgress[] = [];
    const result = await sendCalls(env(), double.wallet, [approveCall(usd, chain.core, terms.reward), raiseCall(chain.core, terms)], {
      onProgress: (p) => progress.push(p),
    });
    expect(result.ok).toBe(true);
    expect(handIdOf(result)).toBeGreaterThan(0n);
  });
});

describe("the step path (no atomic support)", () => {
  test("one call after another; between() before the later step; intents before waiting", async () => {
    const { terms } = await raiseTerms({ reward: 4n * USD });
    const double = walletDouble(raiserKey);
    const events: string[] = [];
    const intents: Intent[] = [];
    const result = await sendCalls(env(), double.wallet, [approveCall(usd, chain.core, terms.reward), raiseCall(chain.core, terms)], {
      onIntent: (intent) => {
        intents.push(intent);
        events.push(`intent ${intent.kind === "tx" ? intent.step : "batch"}${intent.hash ? "" : " asking"}`);
      },
      between: (step, of) => {
        events.push(`between ${step}/${of}`);
        return true;
      },
      onProgress: (p) => {
        if (p.phase === "watching" && p.reached === "in-block") events.push(`in-block ${p.step}`);
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.atomic).toBe(false);
    expect(result.hashes).toHaveLength(2);
    // Each step's intent is handed over before the wallet is asked (its nonce, no hash) and again with its hash.
    expect(events).toEqual(["intent 0 asking", "intent 0", "in-block 0", "between 1/2", "intent 1 asking", "intent 1", "in-block 1"]);
    expect(intents.filter((i) => i.hash).map((i) => i.hash)).toEqual(result.hashes);
    expect(intents.filter((i) => !i.hash).map((i) => i.nonce)).toEqual([intents[0]!.nonce, intents[0]!.nonce! + 1]);
    expect(intents.every((i) => i.from === raiser && i.fromBlock !== undefined)).toBe(true);
    expect(double.sendTransactions()).toBe(2);
    expect(double.sendBatches()).toBe(0);
    expect(handIdOf(result)).toBeGreaterThan(0n);
  });

  test("between() saying no stops before the later step: one sent, nothing more", async () => {
    const { terms } = await raiseTerms({ reward: 2n * USD });
    const double = walletDouble(raiserKey);
    const result = await sendCalls(env(), double.wallet, [approveCall(usd, chain.core, terms.reward), raiseCall(chain.core, terms)], { between: () => false });
    expect(result).toMatchObject({ ok: false, reason: "stopped", step: 1 });
    expect(result.ok ? [] : result.sent).toHaveLength(1);
    expect(double.sendTransactions()).toBe(1);
  });

  test("a later step is checked again after between(): a refusal then is data, not a send", async () => {
    const raised = await raiseHand();
    const { calls } = await undeployedGive(raised);
    const double = walletDouble(raiserKey);
    const result = await sendCalls(env(), double.wallet, calls, {
      // Someone else thanks the Hand while the setup step is in flight.
      between: async () => {
        const other = await undeployedGive(raised);
        const thief = createWalletClient({ account: privateKeyToAccount(raiserKey), chain: foundry, transport: http(chain.rpc) });
        for (const call of other.calls) await client.waitForTransactionReceipt({ hash: await thief.sendTransaction({ to: call.to, data: call.data }) });
        return true;
      },
    });
    expect(result).toMatchObject({ ok: false, reason: "refused", step: 1, refusal: { name: "NotOpen" } });
    expect(double.sendTransactions()).toBe(1);
  });
});

describe("the batch path (atomic support)", () => {
  test("[approve, raise] goes as one atomic batch: one wallet_sendCalls, no single sends", async () => {
    const { terms } = await raiseTerms({ reward: 5n * USD });
    const double = walletDouble(raiserKey, { atomic: true });
    const intents: Intent[] = [];
    let betweenCalls = 0;
    const result = await sendCalls(env(), double.wallet, [approveCall(usd, chain.core, terms.reward), raiseCall(chain.core, terms)], {
      onIntent: (intent) => void intents.push(intent),
      between: () => void betweenCalls++,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.atomic).toBe(true);
    // It landed whole, so no screen reads it as a first step that stopped there.
    expect(result.step).toBe(result.of - 1);
    expect(double.sendBatches()).toBe(1);
    expect(double.sendTransactions()).toBe(0);
    expect(betweenCalls).toBe(0);
    // Before the wallet is asked (the nonce, no id), then the batch's id (before waiting), then the same id with its hash.
    expect(intents).toHaveLength(3);
    expect(intents[0]).toMatchObject({ kind: "batch", of: 2, from: raiser });
    expect(intents[0]!.nonce).toBeGreaterThanOrEqual(0);
    expect((intents[0] as { id?: string }).id).toBeUndefined();
    expect(intents[1]).toMatchObject({ kind: "batch", of: 2 });
    expect(intents[1]!.hash).toBeUndefined();
    expect(intents[2]).toMatchObject({ kind: "batch", id: (intents[1] as { id: string }).id, hash: result.receipt.transactionHash });
    expect(handIdOf(result)).toBeGreaterThan(0n);
  });

  test("a batch the wallet reports failed did not land, though the transaction that carried it went through", async () => {
    const { terms } = await raiseTerms({ reward: 5n * USD });
    const double = walletDouble(raiserKey, { atomic: true, undone: true });
    const result = await sendCalls(env(), double.wallet, [approveCall(usd, chain.core, terms.reward), raiseCall(chain.core, terms)]);
    expect(result).toMatchObject({ ok: false, reason: "reverted", step: 0 });
    if (result.ok || result.reason !== "reverted") return;
    expect((await client.getTransactionReceipt({ hash: result.hash })).status).toBe("success");
  });
});

describe("a giver's account not deployed yet: [setupCall, thankCall]", () => {
  test("as one atomic batch where the wallet supports it", async () => {
    const raised = await raiseHand();
    const { calls, account } = await undeployedGive(raised);
    expect(await client.getCode({ address: account })).toBeUndefined();
    const double = walletDouble(raiserKey, { atomic: true });
    const result = await sendCalls(env(), double.wallet, calls);
    expect(result).toMatchObject({ ok: true, atomic: true });
    expect(double.sendBatches()).toBe(1);
    expect(double.sendTransactions()).toBe(0);
    expect((await client.getCode({ address: account }))?.length).toBeGreaterThan(2);
    const { stateAt } = await readHand(client, chain.core, raised.handId);
    expect(stateAt((await chainNow(client)).timestamp)).toBe("thanked");
  });

  test("as two steps otherwise, with Core asked again between them", async () => {
    const raised = await raiseHand();
    const { calls, account, signedGive } = await undeployedGive(raised);
    const double = walletDouble(raiserKey);
    const checks: string[] = [];
    const result = await sendCalls(env(), double.wallet, calls, {
      between: async () => {
        // The account exists now: Core's checkGive accepts the inner signature.
        await checkGiveOnChain(client, chain.core, raised.handId, [], { ...signedGive, giverSig: (await import("@ahand/sdk")).unwrapErc6492(signedGive.giverSig)?.signature ?? signedGive.giverSig });
        checks.push("checkGive ok");
        return true;
      },
    });
    expect(result).toMatchObject({ ok: true, atomic: false, of: 2 });
    expect(checks).toEqual(["checkGive ok"]);
    expect(double.sendTransactions()).toBe(2);
    expect(double.sendBatches()).toBe(0);
    expect((await client.getCode({ address: account }))?.length).toBeGreaterThan(2);
    const { stateAt } = await readHand(client, chain.core, raised.handId);
    expect(stateAt((await chainNow(client)).timestamp)).toBe("thanked");
  });
});

describe("a call that carries its own gas (a thank at its worst)", () => {
  test("is sent with exactly that gas: the wallet is asked for it, and the transaction carries it", async () => {
    const raised = await raiseHand();
    const { calls } = await undeployedGive(raised);
    const gas = 700_000n;
    const withGas: Call[] = [calls[0]!, { ...calls[1]!, gas }];
    const double = walletDouble(raiserKey);
    const result = await sendCalls(env(), double.wallet, withGas);
    expect(result).toMatchObject({ ok: true, atomic: false, of: 2 });
    // The setup names none and is left to the wallet; the thank names its own.
    expect(double.gasAsked).toEqual([undefined, gas]);
    if (!result.ok) return;
    expect((await client.getTransaction({ hash: result.hashes[1]! })).gas).toBe(gas);
  });

  test("goes as a step of its own even where the wallet takes batches: a batch cannot name a call's gas", async () => {
    const raised = await raiseHand();
    const { calls } = await undeployedGive(raised);
    const double = walletDouble(raiserKey, { atomic: true });
    const result = await sendCalls(env(), double.wallet, [calls[0]!, { ...calls[1]!, gas: 700_000n }]);
    expect(result).toMatchObject({ ok: true, atomic: false, of: 2 });
    expect(double.sendBatches()).toBe(0);
    expect(double.sendTransactions()).toBe(2);
  });

  test("past the gas one transaction may use (EIP-7825): refused before the wallet is asked", async () => {
    const raised = await raiseHand();
    const { calls } = await undeployedGive(raised);
    const double = walletDouble(raiserKey);
    const result = await sendCalls(env(), double.wallet, [calls[0]!, { ...calls[1]!, gas: BigInt(TX_GAS_LIMIT) + 1n }]);
    expect(result).toMatchObject({ ok: false, reason: "failed-check", step: 1 });
    expect(double.sendTransactions()).toBe(0);
  });
});

describe("after sending", () => {
  test("a call that passed its check and reverted on chain: reverted, with Core's reason", async () => {
    const raised = await raiseHand({ seconds: 3600 });
    await rpc("evm_increaseTime", [7200]);
    await mine();
    const call = refundCall(chain.core, raised.handId);
    const other = createWalletClient({ account: privateKeyToAccount(ANVIL_KEYS[2]!), chain: foundry, transport: http(chain.rpc) });
    const double = walletDouble(raiserKey, {
      // Someone else refunds first, after our check and before our send.
      beforeSend: async () => {
        await client.waitForTransactionReceipt({ hash: await other.sendTransaction({ to: call.to, data: call.data }) });
      },
    });
    const result = await sendCalls(env(), double.wallet, [call]);
    expect(result).toMatchObject({ ok: false, reason: "reverted", step: 0, refusal: { name: "NotOpen" } });
    expect(double.sendTransactions()).toBe(1);
  });

  test("the four states in order: sent, in a block, safe, final", async () => {
    const double = walletDouble(raiserKey);
    const reached: string[] = [];
    const result = await sendCalls(env(), double.wallet, [approveCall(usd, chain.core, 1n)], {
      onProgress: (p) => {
        if (p.reached && reached.at(-1) !== p.reached) reached.push(p.reached);
      },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await result.settled).toBe("final");
    expect(reached).toEqual(["sent", "in-block", "safe", "final"]);
  });

  test("resumes from a stored hash after a reload, and sends nothing", async () => {
    await rpc("evm_setAutomine", [false]);
    const raiserWallet = createWalletClient({ account: privateKeyToAccount(raiserKey), chain: foundry, transport: http(chain.rpc) });
    const call = approveCall(usd, chain.core, 2n);
    const hash = await raiserWallet.sendTransaction({ to: call.to, data: call.data, gas: 100_000n });
    // The stored intent is all a fresh tab has: no wallet is passed to resume.
    const intent: Intent = { kind: "tx", chainId: foundry.id, hash, step: 0, of: 1 };
    const reached: string[] = [];
    const result = await resume(env(), intent, {
      onProgress: (p) => {
        if (p.reached && reached.at(-1) !== p.reached) reached.push(p.reached);
      },
    });
    expect(result).toMatchObject({ ok: true, hashes: [hash] });
    if (!result.ok) return;
    expect(result.receipt.transactionHash).toBe(hash);
    expect(await result.settled).toBe("final");
    expect(reached).toEqual(["sent", "in-block", "safe", "final"]);
  });

  test("a batch stored before its hash was known needs its wallet; with the hash it does not", async () => {
    const without = await resume(env(), { kind: "batch", chainId: foundry.id, id: "0x01", of: 2 });
    expect(without).toMatchObject({ ok: false, reason: "needs-wallet" });
  });

  test("never resends: a dropped send keeps waiting, and so does one whose block was replaced", async () => {
    // Dropped: the transaction leaves the pool before any block; the engine waits and sends nothing more.
    const double = walletDouble(raiserKey, { holdMining: true });
    const stop = new AbortController();
    let ticks = 0;
    const seen: SendProgress[] = [];
    const pending = sendCalls({ ...env(stop.signal), tick: async () => {
      ticks++;
      if (ticks === 1) {
        const hash = seen.find((p) => p.hash)?.hash;
        if (hash) await rpc("anvil_dropTransaction", [hash]);
      }
      await mine();
      if (ticks === 6) stop.abort(new Error("enough"));
    } }, double.wallet, [approveCall(usd, chain.core, 3n)], { onProgress: (p) => void seen.push(p) });
    const result = await pending;
    await rpc("evm_setAutomine", [true]);
    expect(result.ok).toBe(false);
    expect(double.sendTransactions()).toBe(1);
    expect(seen.filter((p) => p.reached === "in-block")).toHaveLength(0);

    // Replaced: the block is reorganised away before it is safe; the state goes back to sent.
    const second = walletDouble(raiserKey);
    const progress: SendProgress[] = [];
    let reorgDone = false;
    const stop2 = new AbortController();
    let ticks2 = 0;
    const sent = await sendCalls({ ...env(stop2.signal), tick: async () => {
      ticks2++;
      const landed = progress.find((p) => p.reached === "in-block");
      if (!reorgDone && landed) {
        reorgDone = true;
        // Every block from the one that holds the transaction is replaced. Not only the latest:
        // when the receipt came a moment after the automined block (a busy machine), a tick has
        // mined an empty block on top of it before the engine saw it in a block.
        const { blockNumber } = await client.getTransactionReceipt({ hash: landed.hash! });
        const latest = await client.getBlockNumber({ cacheTime: 0 });
        await rpc("anvil_reorg", [Number(latest - blockNumber) + 1, []]);
        return;
      }
      await mine();
      if (ticks2 > 8) stop2.abort(new Error("enough"));
    } }, second.wallet, [approveCall(usd, chain.core, 4n)], { onProgress: (p) => void progress.push(p) });
    expect(sent.ok).toBe(true);
    if (sent.ok) await sent.settled.catch(() => undefined);
    expect(progress.some((p) => p.reorged)).toBe(true);
    const afterReorg = progress.slice(progress.findIndex((p) => p.reorged));
    expect(afterReorg[0]!.reached).toBe("sent");
    expect(second.sendTransactions()).toBe(1);
  }, 30_000);
});

/**
 * Gas in USDC, with the engine's own code and the chain's real Core, and test doubles of what is
 * not on anvil: the bundler and Circle's paymaster (ports that run the operation's calls as the
 * raiser, in one block, as a bundle would) and a fake bundler's JSON-RPC (Bun.serve) for a reload.
 */
describe("gas in USDC: the action as one user operation", () => {
  const PRICE = { perEther: 3_000_000_000n, spreadBps: 0, extraGas: 35_000n };
  /** What the fake bundler has: receipts by operation hash, and the operations it holds. */
  const bundler = { receipts: new Map<Hex, { success: boolean; txHash: Hex }>(), held: new Set<Hex>() };
  let server: ReturnType<typeof Bun.serve>;
  let route: UsdcRoute;

  beforeAll(() => {
    server = Bun.serve({
      port: 0,
      async fetch(request) {
        const { id, method, params } = (await request.json()) as { id: number; method: string; params: [Hex] };
        const answer = (result: unknown) => Response.json({ jsonrpc: "2.0", id, result });
        if (method === "eth_getUserOperationReceipt") {
          const found = bundler.receipts.get(params[0]);
          return answer(found ? { success: found.success, receipt: { transactionHash: found.txHash } } : null);
        }
        if (method === "eth_getUserOperationByHash") return answer(bundler.held.has(params[0]) ? { userOperation: {} } : null);
        return Response.json({ jsonrpc: "2.0", id, error: { code: -32601, message: "no such method" } });
      },
    });
    route = {
      chainId: foundry.id,
      bundler: `http://127.0.0.1:${server.port}/rpc`,
      usdc: { address: usd, symbol: "USD", name: "Test dollars", version: "1", decimals: 6 },
      gas: { entryPoint: "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108", account: "0xe6Cae83BdE06E4c305530e199D7217f42808555B", paymaster: "0x00000000000000000000000000000000000000Fe" },
    };
  });
  afterAll(() => server?.stop(true));

  /** Ports whose `send` runs the operation's calls from the raiser in one block; `opts` bend one step. */
  function fakePorts(opts: { opNonce?: bigint; usdc?: bigint; allowance?: bigint; delegated?: boolean; refuse?: Signing; prepare?: () => never; send?: () => never } = {}) {
    const signed: Signing[] = [];
    const handed: Hex[] = [];
    const raiserWallet = createWalletClient({ account: privateKeyToAccount(raiserKey), chain: foundry, transport: http(chain.rpc) });
    let calls: readonly Call[] = [];
    let opNonce = opts.opNonce ?? 0n;
    const salt = Math.random();
    const sign = (what: Signing) => {
      signed.push(what);
      if (opts.refuse === what) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
      return ("0x" + "ab".repeat(65)) as Hex;
    };
    const ports: UserOpPorts = {
      async read(): Promise<Before> {
        return {
          code: opts.delegated ? (`0xef0100${route.gas.account.slice(2)}` as Hex) : undefined,
          usdc: opts.usdc ?? 1_000n * USD,
          allowance: opts.allowance ?? 0n,
          permitNonce: 0n,
          txNonce: await client.getTransactionCount({ address: raiser }),
          opNonce,
          eth: 0n,
          price: PRICE,
          paused: false,
          gasPrice: 1_000_000n,
          block: Number(await client.getBlockNumber({ cacheTime: 0 })),
        };
      },
      async signAuthorization(nonce) {
        sign("delegation");
        return { address: route.gas.account, chainId: foundry.id, nonce, r: zeroHash, s: zeroHash, yParity: 0 };
      },
      async signPermit() {
        return sign("permit");
      },
      async prepare(list, nonce) {
        opts.prepare?.();
        calls = list;
        return { sender: raiser, nonce, callData: "0x", callGasLimit: 300_000n, verificationGasLimit: 60_000n, preVerificationGas: 90_000n, maxFeePerGas: 1_000_000n, maxPriorityFeePerGas: 1_000n, paymaster: route.gas.paymaster, paymasterVerificationGasLimit: 200_000n, paymasterPostOpGasLimit: 35_000n, paymasterData: "0x00" } as PreparedOp;
      },
      async signOp() {
        return sign("operation");
      },
      hashOf(op) {
        // The same operation has the same hash, as on a real EntryPoint; each double has its own.
        return keccak256(stringToBytes(`op ${salt} ${op.sender} ${op.nonce}`));
      },
      async send(op) {
        opts.send?.();
        const opHash = ports.hashOf(op);
        handed.push(opHash);
        await rpc("evm_setAutomine", [false]);
        const hashes: Hex[] = [];
        try {
          for (const call of calls) hashes.push(await raiserWallet.sendTransaction({ to: call.to, data: call.data, gas: 3_000_000n }));
          await mine();
        } finally {
          await rpc("evm_setAutomine", [true]);
        }
        opNonce += 1n;
        bundler.receipts.set(opHash, { success: true, txHash: hashes.at(-1)! });
        return opHash;
      },
      async receipt(opHash): Promise<OpReceipt | undefined> {
        return bundler.receipts.get(opHash);
      },
      async known(opHash) {
        return bundler.held.has(opHash);
      },
      async opNonce() {
        return opNonce;
      },
    };
    return { ports, signed, handed };
  }

  test("[approve, raise] goes as one operation: the delegation, the permit and the operation signed in that order, its hash kept before it is handed over", async () => {
    const double = walletDouble(raiserKey);
    const fake = fakePorts();
    const { terms } = await raiseTerms();
    const intents: Intent[] = [];
    const progress: SendProgress[] = [];
    const result = await sendCalls(env(), double.wallet, [approveCall(usd, chain.core, terms.reward), raiseCall(chain.core, terms)], {
      usdc: { route, ports: async () => fake.ports },
      steps: [{ action: "approve" }, { action: "raise" }],
      onIntent: (intent) => {
        intents.push(intent);
      },
      onProgress: (p) => progress.push(p),
    });
    expect(result).toMatchObject({ ok: true, atomic: true, step: 0, of: 1 });
    expect(handIdOf(result)).toBeGreaterThan(0n);
    expect(fake.signed).toEqual(["delegation", "permit", "operation"]);
    expect(double.sendTransactions()).toBe(0);
    // Kept before the bundler was asked: the hash it would answer with, the account and the block.
    expect(intents[0]).toMatchObject({ kind: "userop", of: 1, action: "raise", from: raiser, opHash: fake.handed[0], opNonce: 0, bundler: route.bundler });
    expect(intents[0]!.hash).toBeUndefined();
    expect(intents.at(-1)).toMatchObject({ kind: "userop", hash: result.ok ? result.receipt.transactionHash : undefined });
    expect(progress.filter((p) => p.phase !== "checking").every((p) => p.usdc === true && p.of === 1)).toBe(true);
    expect(progress.filter((p) => p.signing).map((p) => p.signing)).toEqual(["delegation", "permit", "operation"]);
    if (result.ok) expect(await result.settled).toBe("final");
  });

  test("a delegated address with room left in the permit signs the operation alone", async () => {
    const fake = fakePorts({ delegated: true, allowance: 40_000n });
    const result = await sendCalls(env(), walletDouble(raiserKey).wallet, [approveCall(usd, chain.core, 1n)], { usdc: { route, ports: async () => fake.ports } });
    expect(result.ok).toBe(true);
    expect(fake.signed).toEqual(["operation"]);
  });

  test("too little USDC for the reward: short, said before any window opens, whatever ETH there is", async () => {
    const double = walletDouble(raiserKey);
    const { terms } = await raiseTerms();
    const fake = fakePorts({ usdc: terms.reward - 1n });
    const result = await sendCalls(env(), double.wallet, [approveCall(usd, chain.core, terms.reward), raiseCall(chain.core, terms)], { usdc: { route, ports: async () => fake.ports } });
    expect(result).toMatchObject({ ok: false, reason: "short-gas", step: 0, sent: [] });
    if (!result.ok && result.reason === "short-gas") expect(result.gas).toBeGreaterThan(0n);
    expect(fake.signed).toEqual([]);
    expect(double.asked.filter((m) => m.startsWith("eth_send") || m.startsWith("wallet_send"))).toEqual([]);
  });

  test("the USDC covers the action and not its gas: the ETH way when the account's ETH covers the cost; with too little ETH the USDC is asked for", async () => {
    const { terms } = await raiseTerms();
    const calls = [approveCall(usd, chain.core, terms.reward), raiseCall(chain.core, terms)];
    // Just the reward, so not even the usual gas fits; and the usual gas fits, but not the prefund the bundler's answer asks for.
    for (const usdc of [terms.reward, terms.reward + 2_000n]) {
      const fake = fakePorts({ usdc, delegated: true, allowance: 40_000n });
      const balance = await client.getBalance({ address: raiser });
      await rpc("anvil_setBalance", [raiser, "0x1"]);
      try {
        const poor = walletDouble(raiserKey);
        expect(await sendCalls(env(), poor.wallet, calls, { usdc: { route, ports: async () => fake.ports } })).toMatchObject({ ok: false, reason: "short-gas", sent: [] });
        expect(poor.sendTransactions()).toBe(0);
      } finally {
        await rpc("anvil_setBalance", [raiser, numberToHex(balance)]);
      }
    }
    const fake = fakePorts({ usdc: terms.reward + 2_000n, delegated: true, allowance: 40_000n });
    const double = walletDouble(raiserKey);
    const result = await sendCalls(env(), double.wallet, calls, { usdc: { route, ports: async () => fake.ports }, noBatches: true });
    expect(result).toMatchObject({ ok: true });
    expect(handIdOf(result)).toBeGreaterThan(0n);
    expect(double.sendTransactions()).toBe(2);
    expect(fake.handed).toEqual([]);
  });

  test("the person says no to the permit: rejected, and nothing is handed over", async () => {
    const fake = fakePorts({ refuse: "permit" });
    const result = await sendCalls(env(), walletDouble(raiserKey).wallet, [approveCall(usd, chain.core, 1n)], { usdc: { route, ports: async () => fake.ports } });
    expect(result).toMatchObject({ ok: false, reason: "rejected" });
    expect(fake.handed).toEqual([]);
  });

  test("a send let go of that may still come: the new one goes only at a nonce of the same kind, so the two never both run", async () => {
    const calls = [approveCall(usd, chain.core, 6n)];
    const from = raiser;
    const op: Intent = { kind: "userop", chainId: foundry.id, of: 1, from, fromBlock: 0, opHash: `0x${"0b".repeat(32)}`, opNonce: 0, bundler: route.bundler, entryPoint: route.gas.entryPoint };
    // After an operation, a bundler that does not answer opens no way in ETH beside it.
    const silent = fakePorts({ prepare: () => { throw Object.assign(new Error("fetch failed"), { name: "HttpRequestError" }); } });
    const first = walletDouble(raiserKey);
    expect(await sendCalls(env(), first.wallet, calls, { usdc: { route, ports: async () => silent.ports }, after: op })).toMatchObject({ ok: false, sent: [] });
    expect(first.sendTransactions()).toBe(0);
    // Another account's has nothing to do with this one's nonces.
    expect(await sendCalls(env(), first.wallet, calls, { usdc: { route, ports: async () => silent.ports }, after: { ...op, from: chain.core } })).toMatchObject({ ok: true });
    // After a transaction, no operation beside it.
    const fake = fakePorts({ delegated: true, allowance: 40_000n });
    const second = walletDouble(raiserKey);
    expect(await sendCalls(env(), second.wallet, calls, { usdc: { route, ports: async () => fake.ports }, after: { kind: "tx", chainId: foundry.id, step: 0, of: 1, from, nonce: await client.getTransactionCount({ address: from }), fromBlock: 0 } })).toMatchObject({ ok: true });
    expect(second.sendTransactions()).toBe(1);
    expect(fake.handed).toEqual([]);
  });

  test("a send let go of whose nonce is used by the time the new one is made ready: nothing goes at the next nonce, where both would have run", async () => {
    const calls = [approveCall(usd, chain.core, 9n)];
    const from = raiser;
    const op: Intent = { kind: "userop", chainId: foundry.id, of: 1, from, fromBlock: 0, opHash: `0x${"0c".repeat(32)}`, opNonce: 0, bundler: route.bundler, entryPoint: route.gas.entryPoint };
    // The operation let go of ran after the look: the account's next nonce is 1.
    const fake = fakePorts({ delegated: true, allowance: 40_000n, opNonce: 1n });
    const double = walletDouble(raiserKey);
    expect(await sendCalls(env(), double.wallet, calls, { usdc: { route, ports: async () => fake.ports }, after: op })).toMatchObject({ ok: false, reason: "stopped", sent: [], intent: op });
    expect({ signed: fake.signed, handed: fake.handed, sends: double.sendTransactions() }).toEqual({ signed: [], handed: [], sends: 0 });
    // And a transaction, of a wallet that takes batches too.
    const nonce = (await client.getTransactionCount({ address: raiser })) - 1;
    const tx: Intent = { kind: "tx", chainId: foundry.id, step: 0, of: 1, from, nonce, fromBlock: 0 };
    expect(await sendCalls(env(), double.wallet, calls, { after: tx })).toMatchObject({ ok: false, reason: "stopped", sent: [], intent: tx });
    const batching = walletDouble(raiserKey, { atomic: true });
    expect(await sendCalls(env(), batching.wallet, [...calls, ...calls], { after: tx })).toMatchObject({ ok: false, reason: "stopped", sent: [], intent: tx });
    expect({ sends: double.sendTransactions(), batches: batching.sendBatches() }).toEqual({ sends: 0, batches: 0 });
  });

  test("a bundler that does not answer: the ETH way, as steps, when the account has ETH; without ETH it fails and says why", async () => {
    const fake = fakePorts({ prepare: () => { throw Object.assign(new Error("fetch failed"), { name: "HttpRequestError" }); } });
    const double = walletDouble(raiserKey);
    const result = await sendCalls(env(), double.wallet, [approveCall(usd, chain.core, 3n)], { usdc: { route, ports: async () => fake.ports } });
    expect(result.ok).toBe(true);
    expect(double.sendTransactions()).toBe(1);

    const balance = await client.getBalance({ address: raiser });
    await rpc("anvil_setBalance", [raiser, "0x0"]);
    try {
      const poor = walletDouble(raiserKey);
      const without = await sendCalls(env(), poor.wallet, [approveCall(usd, chain.core, 4n)], { usdc: { route, ports: async () => fake.ports } });
      // How much ETH it lacks, and why the USDC way did not go.
      expect(without).toMatchObject({ ok: false, reason: "short-eth", sent: [], have: 0n, message: expect.stringContaining("fetch failed") });
      if (!without.ok && without.reason === "short-eth") expect(without.need).toBeGreaterThan(0n);
      expect(poor.sendTransactions()).toBe(0);
    } finally {
      await rpc("anvil_setBalance", [raiser, numberToHex(balance)]);
    }
  });

  test("a reload follows a kept operation by its hash through the bundler, and sends nothing", async () => {
    const fake = fakePorts();
    const { terms } = await raiseTerms();
    const kept: Intent[] = [];
    // The operation went out; the tab was closed before its receipt.
    const first = await sendCalls(env(), walletDouble(raiserKey).wallet, [approveCall(usd, chain.core, terms.reward), raiseCall(chain.core, terms)], {
      usdc: { route, ports: async () => fake.ports },
      onIntent: (intent) => {
        if (kept.length === 0) kept.push(intent);
      },
    });
    expect(first.ok).toBe(true);
    const result = await resume(env(), kept[0]!);
    expect(result).toMatchObject({ ok: true, hashes: [first.ok ? first.receipt.transactionHash : "0x"] });
    expect(fake.handed).toHaveLength(1);
  });

  test("with the bundler gone, the raise's own Raised finds it", async () => {
    const fake = fakePorts();
    const { terms } = await raiseTerms();
    const kept: Intent[] = [];
    const first = await sendCalls(env(), walletDouble(raiserKey).wallet, [approveCall(usd, chain.core, terms.reward), raiseCall(chain.core, terms)], {
      usdc: { route, ports: async () => fake.ports },
      onIntent: (intent) => {
        if (kept.length === 0) kept.push(intent);
      },
    });
    expect(first.ok).toBe(true);
    bundler.receipts.clear();
    const probe = raisedProbe(chain.core, { rootKey: terms.rootKey, dataHash: terms.dataHash });
    expect(await resume(env(), kept[0]!, { probe })).toMatchObject({ ok: true, hashes: [first.ok ? first.receipt.transactionHash : "0x"] });

  });

  /**
   * aHand pays the gas (wallet/freeop.ts): its server stands where the bundler does, and the gas in
   * USDC and in ETH are both at hand, as they are for a wallet Privy keeps. A person told that it is
   * free is never charged by that press: whatever keeps it from going aHand's way ends it, with nothing sent.
   */
  describe("aHand pays the gas", () => {
    /** The server's ports over a double of the bundler's: `opts` bend one step. */
    function freePortsOf(opts: { read?: () => never; send?: () => never } = {}) {
      const fake = fakePorts(opts.send ? { send: opts.send } : {});
      const ports: FreePorts = {
        ...fake.ports,
        async read() {
          opts.read?.();
          const before = await fake.ports.read();
          return { code: undefined, txNonce: before.txNonce, opNonce: await fake.ports.opNonce(), block: before.block };
        },
        async callData(call) {
          // The bundler's double runs what it was last given to prepare.
          await fake.ports.prepare([call], await fake.ports.opNonce(), undefined as never, undefined as never);
          return "0x";
        },
      };
      return { ...fake, ports };
    }
    const freeRoute = (): FreeRoute => ({ chainId: foundry.id, server: route.bundler, gas: route.gas });

    test("it goes as one operation to aHand's server: the person signs, and neither their USDC nor their ETH pays", async () => {
      const double = walletDouble(raiserKey);
      const free = freePortsOf();
      const usdc = fakePorts();
      const intents: Intent[] = [];
      const result = await sendCalls(env(), double.wallet, [approveCall(usd, chain.core, 5n)], {
        free: { route: freeRoute(), ports: async () => free.ports },
        usdc: { route, ports: async () => usdc.ports },
        onIntent: (intent) => {
          intents.push(intent);
        },
      });
      expect(result).toMatchObject({ ok: true, atomic: true });
      expect(free.signed).toEqual(["delegation", "operation"]);
      expect(free.handed).toHaveLength(1);
      expect(intents[0]).toMatchObject({ kind: "userop", bundler: route.bundler, opHash: free.handed[0] });
      expect(usdc.signed).toEqual([]);
      expect(double.sendTransactions()).toBe(0);
      if (result.ok) expect(await result.settled).toBe("final");
    });

    test("its server turns it down, its ports do not come, or the network does not answer: not free, and nothing goes the person's own way", async () => {
      const refusal = () => {
        throw new RpcRequestError({ body: {}, url: route.bundler, error: { code: -32500, message: "the day is full" } });
      };
      const silent = () => {
        throw Object.assign(new Error("fetch failed"), { name: "HttpRequestError" });
      };
      const ways: [string, () => Promise<FreePorts>, ReturnType<typeof freePortsOf>][] = [];
      for (const opts of [{ send: refusal }, { read: silent }]) {
        const free = freePortsOf(opts);
        ways.push([opts.send ? "the day is full" : "did not answer", async () => free.ports, free]);
      }
      const none = freePortsOf();
      ways.push(["no token", () => Promise.reject(new Error("no token")), none]);
      expect(await client.getBalance({ address: raiser })).toBeGreaterThan(10n ** 18n);
      for (const [said, ports, free] of ways) {
        const double = walletDouble(raiserKey);
        const usdc = fakePorts();
        const result = await sendCalls(env(), double.wallet, [approveCall(usd, chain.core, 6n)], { free: { route: freeRoute(), ports }, usdc: { route, ports: async () => usdc.ports } });
        expect(result).toMatchObject({ ok: false, reason: "not-free", step: 0, sent: [], message: expect.stringContaining(said) });
        expect({ said, usdc: usdc.signed, handed: usdc.handed, sends: double.sendTransactions(), batches: double.sendBatches() }).toEqual({ said, usdc: [], handed: [], sends: 0, batches: 0 });
        // Signed only where the server was asked; it took nothing.
        expect(free.signed).toEqual(said === "the day is full" ? ["delegation", "operation"] : []);
      }
    });

    test("a free operation let go of that may still run: nothing goes in ETH after it, and one paid in USDC takes its nonce", async () => {
      const calls = [approveCall(usd, chain.core, 7n)];
      // A gateway's error may come after the server passed it on: not known, never "not sent".
      const lost = freePortsOf({
        send: () => {
          throw Object.assign(new Error("502"), { name: "HttpRequestError", status: 502 });
        },
      });
      const double = walletDouble(raiserKey);
      const first = await sendCalls(env(), double.wallet, calls, { free: { route: freeRoute(), ports: async () => lost.ports } });
      if (first.ok || first.reason !== "unknown") throw new Error(`not lost: ${JSON.stringify(first)}`);
      const after = first.intent;
      expect(after).toMatchObject({ kind: "userop", from: raiser, bundler: route.bundler, opNonce: 0 });
      // The server knows no operation by its hash, as `null` says: it is nowhere, and may still run.
      expect(await lookAgain(client, after)).toBe("open");
      // The person's own way next, with ETH at hand: with no bundler that answers nothing goes, nor with USDC too little for the gas.
      const silent = fakePorts({ prepare: () => { throw Object.assign(new Error("fetch failed"), { name: "HttpRequestError" }); } });
      expect(await sendCalls(env(), double.wallet, calls, { usdc: { route, ports: async () => silent.ports }, after })).toMatchObject({ ok: false, reason: "offline", sent: [] });
      expect(await sendCalls(env(), double.wallet, calls, { usdc: { route, ports: async () => fakePorts({ usdc: 1n }).ports }, after })).toMatchObject({ ok: false, reason: "short-gas", sent: [] });
      expect(await sendCalls(env(), double.wallet, calls, { after })).toMatchObject({ ok: false, reason: "offline", sent: [] });
      // Told free again and turned down: not free, and nothing beside it either.
      const closed = freePortsOf({ read: () => { throw new Error("the network did not answer"); } });
      expect(await sendCalls(env(), double.wallet, calls, { free: { route: freeRoute(), ports: async () => closed.ports }, after })).toMatchObject({ ok: false, reason: "not-free", sent: [] });
      expect(double.sendTransactions()).toBe(0);
      const kept: Intent[] = [];
      const paid = fakePorts();
      expect(await sendCalls(env(), double.wallet, calls, { usdc: { route, ports: async () => paid.ports }, after, onIntent: (intent) => void kept.push(intent) })).toMatchObject({ ok: true });
      expect(kept[0]).toMatchObject({ kind: "userop", opNonce: after.kind === "userop" ? after.opNonce : undefined });
      expect(double.sendTransactions()).toBe(0);
    });

    test("a transaction let go of that may still come: no free operation goes beside it, the press ends not free with nothing sent, and the person's own next one is a transaction", async () => {
      const calls = [approveCall(usd, chain.core, 8n)];
      const after: Intent = { kind: "tx", chainId: foundry.id, step: 0, of: 1, from: raiser, nonce: await client.getTransactionCount({ address: raiser }), fromBlock: 0 };
      const double = walletDouble(raiserKey);
      const free = freePortsOf();
      const usdc = fakePorts();
      const ways = { usdc: { route, ports: async () => usdc.ports }, after };
      expect(await sendCalls(env(), double.wallet, calls, { ...ways, free: { route: freeRoute(), ports: async () => free.ports } })).toMatchObject({ ok: false, reason: "not-free", step: 0, sent: [] });
      expect({ free: free.signed, usdc: usdc.signed, sends: double.sendTransactions() }).toEqual({ free: [], usdc: [], sends: 0 });
      expect(await sendCalls(env(), double.wallet, calls, ways)).toMatchObject({ ok: true });
      expect({ free: free.handed, usdc: usdc.handed, sends: double.sendTransactions() }).toEqual({ free: [], usdc: [], sends: 1 });
    });
  });
});

test("the raiser of these tests is anvil's account 1", () => {
  expect(raiser).toBe("0x70997970C51812dc3A010C7d01b50e0d17dc79C8");
});
