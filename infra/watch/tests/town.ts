/**
 * What the watcher's tests look at: a local chain with Core, Tip and Signals on it, settings that
 * name them as the public configuration names its own, and a stand-in between a client and the
 * chain that can change or refuse one answer.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { aHandSignalsAbi } from "@ahand/abi";
import { configOf, deploymentOf, standOf, startChain, type Chain } from "@ahand/sdk/testing";
import { encodeDeployData, encodeFunctionData, erc20Abi, keccak256, type Abi, type Address, type Hex } from "viem";

import { REPO_ROOT } from "../../../apps/web/deploy.ts";
import { World, type StandFacts } from "../../stand/seed.ts";
import type { Patience } from "../found.ts";
import type { Marks } from "../marks.ts";
import { settingsOf, type Settings } from "../settings.ts";

/** No pauses: what fails here fails on every try. */
export const HASTY: Patience = { tries: 2, pauseMs: 10, timeoutMs: 3_000 };

export const UNITS = 1_000_000n;
export const MARKS: Marks = { nodes: [], outflow: { mUSD: { hour: "100", day: "150" } }, waitingHours: 24, least: { mUSD: "1" } };

export interface Town {
  chain: Chain;
  world: World;
  usd: Address;
  blacklist: Address;
  tip: Address;
  signals: Address;
  owner: Address;
  records: { core: unknown; signals: Record<string, unknown> };
  raw: ReturnType<typeof configOf> & Record<string, unknown>;
  /** Settings that read the chain through these addresses: the chain's own, twice, when none is named. */
  settings(urls?: string[], marks?: Partial<Marks>, raw?: Record<string, unknown>): Settings;
  /** Sends as any address, a contract's too, as anvil lets one. */
  sendAs(from: Address, to: Address, data: Hex): Promise<void>;
  /** Makes the newest block safe: the watcher reads no newer one. */
  settle(): Promise<void>;
  stop(): Promise<void>;
}

export const transferData = (to: Address, amount: bigint) => encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });

export async function startTown(): Promise<Town> {
  // One slot an epoch: the safe block is one behind the newest.
  const chain = await startChain({ slotsInAnEpoch: 1 });
  const world = new World({ file: "", ...standOf(chain) } as StandFacts);
  const deploy = async (name: string, args: unknown[]): Promise<Address> => {
    const built = JSON.parse(readFileSync(join(REPO_ROOT, "contracts/out", `${name}.sol/${name}.json`), "utf8")) as { abi: Abi; bytecode: { object: Hex } };
    const hash = await chain.wallet.sendTransaction({ data: encodeDeployData({ abi: built.abi, bytecode: built.bytecode.object, args }), account: chain.deployer, chain: chain.wallet.chain! });
    return (await chain.client.waitForTransactionReceipt({ hash })).contractAddress!;
  };
  const [usd, blacklist] = [world.token("usd").address, world.token("blacklist").address];
  const owner = chain.deployer.address;
  const tip = await deploy("AHandTip", [chain.core]);
  const meta = await deploy("AHandSignalsMeta", []);
  const signals = await deploy("AHandSignals", [chain.core, owner, usd, tip, tip, meta]);
  const codeOf = async (address: Address) => keccak256((await chain.client.getCode({ address }))!);
  const records = {
    core: deploymentOf(chain),
    signals: { core: chain.core, signals, owner, measure: usd, meta, signalsRuntimeHash: await codeOf(signals), metaRuntimeHash: await codeOf(meta) },
  };
  const raw = { ...configOf(chain), tip };
  const settle = () => world.test.mine({ blocks: 2 });
  return {
    chain,
    world,
    usd,
    blacklist,
    tip,
    signals,
    owner,
    records,
    raw,
    settings: (urls = [chain.rpc, `${chain.rpc}/`], marks = {}, more = {}) => settingsOf({ ...raw, ...more, chain: { ...raw.chain, rpcUrls: urls } }, records, { ...MARKS, ...marks }),
    async sendAs(from, to, data) {
      await world.test.setBalance({ address: from, value: 10n ** 18n });
      await world.test.impersonateAccount({ address: from });
      const hash = await chain.client.request({ method: "eth_sendTransaction", params: [{ from, to, data }] } as never);
      const receipt = await chain.client.waitForTransactionReceipt({ hash: hash as Hex });
      await world.test.stopImpersonatingAccount({ address: from });
      if (receipt.status !== "success") throw new Error("the transaction reverted");
    },
    settle,
    stop: () => chain.stop(),
  };
}

export const signalsCall = (functionName: "setMeasure" | "setMeta" | "addDonee" | "transferOwnership", address: Address) =>
  encodeFunctionData({ abi: aHandSignalsAbi, functionName, args: [address] });

export interface StandIn {
  url: string;
  asked: string[];
  stop(): void;
}

/** A node that passes every call on to `rpc` and gives `change`'s answer in place of the true one; a throw is a refusal. */
export function nodeWith(rpc: string, change: (method: string, params: unknown[], result: unknown) => unknown): StandIn {
  const asked: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const call = (await request.json()) as { id: number; method: string; params: unknown[] };
      asked.push(call.method);
      const answer = (await (await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(call) })).json()) as { result?: unknown };
      try {
        if ("result" in answer) answer.result = change(call.method, call.params, answer.result);
        return Response.json(answer);
      } catch (error) {
        return Response.json({ jsonrpc: "2.0", id: call.id, error: { code: -32000, message: (error as Error).message } });
      }
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, asked, stop: () => server.stop(true) };
}
