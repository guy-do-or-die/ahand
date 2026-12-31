import { finalityOf } from "@ahand/sdk";
import { BlockNotFoundError, TransactionNotFoundError, TransactionReceiptNotFoundError, type Address, type Hex, type PublicClient, type TransactionReceipt } from "viem";

/**
 * How far a sent action has got, in four states:
 * sent → in a block → safe (recorded on Ethereum, the chain's `safe` tag) → final (`finalized`).
 * The screen shows three (ui/TxRail.tsx): safe asks nothing of the person, and is read here because
 * a block is looked at again until then.
 * On the local stand, anvil runs with `--slots-in-an-epoch 1`, so the same code reads real tags
 * one and two blocks later; the screen tags the last step LOCAL STAND-IN.
 *
 * A block can still be replaced before it is safe. Until then every look re-reads the block at
 * the receipt's height and compares its hash; a different hash means the action fell out of the
 * chain, and the state goes back to Sent while the same hash is watched again. Nothing is ever
 * sent again from here.
 *
 * A hash alone can be followed forever: a wallet may speed a transaction up (same nonce, new
 * hash), cancel it, or the pool may drop it, and the page may never have learnt the hash at all
 * (the wallet's answer was lost). So a send also keeps who sent it, the account's nonce taken just
 * before the wallet was asked, and the block it was asked at (`Sent`). `fateOf` reads those:
 * while nothing at that nonce is in a block, it waits; once the nonce is used and the hash has no
 * receipt, the action's own effect on the chain decides (`Probe`, supplied by each screen): found,
 * the action landed in another transaction; not found, nothing from this action left the account.
 */

export type Reached = "sent" | "in-block" | "safe" | "final";

export interface Progress {
  reached: Reached;
  hash: Hex;
  receipt?: TransactionReceipt;
  /** Set on the look that found the block replaced. */
  reorged?: boolean;
  /** The wait has run its course and the send was looked for and not found, or could not be: it is looked for still, and the person may stop waiting. */
  unseen?: boolean;
}

/** Where a landed action stands now, or "reorged" when its block is no longer in the chain. */
export async function standingOf(
  client: PublicClient,
  landed: { blockNumber: bigint; blockHash: Hex },
  checkHash = true,
): Promise<"in-block" | "safe" | "final" | "reorged"> {
  if (checkHash) {
    try {
      const block = await client.getBlock({ blockNumber: landed.blockNumber });
      if (block.hash !== landed.blockHash) return "reorged";
    } catch (error) {
      if (error instanceof BlockNotFoundError) return "reorged";
      throw error;
    }
  }
  return finalityOf(client, landed.blockNumber);
}

/** The receipt of a hash, or undefined while it is not in a block. */
export async function receiptOrNothing(client: PublicClient, hash: Hex): Promise<TransactionReceipt | undefined> {
  try {
    return await client.getTransactionReceipt({ hash });
  } catch (error) {
    if (error instanceof TransactionReceiptNotFoundError) return undefined;
    throw error;
  }
}

/**
 * Looks for an action's own effect on the chain from `fromBlock` on (a `Raised` with this raiser,
 * root key and description; a `Funded` for this Hand; a `Withdrawn` for this payee…) and returns
 * the hash of the transaction that made it, or undefined when there is none. With `through` its
 * "none" has to hold up to that block at the least: it throws when the node it reads is behind it.
 */
export type Probe = (client: PublicClient, since: { fromBlock: bigint; from: Address; through?: bigint }) => Promise<Hex | undefined>;

/** What a page knows of one send. Every field may be missing on a record from an older build. */
export interface Sent {
  hash?: Hex;
  /** The account that was asked to send. */
  from?: Address;
  /** That account's `pending` transaction count, read just before the wallet was asked. */
  nonce?: number;
  /** The latest block then. */
  fromBlock?: number;
}

/** Only "unseen" may be let go of: "waiting" is also a send in a node's pool, one found whose receipt has not come yet, and a look not finished. */
export type Fate = { state: "waiting" } | { state: "landed"; receipt: TransactionReceipt } | { state: "unseen" } | { state: "dropped" };

/**
 * How many blocks a send may stay unknown to the node, with nothing at its nonce in the node's
 * pool, before it is called dropped or not seen. They are counted from the moment the wait began
 * (`Since`): the wallet's answer, or a reload. Its effect is still looked for first.
 */
export const DROP_BLOCKS = 10;

/**
 * And how long in the chain's own time (the latest block's timestamp, as every "now" of the app),
 * at the least: a wallet that sends through its own node may take minutes to be seen by the
 * page's, and ten blocks on Base are two seconds.
 */
export const DROP_SECONDS = 150;

/** How far apart, in seconds, the nodes behind one address may stand. */
const LAG_SECONDS = 20;

/**
 * The same in blocks of this chain: how deep another transaction has to stand at a send's nonce
 * before the send may be called dropped. A hundred on Base, and no more: a node may keep the state
 * of its last 128 blocks alone. A probe reads at least as many again (effects.ts `PROBE_REREAD`).
 */
export function lagBlocks(client: PublicClient): number {
  return Math.max(DROP_BLOCKS, Math.ceil((LAG_SECONDS * 1_000) / (client.chain?.blockTime ?? Infinity)));
}

/**
 * How long, in the chain's own seconds, a look that cannot be finished (the logs, or the account's
 * past state, refused every time) holds the person: after it the send is called unseen, so nobody
 * waits for good on a node that does not answer.
 */
export const BLIND_SECONDS = 600;

/**
 * When the wait for a send began: the latest block, and its timestamp, when the wallet's answer
 * came back (or when a reload picked the send up). The nonce and `fromBlock` are read before the
 * wallet is asked, and the person may spend any time in its window: a wait counted from there
 * could end before the transaction had even left.
 */
export interface Since {
  block: number;
  /** The block's timestamp, in seconds. */
  at: number;
}

/** The latest block's number and timestamp. */
async function latestBlock(client: PublicClient): Promise<Since> {
  const block = await client.getBlock({ blockTag: "latest" });
  return { block: Number(block.number), at: Number(block.timestamp) };
}

/** Thrown by `follow` when the hash will never land and the action's effect is not on the chain. */
export class DroppedError extends Error {
  constructor(readonly hash: Hex | undefined) {
    super("nothing from this send is on the chain, and its nonce went to another transaction");
    this.name = "DroppedError";
  }
}

/** Thrown by `follow` once the person has stopped waiting and the last look found nothing. */
export class LetGoError extends Error {
  constructor() {
    super("the person stopped waiting, and the send was not found");
    this.name = "LetGoError";
  }
}

async function poolKnows(client: PublicClient, hash: Hex): Promise<boolean> {
  try {
    await client.getTransaction({ hash });
    return true;
  } catch (error) {
    if (error instanceof TransactionNotFoundError) return false;
    throw error;
  }
}

/** Where a wait begins: the latest block now, never before the send's own block. Throws when the chain does not answer. */
export async function sinceNow(client: PublicClient, fromBlock: number | undefined): Promise<Since> {
  const latest = await latestBlock(client);
  return { block: Math.max(latest.block, fromBlock ?? 0), at: latest.at };
}

/**
 * Whether a wait that began at `since` has run its course: `DROP_BLOCKS` blocks and
 * `DROP_SECONDS` of the chain's time after it. Without `since` (an older caller) only the blocks
 * from `fromBlock` count.
 */
export function waitedEnough(latest: Since, fromBlock: number | undefined, since: Since | undefined): boolean {
  if (fromBlock === undefined && since === undefined) return false;
  const from = Math.max(fromBlock ?? 0, since?.block ?? 0);
  if (latest.block < from + DROP_BLOCKS) return false;
  return since === undefined || latest.at - since.at >= DROP_SECONDS;
}

/** Whether a wait that began at `since` has lasted `BLIND_SECONDS`. */
export async function blindFor(client: PublicClient, since: Since | undefined): Promise<boolean> {
  return since !== undefined && (await latestBlock(client)).at - since.at >= BLIND_SECONDS;
}

/**
 * Where one send stands, read once (no waiting): landed (with the receipt of whichever
 * transaction carried it), dropped, not seen, or still waiting. A send with no account or nonce
 * (an older record) can only wait for its hash.
 *
 * "Dropped" is said only when it is certain: the nonce went to another transaction, the action's
 * effect is not on the chain, and the wait has run its course. The reads of one look may be
 * answered by nodes at different blocks, so a nonce just used proves nothing yet: it has to be used
 * `lagBlocks` below the latest block, and the effect is looked for up to there. While the nonce is
 * free the transaction may still come (a wallet that sends through its own node, a slow pool): after the
 * wait it is "unseen", never dropped, and whoever follows it keeps looking.
 *
 * "Unseen" lets the person stop waiting, and where nothing on the chain refuses a second send (a
 * tip, money taken out) the next press is one. So it is said only once a whole look has found
 * nothing, however long the look of an old send takes, or when no look could be finished for
 * `BLIND_SECONDS`.
 */
export async function fateOf(client: PublicClient, sent: Sent, probe?: Probe, since?: Since): Promise<Fate> {
  if (sent.hash) {
    const receipt = await receiptOrNothing(client, sent.hash);
    if (receipt) return { state: "landed", receipt };
  }
  if (!sent.from || sent.nonce === undefined) return { state: "waiting" };
  const latest = await client.getTransactionCount({ address: sent.from, blockTag: "latest" });
  const used = latest > sent.nonce;
  if (!used) {
    // Nothing at this nonce is in a block. Wait while the node holds the hash or anything at this
    // nonce, and until the wait has run its course in any case.
    const [pending, tip, known] = await Promise.all([
      client.getTransactionCount({ address: sent.from, blockTag: "pending" }),
      latestBlock(client),
      sent.hash ? poolKnows(client, sent.hash) : Promise.resolve(false),
    ]);
    if (known || pending > sent.nonce || !waitedEnough(tip, sent.fromBlock, since)) return { state: "waiting" };
  } else if (sent.hash) {
    // The nonce is used: the hash's receipt may have arrived between the two reads.
    const receipt = await receiptOrNothing(client, sent.hash);
    if (receipt) return { state: "landed", receipt };
  }
  // The hash has not landed: the action's own effect decides whether another transaction carried it.
  const { from, nonce, fromBlock } = sent;
  const effect = async (through?: bigint): Promise<Fate | undefined> => {
    if (!probe || fromBlock === undefined) return undefined;
    let found: Hex | undefined;
    try {
      found = await probe(client, { fromBlock: BigInt(fromBlock), from, ...(through === undefined ? {} : { through }) });
    } catch (error) {
      if (await blindFor(client, since)) return { state: "unseen" };
      throw error;
    }
    if (!found) return undefined;
    const receipt = await receiptOrNothing(client, found);
    return receipt ? { state: "landed", receipt } : { state: "waiting" };
  };
  const early = await effect();
  if (early) return early;
  // The nonce is free: the transaction may still come.
  if (!used) return { state: "unseen" };
  // Used by another transaction: certain only once the wait has run its course, and while a block
  // is being replaced the nonce can read as used and the transaction still be held.
  const tip = await latestBlock(client);
  if (!waitedEnough(tip, sent.fromBlock, since)) return { state: "waiting" };
  if (sent.hash && (await poolKnows(client, sent.hash))) return { state: "waiting" };
  // The nonce may have come from a node ahead of the ones that found nothing: asked again at a
  // block they have all had time to reach, and the effect looked for once more up to that block.
  const deep = BigInt(Math.max(tip.block - lagBlocks(client), 0));
  const settled = await client.getTransactionCount({ address: from, blockNumber: deep }).catch(() => undefined);
  // A node that does not tell its past state leaves it uncertain for good: never dropped, but the person may stop waiting.
  if (settled === undefined) return { state: (await blindFor(client, since)) ? "unseen" : "waiting" };
  if (settled <= nonce) return { state: "waiting" };
  return (await effect(deep)) ?? { state: "dropped" };
}

export interface FollowOptions {
  /** Waits until the next block is worth a look (a poll interval, or the block watcher's next tip). `landed`: the action is in a block, and only safe and final are waited for. */
  tick: (landed?: boolean) => Promise<void>;
  onProgress?: (progress: Progress) => void;
  /** Stops following; the returned promise then rejects with the signal's reason. */
  signal?: AbortSignal;
  /** The person stopped waiting: one more whole look, and a send it does not find ends in `LetGoError`. One it finds, in a block or in a node's pool, is followed on. */
  letGo?: () => boolean;
  /** Resolve at this state instead of following to the end. Default "final". */
  until?: Reached;
  /**
   * Who sent it, at which nonce and block: while the hash has no receipt, every look also asks
   * `fateOf`, so a replaced send lands under its new hash and a dropped one ends in `DroppedError`.
   */
  sent?: Omit<Sent, "hash">;
  /** The action's effect, for a send whose nonce was used by another transaction. */
  probe?: Probe;
  /** When the wait began; read at the follow's start when not given. */
  since?: Since;
}

const ORDER: readonly Reached[] = ["sent", "in-block", "safe", "final"];
const atLeast = (reached: Reached, goal: Reached) => ORDER.indexOf(reached) >= ORDER.indexOf(goal);

function stopIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason ?? new Error("stopped");
}

/**
 * Follows one hash from Sent to `until` (default Final) and resolves with the last receipt read.
 * A network error during a look is not a state: the look is tried again on the next tick. With
 * `sent`, a hash that will never land ends the follow: under the hash of the transaction that
 * carried the action instead, or with `DroppedError` once its nonce went to another one. A send
 * not seen while its nonce stays free is reported once (`unseen`) and looked for still, until
 * `letGo` says the person stopped waiting. It always stops on `signal`.
 */
export async function follow(client: PublicClient, first: Hex, options: FollowOptions): Promise<{ reached: Reached; receipt: TransactionReceipt }> {
  const { tick, onProgress, signal, letGo, until = "final", sent, probe } = options;
  let hash = first;
  let reorged = false;
  // The wait is counted from here (the wallet's answer, or a reload), never from before the wallet was asked.
  let since = options.since;
  let unseen = false;
  for (;;) {
    // Sent: wait for the receipt of this very hash, or learn that another carried the action.
    onProgress?.({ reached: "sent", hash, ...(reorged ? { reorged } : {}) });
    let receipt: TransactionReceipt | undefined;
    while (!receipt) {
      stopIfAborted(signal);
      const last = letGo?.() === true;
      // Without its account and nonce there is nothing more to look at than the receipt.
      let nowhere = !sent;
      receipt = await receiptOrNothing(client, hash).catch(() => undefined);
      if (!receipt && sent) {
        since ??= await sinceNow(client, sent.fromBlock).catch(() => undefined);
        const fate: Fate = since ? await fateOf(client, { ...sent, hash }, probe, since).catch((): Fate => ({ state: "waiting" })) : { state: "waiting" };
        stopIfAborted(signal);
        nowhere = fate.state === "unseen";
        if (fate.state === "dropped") throw new DroppedError(hash);
        if (fate.state === "unseen" && !unseen) {
          unseen = true;
          onProgress?.({ reached: "sent", hash, unseen });
        }
        if (fate.state === "landed") {
          receipt = fate.receipt;
          if (receipt.transactionHash !== hash) {
            hash = receipt.transactionHash;
            onProgress?.({ reached: "sent", hash });
          }
        }
      }
      if (!receipt && last && nowhere) throw new LetGoError();
      if (!receipt) await tick();
    }
    let reached: Reached = "in-block";
    onProgress?.({ reached, hash, receipt });
    if (atLeast(reached, until)) return { reached, receipt };

    // In a block: look again on every tick, checking the block's hash until it is safe.
    reorged = false;
    while (!reorged) {
      await tick(true);
      stopIfAborted(signal);
      let standing: Awaited<ReturnType<typeof standingOf>>;
      try {
        standing = await standingOf(client, receipt, !atLeast(reached, "safe"));
      } catch {
        continue;
      }
      if (standing === "reorged") {
        reorged = true;
        break;
      }
      // A tag that lags behind an earlier look never moves the state back. A look that comes late
      // may find the block already final: final is safe too, so every state passed is still told, in order.
      while (ORDER.indexOf(standing) > ORDER.indexOf(reached)) {
        reached = ORDER[ORDER.indexOf(reached) + 1];
        onProgress?.({ reached, hash, receipt });
      }
      if (atLeast(reached, until)) return { reached, receipt };
    }
  }
}
