import { MOD_RECORD } from "@ahand/sdk";
import { parseAbiItem, type Address, type PublicClient } from "viem";

import { instanceOf } from "./endpoint";

/**
 * The mod's restart log under the lens: every `ahand.instance` its gas key J_id wrote on the
 * mod's resolver, newest first. Each start draws a fresh K and N, so each line is a new
 * instance; a guarded Hand is served only by the K its guard names. A hint, never a proof: the
 * quote decides who runs where.
 *
 * ENSv2's resolver emits ens-contracts' `TextChanged` (ITextResolver) on every `setText`. Public
 * RPCs keep logs for a limited range, so the log is read back in windows from the newest block, and
 * a window that cannot be read ends the log there.
 */
const TEXT_CHANGED = parseAbiItem("event TextChanged(bytes32 indexed node, string indexed indexedKey, string key, string value)");

/** Blocks per request: what public Sepolia RPCs answer (thirdweb allows 10 000). */
export const LOG_WINDOW = 10_000n;
/** How far back the log is read: about two weeks of Sepolia blocks. */
export const LOG_WINDOWS = 10;

export interface Restart {
  block: bigint;
  tx: `0x${string}`;
  k: string;
  n: string;
  /** The block of the mod's one chain (the site's, Ethereum Sepolia on the public build) the instance says it started at. */
  boot: number;
}

export async function readRestarts(ens: PublicClient, resolver: Address): Promise<Restart[]> {
  const latest = await ens.getBlockNumber();
  const out: Restart[] = [];
  for (let i = 0; i < LOG_WINDOWS; i++) {
    const toBlock = latest - BigInt(i) * LOG_WINDOW;
    if (toBlock < 0n) break;
    const fromBlock = toBlock >= LOG_WINDOW - 1n ? toBlock - LOG_WINDOW + 1n : 0n;
    let logs;
    try {
      logs = await ens.getLogs({ address: resolver, event: TEXT_CHANGED, args: { indexedKey: MOD_RECORD.instance }, fromBlock, toBlock });
    } catch {
      break;
    }
    for (const log of logs.reverse()) {
      if (log.args.key !== MOD_RECORD.instance) continue;
      const instance = instanceOf(log.args.value);
      if (instance && log.blockNumber !== null && log.transactionHash) out.push({ block: log.blockNumber, tx: log.transactionHash, ...instance });
    }
    if (fromBlock === 0n) break;
  }
  return out;
}
