import { aHandCoreAbi } from "@ahand/abi";
import { createPublicClient, http, isAddressEqual, parseEventLogs, type Address, type Hex } from "viem";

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

export type ReadThanks = (tx: Hex) => Promise<Thanks[] | undefined>;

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

/** Reads a transaction's receipt over `rpc`: its thanks, [] when it holds none, undefined when there is no such successful transaction. */
export function chainThanks(rpc: string, chainId: number, cores: readonly Address[]): ReadThanks {
  const client = createPublicClient({ transport: http(rpc, { timeout: 4000, retryCount: 1 }) });
  return async (tx) => {
    try {
      const receipt = await client.getTransactionReceipt({ hash: tx });
      if (receipt.status !== "success") return undefined;
      return thanksIn(receipt.logs as RawLog[], chainId, cores);
    } catch {
      return undefined;
    }
  };
}
