import { aHandCoreAbi } from "@ahand/abi";
import { createPublicClient, http, isAddressEqual, parseEventLogs, TransactionReceiptNotFoundError, type Address, type Hex } from "viem";

/**
 * The thanks a transaction holds, read from its own receipt: for each `Thanked` that one of the
 * trusted Cores logged, the `Given` of the same Hand in the same transaction (Core logs both, the
 * Give's signer and its answer's dataHash in `Given`). Only a successful transaction counts.
 */
export interface Thanks {
  chainId: number;
  core: Address;
  handId: bigint;
  signer: Address;
  dataHash: Hex;
}

/** The thanks of one transaction and its block's time (seconds). */
export type ReadThanks = (tx: Hex) => Promise<{ thanks: Thanks[]; at: number } | undefined>;

interface RawLog {
  address: Address;
  topics: [Hex, ...Hex[]] | [];
  data: Hex;
}

/** The thanks in a receipt's logs (pure, for tests and the reader below). */
export function thanksIn(logs: readonly RawLog[], chainId: number, cores: readonly Address[]): Thanks[] {
  const own = logs.filter((log) => cores.some((core) => isAddressEqual(core, log.address)));
  const parsed = parseEventLogs({ abi: aHandCoreAbi, logs: own as never, eventName: ["Thanked", "Given"], strict: true });
  const out: Thanks[] = [];
  for (const thanked of parsed) {
    if (thanked.eventName !== "Thanked") continue;
    const given = parsed.find((log) => log.eventName === "Given" && log.args.handId === thanked.args.handId && isAddressEqual(log.address, thanked.address));
    if (!given || given.eventName !== "Given") continue;
    out.push({ chainId, core: thanked.address, handId: thanked.args.handId, signer: given.args.signer, dataHash: given.args.dataHash });
  }
  return out;
}

/** How often a receipt is asked for, and the pause between: the raiser's page has seen it already, and this node may be a moment behind or busy. The page asks again too. */
const TRIES = 2;
const PAUSE_MS = 500;

/**
 * Reads a transaction's receipt over `rpc`: its thanks (none when it holds none) and its time,
 * undefined when there is no such successful transaction. Throws when the node did not say (a
 * refusal, a limit, no answer).
 */
export function chainThanks(rpc: string, chainId: number, cores: readonly Address[], pauseMs = PAUSE_MS): ReadThanks {
  const client = createPublicClient({ transport: http(rpc, { timeout: 1500, retryCount: 0 }) });
  return async (tx) => {
    for (let left = TRIES - 1; ; left--) {
      try {
        const receipt = await client.getTransactionReceipt({ hash: tx });
        if (receipt.status !== "success") return undefined;
        const thanks = thanksIn(receipt.logs as RawLog[], chainId, cores);
        const at = thanks.length > 0 ? Number((await client.getBlock({ blockNumber: receipt.blockNumber })).timestamp) : 0;
        return { thanks, at };
      } catch (error) {
        if (left === 0) {
          if (error instanceof TransactionReceiptNotFoundError) return undefined;
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, pauseMs));
      }
    }
  };
}
