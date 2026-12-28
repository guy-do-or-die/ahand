import { describe, expect, test } from "bun:test";
import { approveCall, CORE_ABI, withdrawCall } from "@ahand/sdk";
import { createPublicClient, custom, decodeFunctionData, encodeAbiParameters, encodeEventTopics, erc20Abi, numberToHex, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { entryPoint08Abi } from "viem/account-abstraction";
import { foundry } from "viem/chains";

import { approvalProbe, withdrawnEffect, withdrawnProbe, withdrawnProbeOfIntent } from "./effects";
import type { FreePorts } from "./freeop";
import { lookAgain, resume, sendCalls, walletOver, type Intent, type Probe, type SendEnv } from "./send";
import { testChain, testWallet, type TestChain, type TxIn } from "./testchain";

/**
 * Ported from an early review's scratch test, which
 * ran the same sends on a bare anvil): a wallet that broadcasts the transaction and then answers
 * with an error that is not a refusal (-32603, or viem's "HTTP request failed" when the page's
 * own RPC drops the answer). At 74b7af7 and de1d968 `sendCalls` called that `reason: "error"`
 * with `sent: []`, so the screens said "Nothing was sent" after the money had moved, and a second
 * press sent it again. Now the answer is "unknown" and carries the intent (account, nonce, block),
 * and `resume` finds what happened without sending anything.
 *
 * The chain is in memory (testchain.ts); each `tick` mines one block.
 */

const ACCOUNT: Address = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const TOKEN: Address = "0x00000000000000000000000000000000000000aa";
const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
const PAYEE: Address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
const ELSEWHERE: Address = "0x90F79bf6EB2c4f870365E785982E1f101E93b906";

/**
 * What the test chain's token and Core do: an approve logs `Approval`; a withdraw logs `Withdrawn`
 * to its address of what it took, all that waits when it names more. A call of `pending` answers
 * what waited at the end of the block it asks at.
 */
function effects(chain: TestChain, state: { pending: bigint }) {
  const history: [number, bigint][] = [[chain.tip(), state.pending]];
  chain.onCall = (tx, block) => {
    if (tx.to.toLowerCase() !== CORE.toLowerCase() || decodeFunctionData({ abi: CORE_ABI, data: tx.data }).functionName !== "pending") return;
    const at = history.filter(([number]) => number <= block).at(-1)?.[1] ?? 0n;
    return encodeAbiParameters([{ type: "uint256" }], [at]);
  };
  chain.effect = (tx: TxIn) => {
    if (tx.to.toLowerCase() === TOKEN.toLowerCase()) {
      const { args } = decodeFunctionData({ abi: erc20Abi, data: tx.data });
      const [spender, value] = args as [Address, bigint];
      return {
        logs: [{ address: TOKEN, topics: encodeEventTopics({ abi: erc20Abi, eventName: "Approval", args: { owner: tx.from, spender } }) as Hex[], data: encodeAbiParameters([{ type: "uint256" }], [value]) }],
      };
    }
    const { args } = decodeFunctionData({ abi: CORE_ABI, data: tx.data });
    const [, , to, asked] = args as [Address, Address, Address, bigint];
    if (state.pending === 0n) return { reverted: true };
    const amount = asked > state.pending ? state.pending : asked;
    state.pending -= amount;
    history.push([chain.tip() + 1, state.pending]);
    return {
      logs: [
        {
          address: CORE,
          topics: encodeEventTopics({ abi: CORE_ABI, eventName: "Withdrawn", args: { token: TOKEN, payee: PAYEE } }) as Hex[],
          data: encodeAbiParameters([{ type: "uint256" }, { type: "address" }], [amount, to]),
        },
      ],
    };
  };
}

const lost = {
  rpc: () => Object.assign(new Error("Internal JSON-RPC error."), { code: -32603 }),
  http: () => new Error("HTTP request failed. Details: Failed to fetch"),
};

function envOf(chain: TestChain, signal?: AbortSignal): SendEnv {
  return { client: chain.client, chainId: 31337, tick: async () => chain.mine(), ...(signal ? { signal } : {}) };
}

describe("a lost answer after the broadcast", () => {
  for (const kind of ["rpc", "http"] as const) {
    test(`is "unknown", never "Nothing was sent", and resume finds it landed (${kind})`, async () => {
      const chain = testChain();
      const state = { pending: 0n };
      effects(chain, state);
      const wallet = testWallet(chain, ACCOUNT, {
        afterBroadcast: () => {
          throw lost[kind]();
        },
      });
      const intents: Intent[] = [];
      const call = approveCall(TOKEN, CORE, 5_000_000n);
      const startBlock = chain.tip();
      const first = await sendCalls(envOf(chain), wallet.wallet, [call], { onIntent: (intent) => void intents.push(intent), steps: [{ action: "approve", probe: approvalProbe(TOKEN, CORE) }] });

      // The wallet did broadcast: the account's nonce moved.
      expect(await chain.client.getTransactionCount({ address: ACCOUNT })).toBe(1);
      expect(first.ok).toBe(false);
      expect(first).toMatchObject({ ok: false, reason: "unknown", step: 0 });
      if (first.ok || first.reason !== "unknown") return;
      expect(first.intent).toMatchObject({ kind: "tx", from: ACCOUNT, nonce: 0, fromBlock: startBlock, action: "approve" });
      // The intent was handed over before the wallet was asked, so a reload would find it.
      expect(intents[0]).toMatchObject({ kind: "tx", nonce: 0, action: "approve" });
      expect(intents[0]!.hash).toBeUndefined();

      const found = await resume(envOf(chain), first.intent, { probe: approvalProbe(TOKEN, CORE) });
      expect(found.ok).toBe(true);
      if (!found.ok) return;
      expect(found.receipt.status).toBe("success");
      expect(wallet.sends()).toBe(1);
    });
  }
});

describe("the withdraw's answer is lost", () => {
  test("first unknown, then found landed: never 'error' followed by NothingPending", async () => {
    const chain = testChain();
    const state = { pending: 5_000_000n };
    effects(chain, state);
    // Core's check refuses a second withdraw once nothing waits (as `NothingPending` would).
    chain.onCall = (tx) => {
      if (tx.to.toLowerCase() === CORE.toLowerCase() && state.pending === 0n) throw Object.assign(new Error("execution reverted"), { code: 3, data: "0x5e95ef53" });
    };
    const wallet = testWallet(chain, PAYEE, {
      afterBroadcast: () => {
        throw lost.rpc();
      },
    });
    const call = withdrawCall(CORE, TOKEN, PAYEE, PAYEE, state.pending);
    const probe = withdrawnProbe(CORE, TOKEN, PAYEE, { to: PAYEE, amount: state.pending });
    const first = await sendCalls(envOf(chain), wallet.wallet, [call], { steps: [{ action: "withdraw", effect: withdrawnEffect(PAYEE, state.pending), probe }] });
    expect(state.pending).toBe(0n); // the money left Core
    expect(first).toMatchObject({ ok: false, reason: "unknown" });
    if (first.ok || first.reason !== "unknown") return;
    const found = await resume(envOf(chain), first.intent, { probe });
    expect(found.ok).toBe(true);
    if (found.ok) expect(found.receipt.logs).toHaveLength(1);
    expect(wallet.sends()).toBe(1);
  });
});

describe("the withdraw's probe", () => {
  test("knows its own send by the amount and the address: a Withdrawn of more than it asked, or to another address, is not it", async () => {
    const chain = testChain();
    const state = { pending: 5_000_000n };
    effects(chain, state);
    const wallet = testWallet(chain, PAYEE);
    const sent = await sendCalls(envOf(chain), wallet.wallet, [withdrawCall(CORE, TOKEN, PAYEE, PAYEE, 5_000_000n)], {});
    expect(sent.ok).toBe(true);
    const since = { fromBlock: 0n, from: PAYEE };
    expect(await withdrawnProbe(CORE, TOKEN, PAYEE, { to: PAYEE, amount: 5_000_000n })(chain.client, since)).toBeDefined();
    expect(await withdrawnProbe(CORE, TOKEN, PAYEE, { to: PAYEE, amount: 2_000_000n })(chain.client, since)).toBeUndefined();
    expect(await withdrawnProbe(CORE, TOKEN, PAYEE, { to: ELSEWHERE, amount: 5_000_000n })(chain.client, since)).toBeUndefined();
  });

  test("finds its own send that took less than it asked, because a part left before it", async () => {
    const chain = testChain();
    const state = { pending: 5_000_000n };
    effects(chain, state);
    // A stranger delivers a unit to the payee after the payee read 5, before the payee's send lands.
    const stranger = testWallet(chain, ACCOUNT);
    expect((await sendCalls(envOf(chain), stranger.wallet, [withdrawCall(CORE, TOKEN, PAYEE, PAYEE, 1n)], {})).ok).toBe(true);
    const payee = testWallet(chain, PAYEE, {
      afterBroadcast: () => {
        throw lost.rpc();
      },
    });
    const intents: Intent[] = [];
    const own = withdrawnProbe(CORE, TOKEN, PAYEE, { to: ELSEWHERE, amount: 5_000_000n });
    const first = await sendCalls(envOf(chain), payee.wallet, [withdrawCall(CORE, TOKEN, PAYEE, ELSEWHERE, 5_000_000n)], {
      onIntent: (intent) => void intents.push(intent),
      steps: [{ action: "withdraw", effect: withdrawnEffect(ELSEWHERE, 5_000_000n), probe: own }],
    });
    expect(state.pending).toBe(0n); // Core took all that was left
    expect(first).toMatchObject({ ok: false, reason: "unknown" });
    if (first.ok || first.reason !== "unknown") return;
    const found = await resume(envOf(chain), first.intent, { probe: withdrawnProbeOfIntent(CORE, TOKEN, PAYEE)(intents[0]!)! });
    expect(found.ok).toBe(true);
    if (found.ok) expect(found.receipt.logs).toHaveLength(1);
    expect(payee.sends()).toBe(1);
  });

  test("finds its own send to the payee that took less than it asked: it left nothing waiting", async () => {
    const chain = testChain();
    const state = { pending: 5_000_000n };
    effects(chain, state);
    const stranger = testWallet(chain, ACCOUNT);
    expect((await sendCalls(envOf(chain), stranger.wallet, [withdrawCall(CORE, TOKEN, PAYEE, PAYEE, 1n)], {})).ok).toBe(true);
    const payee = testWallet(chain, PAYEE, {
      afterBroadcast: () => {
        throw lost.rpc();
      },
    });
    const intents: Intent[] = [];
    const own = withdrawnProbe(CORE, TOKEN, PAYEE, { to: PAYEE, amount: 5_000_000n });
    const first = await sendCalls(envOf(chain), payee.wallet, [withdrawCall(CORE, TOKEN, PAYEE, PAYEE, 5_000_000n)], {
      onIntent: (intent) => void intents.push(intent),
      steps: [{ action: "withdraw", effect: withdrawnEffect(PAYEE, 5_000_000n), probe: own }],
    });
    expect(state.pending).toBe(0n);
    expect(first).toMatchObject({ ok: false, reason: "unknown" });
    if (first.ok || first.reason !== "unknown") return;
    const found = await resume(envOf(chain), first.intent, { probe: withdrawnProbeOfIntent(CORE, TOKEN, PAYEE)(intents[0]!)! });
    expect(found.ok).toBe(true);
    if (found.ok) expect(found.receipt.from.toLowerCase()).toBe(PAYEE.toLowerCase());
    expect(payee.sends()).toBe(1);
  });

  test("a stranger's smaller part delivered to the payee does not settle the payee's own send to the payee, now or after a reload", async () => {
    const chain = testChain();
    const state = { pending: 5_000_000n };
    effects(chain, state);
    const fromBlock = BigInt(chain.tip()) + 1n;
    const stranger = testWallet(chain, ACCOUNT);
    expect((await sendCalls(envOf(chain), stranger.wallet, [withdrawCall(CORE, TOKEN, PAYEE, PAYEE, 1n)], {})).ok).toBe(true);
    expect(state.pending).toBe(4_999_999n); // the rest still waits
    const since = { fromBlock, from: PAYEE };
    expect(await withdrawnProbe(CORE, TOKEN, PAYEE, { to: PAYEE, amount: 5_000_000n })(chain.client, since)).toBeUndefined();
    const intent = { effect: withdrawnEffect(PAYEE, 5_000_000n) } as Intent;
    expect(await withdrawnProbeOfIntent(CORE, TOKEN, PAYEE)(intent)!(chain.client, since)).toBeUndefined();
  });

  test("a stranger's smaller part in the block where the payee's own send emptied what waits is not the send: the last one in the block is", async () => {
    const chain = testChain({ automine: false });
    const state = { pending: 5_000_000n };
    effects(chain, state);
    const fromBlock = BigInt(chain.tip()) + 1n;
    const strangerHash = chain.broadcast({ from: ACCOUNT, to: CORE, data: withdrawCall(CORE, TOKEN, PAYEE, PAYEE, 1n).data });
    const ownHash = chain.broadcast({ from: PAYEE, to: CORE, data: withdrawCall(CORE, TOKEN, PAYEE, PAYEE, 5_000_000n).data });
    chain.mine();
    expect(state.pending).toBe(0n);
    const since = { fromBlock, from: PAYEE };
    const found = await withdrawnProbe(CORE, TOKEN, PAYEE, { to: PAYEE, amount: 5_000_000n })(chain.client, since);
    expect(found).toBe(ownHash);
    expect(found).not.toBe(strangerHash);
  });

  test("a stranger's part delivered to the payee does not settle the payee's send elsewhere, now or after a reload", async () => {
    const chain = testChain();
    // A later payout landed: more waits than the payee's send took.
    const state = { pending: 13_000_000n };
    effects(chain, state);
    const payee = testWallet(chain, PAYEE, {
      afterBroadcast: () => {
        throw lost.rpc();
      },
    });
    const intents: Intent[] = [];
    const call = withdrawCall(CORE, TOKEN, PAYEE, ELSEWHERE, 5_000_000n);
    const own = withdrawnProbe(CORE, TOKEN, PAYEE, { to: ELSEWHERE, amount: 5_000_000n });
    const startBlock = BigInt(chain.tip());
    const first = await sendCalls(envOf(chain), payee.wallet, [call], { onIntent: (intent) => void intents.push(intent), steps: [{ action: "withdraw", effect: withdrawnEffect(ELSEWHERE, 5_000_000n), probe: own }] });
    expect(first).toMatchObject({ ok: false, reason: "unknown" });
    // The intent keeps where the money went and how much, before the wallet is asked.
    expect(intents[0]!.effect).toEqual({ to: ELSEWHERE, amount: "5000000" });
    const ownHash = await own(chain.client, { fromBlock: startBlock, from: PAYEE });
    expect(ownHash).toBeDefined();

    // A stranger delivers the same amount, and then a little, to the payee: Core lets anyone do that.
    const before = BigInt(chain.tip()) + 1n;
    const stranger = testWallet(chain, ACCOUNT);
    expect((await sendCalls(envOf(chain), stranger.wallet, [withdrawCall(CORE, TOKEN, PAYEE, PAYEE, 5_000_000n)], {})).ok).toBe(true);
    expect((await sendCalls(envOf(chain), stranger.wallet, [withdrawCall(CORE, TOKEN, PAYEE, PAYEE, 1n)], {})).ok).toBe(true);
    expect(state.pending).toBe(3_000_000n - 1n);
    const since = { fromBlock: before, from: PAYEE };
    expect(await withdrawnProbe(CORE, TOKEN, PAYEE, { to: ELSEWHERE, amount: 5_000_000n })(chain.client, since)).toBeUndefined();
    // Sent to the payee, the same amount delivered to the payee is the same effect, whoever sent it.
    expect(await withdrawnProbe(CORE, TOKEN, PAYEE, { to: PAYEE, amount: 5_000_000n })(chain.client, since)).toBeDefined();

    // A reload builds its probe from the kept intent: it finds the payee's own send, never the stranger's.
    const reloaded = withdrawnProbeOfIntent(CORE, TOKEN, PAYEE)(intents[0]!);
    expect(reloaded).toBeDefined();
    expect(await reloaded!(chain.client, { fromBlock: startBlock, from: PAYEE })).toBe(ownHash);
    expect(await reloaded!(chain.client, since)).toBeUndefined();
    // An intent that kept no destination and amount gets no probe: nothing on the chain can settle it as landed.
    expect(withdrawnProbeOfIntent(CORE, TOKEN, PAYEE)({ ...intents[0]!, effect: undefined } as Intent)).toBeUndefined();
  });
});

describe("the nonce and the effect decide when the hash cannot", () => {
  test("a send whose answer was lost and that the node never saw: unseen while its nonce is free, dropped once another transaction takes it", async () => {
    const chain = testChain({ automine: false, blockSeconds: 20 });
    effects(chain, { pending: 0n });
    const wallet = testWallet(chain, ACCOUNT, {
      afterBroadcast: (hash) => {
        chain.drop(hash);
        throw lost.rpc();
      },
    });
    const probe = approvalProbe(TOKEN, CORE);
    const first = await sendCalls(envOf(chain), wallet.wallet, [approveCall(TOKEN, CORE, 1n)], { steps: [{ action: "approve", probe }] });
    expect(first).toMatchObject({ ok: false, reason: "unknown" });
    if (first.ok || first.reason !== "unknown") return;
    let ticks = 0;
    const start = chain.tip();
    let unseenAt: number | undefined;
    const stop = new AbortController();
    const settled = await resume(
      {
        ...envOf(chain, stop.signal),
        tick: async () => {
          chain.mine();
          // Long after it was called unseen, the account sends something else at that nonce.
          if (unseenAt !== undefined && ++ticks === 5) chain.broadcast({ from: ACCOUNT, to: TOKEN, data: approveCall(TOKEN, PAYEE, 9n).data });
          if (ticks > 50) stop.abort(new Error("followed for ever"));
        },
      },
      first.intent,
      { probe, onProgress: (p) => void (p.unseen && unseenAt === undefined && (unseenAt = chain.tip())) },
    );
    // Not before ten blocks and 150 s of the chain's time (a block every 20 s here).
    expect(unseenAt! - start).toBeGreaterThanOrEqual(10);
    expect(settled).toMatchObject({ ok: false, reason: "dropped" });
    expect(ticks).toBeLessThan(50);
    expect(wallet.sends()).toBe(1);
  });

  test("a sped-up send: the page knows the first hash, the replacement lands, and the send ends on it", async () => {
    const chain = testChain({ automine: false });
    effects(chain, { pending: 0n });
    let replacement: Hex | undefined;
    const wallet = testWallet(chain, ACCOUNT, {
      afterBroadcast: (hash) => {
        replacement = chain.replace(hash);
      },
    });
    let ticks = 0;
    const stop = new AbortController();
    const probe = approvalProbe(TOKEN, CORE);
    const result = await sendCalls(
      {
        ...envOf(chain, stop.signal),
        tick: async () => {
          chain.mine();
          if (++ticks > 50) stop.abort(new Error("followed for ever"));
        },
      },
      wallet.wallet,
      [approveCall(TOKEN, CORE, 2n)],
      { steps: [{ action: "approve", probe }] },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.receipt.transactionHash).toBe(replacement!);
    expect(ticks).toBeLessThan(50);
  });
});

test("an operation whose calls failed inside a bundle that went through: a page closed the moment it was found, and opened again, does not tell it as sent", async () => {
  const chain = testChain();
  const opHash: Hex = `0x${"0f".repeat(32)}`;
  const entryPoint: Address = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108";
  const txHash = chain.broadcast({ from: PAYEE, to: entryPoint, data: "0x" });
  const server = Bun.serve({
    port: 0,
    fetch: async (request) => {
      const { id, method } = (await request.json()) as { id: number; method: string };
      return Response.json({ jsonrpc: "2.0", id, result: method === "eth_getUserOperationReceipt" ? { success: false, receipt: { transactionHash: txHash } } : null });
    },
  });
  try {
    let kept: Intent = { kind: "userop", chainId: foundry.id, of: 1, action: "transfer", from: ACCOUNT, fromBlock: 0, opHash, opNonce: 0, bundler: `http://127.0.0.1:${server.port}`, entryPoint };
    const onIntent = (intent: Intent) => void (kept = intent);
    expect(await resume(envOf(chain), kept, { onIntent })).toMatchObject({ ok: false, reason: "reverted", hash: txHash });
    expect(await resume(envOf(chain), kept, { onIntent })).toMatchObject({ ok: false, reason: "reverted", hash: txHash });
  } finally {
    server.stop(true);
  }
});

describe("a node a block behind the send that has just landed", () => {
  test("still says the operation's nonce is free: the next operation takes the one after it, and is not turned down for a nonce already used", async () => {
    const chain = testChain();
    const entryPoint: Address = "0x4337084D9E255Ff0702461CF8895CE9E3b5Ff108";
    const account: Address = "0xe6Cae83BdE06E4c305530e199D7217f42808555B";
    const hashOf = (nonce: bigint) => numberToHex(nonce + 1n, { size: 32 });
    const handed: bigint[] = [];
    chain.effect = ({ data }) => ({
      logs: [
        {
          address: entryPoint,
          topics: encodeEventTopics({ abi: entryPoint08Abi, eventName: "UserOperationEvent", args: { userOpHash: data, sender: ACCOUNT, paymaster: zeroAddress } }) as Hex[],
          data: encodeAbiParameters([{ type: "uint256" }, { type: "bool" }, { type: "uint256" }, { type: "uint256" }], [0n, true, 0n, 0n]),
        },
      ],
    });
    const ran = new Map<Hex, Hex>();
    const ports: FreePorts = {
      // The node that answers has not seen the block yet, whatever landed.
      read: async () => ({ code: `0xef0100${account.slice(2)}`, txNonce: 0, opNonce: 0n, block: chain.tip() }),
      callData: async () => "0x",
      signAuthorization: async () => { throw new Error("delegated already"); },
      signOp: async () => "0x99",
      hashOf: (op) => hashOf(op.nonce),
      send: async (op) => {
        const opHash = hashOf(op.nonce);
        handed.push(op.nonce);
        ran.set(opHash, chain.broadcast({ from: PAYEE, to: entryPoint, data: opHash }));
        return opHash;
      },
      receipt: async (opHash) => ({ success: true, txHash: ran.get(opHash)! }),
      known: async () => false,
      opNonce: async () => 0n,
    };
    const free = { ports: async () => ports, route: { chainId: foundry.id, server: "http://127.0.0.1:9", gas: { entryPoint, account } } };
    const { wallet } = testWallet(chain, ACCOUNT);
    expect((await sendCalls(envOf(chain), wallet, [approveCall(TOKEN, CORE, 1n)], { free })).ok).toBe(true);
    expect((await sendCalls(envOf(chain), wallet, [approveCall(TOKEN, CORE, 1n)], { free })).ok).toBe(true);
    expect(handed).toEqual([0n, 1n]);
  });

  test("does not give the next send the last one's nonce: it is waited for, not called dropped, in one press and in the next", async () => {
    const chain = testChain({ blockSeconds: 20 });
    effects(chain, { pending: 0n });
    const wallet = testWallet(chain, ACCOUNT);
    const fresh = chain.client.getTransactionCount.bind(chain.client);
    // Every count of what is pending comes from a node that has not seen the last block.
    chain.client.getTransactionCount = async (args) => Math.max((await fresh(args)) - (args.blockTag === "pending" ? 1 : 0), 0);
    const nonces: (number | undefined)[] = [];
    const press = () =>
      sendCalls(envOf(chain), wallet.wallet, [approveCall(TOKEN, CORE, 1n), approveCall(TOKEN, PAYEE, 2n)], {
        onIntent: (intent) => void (intent.kind === "tx" && !intent.hash && nonces.push(intent.nonce)),
      });
    expect(await press()).toMatchObject({ ok: true });
    expect(await press()).toMatchObject({ ok: true });
    expect(nonces).toEqual([0, 1, 2, 3]);
  });
});

describe("a batch its wallet no longer knows (EIP-5792, 5730: another device's wallet, or a history cleared)", () => {
  /** The account's wallet, asked for a batch by its id: it has none, or never answers. */
  function forgetful(chain: TestChain, silent = false) {
    let asked = 0;
    const request = async ({ method, params }: { method: string; params?: unknown }) => {
      if (method !== "wallet_getCallsStatus") return chain.request({ method, params });
      asked++;
      if (silent) return new Promise(() => undefined);
      throw Object.assign(new Error("Unknown bundle id."), { code: 5730 });
    };
    return { wallet: walletOver({ request } as never, ACCOUNT, foundry, 10), asked: () => asked };
  }
  const batch = (fromBlock: number): Intent => ({ kind: "batch", chainId: 31337, id: "0x01", of: 1, from: ACCOUNT, nonce: 0, fromBlock, action: "approve" });

  test("is found by its own effect on the chain, and the wallet is not asked for ever", async () => {
    const chain = testChain();
    effects(chain, { pending: 0n });
    const fromBlock = chain.tip();
    const { to, data } = approveCall(TOKEN, CORE, 5_000_000n);
    const hash = chain.broadcast({ from: ACCOUNT, to, data });
    const stop = new AbortController();
    let ticks = 0;
    const env: SendEnv = { ...envOf(chain, stop.signal), tick: async () => (++ticks > 50 ? stop.abort(new Error("still looking")) : chain.mine()) };
    const wallet = forgetful(chain);
    const kept: Intent[] = [];
    const found = await resume(env, batch(fromBlock), { wallet: wallet.wallet, probe: approvalProbe(TOKEN, CORE), onIntent: (intent) => void kept.push(intent) });
    expect(found).toMatchObject({ ok: true, hashes: [hash] });
    expect(kept).toMatchObject([{ kind: "batch", id: "0x01", hash }]);
    expect(wallet.asked()).toBe(1);
  });

  test("a wallet that never answers does not hold the look: the chain finds it", async () => {
    const chain = testChain();
    effects(chain, { pending: 0n });
    const fromBlock = chain.tip();
    const { to, data } = approveCall(TOKEN, CORE, 5_000_000n);
    const hash = chain.broadcast({ from: ACCOUNT, to, data });
    const found = await resume(envOf(chain), batch(fromBlock), { wallet: forgetful(chain, true).wallet, probe: approvalProbe(TOKEN, CORE) });
    expect(found).toMatchObject({ ok: true, hashes: [hash] });
  }, 10_000);

  test("and not on the chain: said to be unseen after the wait, and looked for still, never called dropped", async () => {
    const chain = testChain({ blockSeconds: 2 });
    const stop = new AbortController();
    let ticks = 0;
    const env: SendEnv = { ...envOf(chain, stop.signal), tick: async () => (++ticks > 200 ? stop.abort(new Error("the screen was left")) : chain.mine()) };
    const fromBlock = chain.tip();
    // The account's nonce went to something else: a batch may still come from an account that others send for.
    chain.broadcast({ from: ACCOUNT, to: PAYEE, data: "0x" });
    const unseen: boolean[] = [];
    const result = await resume(env, batch(fromBlock), { wallet: forgetful(chain).wallet, probe: approvalProbe(TOKEN, CORE), onProgress: (p) => void unseen.push(p.unseen === true) });
    expect(unseen.filter(Boolean)).toHaveLength(1);
    expect(result).toMatchObject({ ok: false, reason: "stopped" });
  });
});

describe("a batch its wallet calls failed, naming no transaction (EIP-5792: MetaMask's word for one the person sped up)", () => {
  const failing = (chain: TestChain) =>
    walletOver({ request: async ({ method, params }: { method: string; params?: unknown }) => (method === "wallet_getCallsStatus" ? { version: "2.0.0", id: "0x01", chainId: "0x7a69", atomic: true, status: 500 } : chain.request({ method, params })) } as never, ACCOUNT, foundry, 10);
  const batch = (fromBlock: number): Intent => ({ kind: "batch", chainId: 31337, id: "0x01", of: 2, from: ACCOUNT, nonce: 0, fromBlock, action: "approve" });
  const probe = approvalProbe(TOKEN, CORE);

  test("that landed is found by its own effect, and is no failure", async () => {
    const chain = testChain();
    effects(chain, { pending: 0n });
    const fromBlock = chain.tip();
    const { to, data } = approveCall(TOKEN, CORE, 5_000_000n);
    const hash = chain.broadcast({ from: ACCOUNT, to, data });
    expect(await resume(envOf(chain), batch(fromBlock), { wallet: failing(chain), probe })).toMatchObject({ ok: true, hashes: [hash] });
  });

  test("that did not is looked for until its nonce went to something else, and only then dropped", async () => {
    const chain = testChain({ blockSeconds: 20 });
    effects(chain, { pending: 0n });
    let unseen = false;
    let after = 0;
    const env: SendEnv = {
      ...envOf(chain),
      tick: async () => {
        chain.mine();
        if (unseen && ++after === 5) chain.broadcast({ from: ACCOUNT, to: TOKEN, data: approveCall(TOKEN, PAYEE, 9n).data });
      },
    };
    const result = await resume(env, batch(chain.tip()), { wallet: failing(chain), probe, onProgress: (p) => void (unseen ||= p.unseen === true) });
    expect(result).toMatchObject({ ok: false, reason: "dropped" });
    expect(after).toBeGreaterThanOrEqual(5);
  });
});

describe("the check between two steps", () => {
  test("could not be made (the network did not answer): offline after the first step, never 'stopped'; Core refused: refused by name", async () => {
    for (const [between, reason] of [
      [() => Promise.reject(Object.assign(new Error("fetch failed"), { name: "HttpRequestError" })), "offline"],
      [() => ({ name: "InvalidGiverSig" as const }), "refused"],
      [() => false, "stopped"],
    ] as const) {
      const chain = testChain();
      effects(chain, { pending: 0n });
      // A wallet without batches: one call after another.
      const wallet = testWallet(chain, ACCOUNT);
      const result = await sendCalls(envOf(chain), wallet.wallet, [approveCall(TOKEN, CORE, 1n), approveCall(TOKEN, CORE, 2n)], { between });
      expect(result).toMatchObject({ ok: false, reason, step: 1 });
      if (!result.ok) expect(result.sent).toHaveLength(1);
      if (!result.ok && result.reason === "refused") expect(result.refusal.name).toBe("InvalidGiverSig");
      expect(wallet.sends()).toBe(1);
    }
  });
});

describe("a wallet that takes batches and refuses this one (EIP-5792)", () => {
  test("too large a batch, or a no to what it needs of the account: nothing was sent, and it is never looked for as if it might have been", async () => {
    for (const [code, reason] of [[5740, "cannot-send"], [5760, "cannot-send"], [5750, "rejected"]] as const) {
      const chain = testChain();
      effects(chain, { pending: 0n });
      const request = async ({ method, params }: { method: string; params?: unknown }) => {
        if (method === "wallet_getCapabilities") return { [`0x${foundry.id.toString(16)}`]: { atomic: { status: "supported" } } };
        if (method === "wallet_sendCalls") throw Object.assign(new Error("Refused."), { code });
        return chain.request({ method, params });
      };
      const wallet = walletOver({ request } as never, ACCOUNT, foundry, 1);
      const result = await sendCalls(envOf(chain), wallet, [approveCall(TOKEN, CORE, 1n), approveCall(TOKEN, CORE, 2n)]);
      expect(result).toMatchObject({ ok: false, reason, step: 0, sent: [] });
    }
  });
});

describe("a wallet that fails a send and does not know viem's second way to ask", () => {
  /** A wallet that answers `eth_sendTransaction` with `first` and `wallet_sendTransaction` with `second`. */
  async function answered(first: { code: number; message: string }, second: { code: number; message: string }) {
    const chain = testChain();
    effects(chain, { pending: 0n });
    const asked: string[] = [];
    const request = async ({ method, params }: { method: string; params?: unknown }) => {
      asked.push(method);
      const error = method === "eth_sendTransaction" ? first : method === "wallet_sendTransaction" ? second : undefined;
      if (error) throw Object.assign(new Error(error.message), { code: error.code });
      return method === "wallet_getCapabilities" ? {} : chain.request({ method, params });
    };
    const wallet = walletOver({ request } as never, ACCOUNT, foundry, 1);
    return { result: await sendCalls(envOf(chain), wallet, [approveCall(TOKEN, CORE, 1n)]), asked };
  }

  test("is read by its first error, whichever code says that the method is unknown", async () => {
    for (const code of [4200, 4100, -32601]) {
      const { result, asked } = await answered({ code: -32000, message: "Could not estimate gas." }, { code, message: "The Provider does not support the requested method." });
      expect(asked).toContain("wallet_sendTransaction");
      expect(result).toMatchObject({ ok: false, reason: "unknown", said: "WALLET -32000 · Could not estimate gas." });
    }
  });

  test("a no to the second question is still a no, and a first error that says the account can't is still that", async () => {
    const no = await answered({ code: -32000, message: "Invalid input." }, { code: 4001, message: "User rejected the request." });
    expect(no.result).toMatchObject({ ok: false, reason: "rejected" });
    const cannot = await answered({ code: 4100, message: "Unauthorized." }, { code: 4200, message: "Unsupported." });
    expect(cannot.result).toMatchObject({ ok: false, reason: "cannot-send" });
    expect(cannot.asked).not.toContain("wallet_sendTransaction");
  });
});

describe("a wallet Privy keeps", () => {
  test("is not asked whether it takes batches: its RPC has no EIP-5792, and the question only failed in the console", async () => {
    const chain = testChain();
    effects(chain, { pending: 0n });
    const wallet = testWallet(chain, ACCOUNT);
    let asked = 0;
    wallet.wallet.getCapabilities = (async () => {
      asked++;
      throw Object.assign(new Error("Method not found"), { code: -32601 });
    }) as never;
    const result = await sendCalls(envOf(chain), wallet.wallet, [approveCall(TOKEN, CORE, 1n), approveCall(TOKEN, CORE, 2n)], { noBatches: true });
    expect(result.ok).toBe(true);
    expect(asked).toBe(0);
    expect(wallet.sends()).toBe(2);
    // Any other wallet is asked.
    await sendCalls(envOf(chain), wallet.wallet, [approveCall(TOKEN, CORE, 3n), approveCall(TOKEN, CORE, 4n)]);
    expect(asked).toBe(1);
  });
});

describe("an account with too little ETH for the cost", () => {
  test("is told how much ETH more it needs, before the wallet is asked; a Core refusal or a token's own error never reads as that", async () => {
    const chain = testChain();
    effects(chain, { pending: 0n });
    const wallet = testWallet(chain, ACCOUNT);
    // The test chain's gas: 60 000 a call at 1 gwei, and a fifth more for the wallet's fee: 72 000 gwei.
    chain.eth.set(ACCOUNT.toLowerCase(), 50_000n * 10n ** 9n);
    const short = await sendCalls(envOf(chain), wallet.wallet, [approveCall(TOKEN, CORE, 1n)]);
    expect(short).toMatchObject({ ok: false, reason: "short-eth", step: 0, sent: [] });
    if (!short.ok && short.reason === "short-eth") {
      expect(short.need).toBe(72_000n * 10n ** 9n);
      expect(short.have).toBe(50_000n * 10n ** 9n);
    }
    expect(wallet.sends()).toBe(0);
    // Enough: it goes.
    chain.eth.set(ACCOUNT.toLowerCase(), 72_000n * 10n ** 9n);
    expect((await sendCalls(envOf(chain), wallet.wallet, [approveCall(TOKEN, CORE, 3n)])).ok).toBe(true);
    // A refusal by the token itself stays what it is.
    chain.onCall = () => {
      throw Object.assign(new Error("execution reverted: BLACKLISTED"), { code: 3, data: "0x" });
    };
    expect(await sendCalls(envOf(chain), wallet.wallet, [approveCall(TOKEN, CORE, 4n)])).toMatchObject({ ok: false, reason: "failed-check" });
  });
});

describe("a send days old, looked for once more before the next press", () => {
  const TIP = 50_000;
  const tx: Intent = { kind: "tx", chainId: foundry.id, step: 0, of: 1, from: ACCOUNT, nonce: 0, fromBlock: 5 };
  const op: Intent = { kind: "userop", chainId: foundry.id, of: 1, from: ACCOUNT, opHash: `0x${"0b".repeat(32)}`, opNonce: 0, bundler: "http://127.0.0.1:9", entryPoint: PAYEE, fromBlock: 5 };
  /** The block its effect is looked for from, and what the look says. */
  async function lookOver(chain: TestChain, sent: Intent, landed?: Hex) {
    const from: number[] = [];
    const probe: Probe = async (_client, since) => (from.push(Number(since.fromBlock)), landed);
    return { seen: await lookAgain(chain.client, sent, probe), from: Math.min(...from) };
  }

  test("its nonce is free: nothing of it has run, and only the newest blocks are read, not the days between", async () => {
    const chain = testChain({ startBlock: TIP });
    const { seen, from } = await lookOver(chain, tx);
    expect(seen).toBe("open");
    expect(from).toBeGreaterThan(TIP - 200);
    expect(from).toBeLessThan(TIP);
    chain.onCall = () => numberToHex(0, { size: 32 });
    const operation = await lookOver(chain, op);
    expect(operation.seen).toBe("open");
    expect(operation.from).toBe(from);
  });

  test("its nonce was used meanwhile, or in the newest blocks: it is looked for from its own block, or from below them, and found", async () => {
    const chain = testChain({ startBlock: TIP });
    const hash = chain.broadcast({ from: ACCOUNT, to: TOKEN, data: "0x" });
    expect((await lookOver(chain, tx, hash)).seen).toBe("found");
    expect((await lookOver(chain, tx, hash)).from).toBeLessThan(TIP);
    for (let n = 0; n < 200; n++) chain.mine();
    expect(await lookOver(chain, tx, hash)).toEqual({ seen: "found", from: 5 });
    chain.onCall = () => numberToHex(1, { size: 32 });
    expect(await lookOver(chain, op, hash)).toEqual({ seen: "found", from: 5 });
  });

  test("what its nonce cannot tell is read whole: an account with code, an operation of a build with a key for each, a node that keeps no past", async () => {
    const chain = testChain({ startBlock: TIP });
    chain.onCall = () => numberToHex(0, { size: 32 });
    expect(await lookOver(chain, { ...op, opNonce: 2 ** 100 })).toEqual({ seen: "open", from: 5 });
    chain.code.set(ACCOUNT.toLowerCase(), "0xef0100");
    expect(await lookOver(chain, tx)).toEqual({ seen: "open", from: 5 });
    chain.code.clear();
    const { request } = chain;
    chain.request = async (asked) => {
      const block = (asked.params as unknown[] | undefined)?.[1];
      if (asked.method === "eth_getTransactionCount" && String(block).startsWith("0x")) throw Object.assign(new Error("missing trie node"), { code: -32000 });
      return request(asked);
    };
    const pruned = { ...chain, client: createPublicClient({ chain: foundry, transport: custom({ request: chain.request }, { retryCount: 0 }) }) as PublicClient };
    expect(await lookOver(pruned, tx)).toEqual({ seen: "open", from: 5 });
  });
});
