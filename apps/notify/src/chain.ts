import { aHandCoreAbi, aHandTipAbi } from "@ahand/abi";
import { createPublicClient, fallback, http, isAddressEqual, parseEventLogs, TransactionReceiptNotFoundError, type Address, type Hex } from "viem";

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

/** A tip that reached whoever signed an answer to a Hand (AHandTip `GiverTipped`). */
export type Tipped = Omit<Thanks, "dataHash">;

/** The site's AHandTip and the Core it reads, whose Hands it pays for. */
export interface TipPlace {
  address: Address;
  core: Address;
}

/** The thanks and the tips of one transaction and its block's time (seconds). */
export type ReadPaid = (tx: Hex) => Promise<{ thanks: Thanks[]; tips: Tipped[]; at: number } | undefined>;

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

/** The tips to answers in a receipt's logs, those the site's own Tip logged (pure). One that moved nothing to the giver logs none. */
export function tipsIn(logs: readonly RawLog[], chainId: number, tip: TipPlace | undefined): Tipped[] {
  if (!tip) return [];
  const own = logs.filter((log) => isAddressEqual(tip.address, log.address));
  return parseEventLogs({ abi: aHandTipAbi, logs: own as never, eventName: "GiverTipped", strict: true }).map(({ args }) => ({ chainId, core: tip.core, handId: args.handId, signer: args.signer }));
}

/** How often a receipt is asked for, and the pause between: the page that said it has seen it already, and this node may be a moment behind or busy. The page asks again too. */
const TRIES = 2;
const PAUSE_MS = 500;

/**
 * Reads a transaction's receipt over the first of `rpcs` that answers: its thanks and its tips (none when it holds none) and its time,
 * undefined when there is no such successful transaction. Throws when no node said (a
 * refusal, a limit, no answer).
 */
export function chainPaid(rpcs: readonly string[], chainId: number, cores: readonly Address[], tip?: TipPlace, pauseMs = PAUSE_MS): ReadPaid {
  const client = createPublicClient({ transport: fallback(rpcs.map((rpc) => http(rpc, { timeout: 1500, retryCount: 0 })), { retryCount: 0 }) });
  return async (tx) => {
    for (let left = TRIES - 1; ; left--) {
      try {
        const receipt = await client.getTransactionReceipt({ hash: tx });
        if (receipt.status !== "success") return undefined;
        const thanks = thanksIn(receipt.logs as RawLog[], chainId, cores);
        const tips = tipsIn(receipt.logs as RawLog[], chainId, tip);
        const at = thanks.length + tips.length > 0 ? Number((await client.getBlock({ blockNumber: receipt.blockNumber })).timestamp) : 0;
        return { thanks, tips, at };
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
