import { CORE_ABI, SIGNAL, SIGNALS_ABI, TIP_ABI, readLogWindows } from "@ahand/sdk";
import { erc20Abi, getAbiItem, isAddress, isAddressEqual, zeroAddress, type AbiEvent, type Address, type Hex, type Log, type PublicClient } from "viem";

import type { Probe } from "../chain/finality";
import type { Intent, SendEffect } from "./send";

/**
 * Each money action's own effect on the chain, looked for when its transaction's fate is not
 * known: the nonce was used by another transaction (a speed-up, a cancel), or the wallet's answer
 * was lost before the page learnt the hash (`fateOf` in chain/finality.ts). Each probe reads the
 * logs from the block the send was asked at, window by window, and returns the hash of the
 * transaction that carried the effect. The windows are the SDK's (`readLogWindows`): they start
 * at the client's window (the chain's `logWindow`, else 2 000 blocks) and shrink when a node
 * refuses one for its range, so a send more than 200 blocks (40 s) old is still found on Base
 * Sepolia's public RPC. A probe remembers how far it has read for a send, so asking it again
 * (every tick, or after a failure partway through) goes on from there rather than from the send's
 * block. These are reads only: nothing here sends.
 */

const coreEvent = (name: "Raised" | "Funded" | "Extended" | "Thanked" | "Refunded" | "Withdrawn") => getAbiItem({ abi: CORE_ABI, name }) as AbiEvent;
const TRANSFER = getAbiItem({ abi: erc20Abi, name: "Transfer" }) as AbiEvent;
const APPROVAL = getAbiItem({ abi: erc20Abi, name: "Approval" }) as AbiEvent;

type Found = Log<bigint, number, false, AbiEvent, true>;

/**
 * Blocks a probe reads again below where it stopped: near the tip they could still be replaced
 * (a reorg), and a node behind the tip may have answered for them with nothing, so its memory never
 * skips them. 128 blocks is about 26 s on Base, more than the `lagBlocks` of chain/finality.ts.
 */
export const PROBE_REREAD = 128n;

/** Thrown out of a read once the effect is found, so the rest of the range is not read. */
const FOUND = Symbol("found");
/** Thrown out of a read when a match's own read failed: never taken for a node refusing the window's range. */
const MATCH_FAILED = Symbol("match failed");

/** Whether a log is the action's effect, asked with its window's other logs and the client. */
type Matches = (log: Found, logs: readonly Found[], client: PublicClient) => boolean | Promise<boolean>;

/**
 * A probe of one event: reads its logs from the send's block to the tip and returns the first
 * transaction whose log `matches`; a match's own read that fails fails the probe. It keeps, for
 * the send it was last asked about (its block and sender), the block it has read up to with
 * nothing found, less `PROBE_REREAD`, and the next call for the same send starts there. A window that fails leaves the memory at the last window read.
 */
export function probeOf(address: Address, event: AbiEvent, argsFor: (from: Address) => Record<string, unknown> | undefined, matches: Matches = () => true): Probe {
  let sent: string | undefined;
  let next = 0n;
  return async (client: PublicClient, { fromBlock, from, through }) => {
    const key = `${fromBlock}:${from.toLowerCase()}`;
    if (sent !== key) {
      sent = key;
      next = fromBlock;
    }
    const toBlock = await client.getBlockNumber({ cacheTime: 0 });
    if (through !== undefined && toBlock < through) throw new Error(`the node is at block ${toBlock}, behind ${through}`);
    const args = argsFor(from);
    let hit: Hex | undefined;
    let failure: { error: unknown } | undefined;
    try {
      await readLogWindows(client, { fromBlock: next, toBlock }, async (start, end) => {
        const logs = (await client.getLogs({ address, event, ...(args ? { args } : {}), fromBlock: start, toBlock: end, strict: true } as never)) as unknown as Found[];
        for (const log of logs) {
          let matched: boolean;
          try {
            matched = await matches(log, logs, client);
          } catch (error) {
            failure = { error };
            throw MATCH_FAILED;
          }
          if (matched) {
            hit = log.transactionHash;
            throw FOUND;
          }
        }
        if (end - PROBE_REREAD + 1n > next) next = end - PROBE_REREAD + 1n;
        return [];
      });
    } catch (error) {
      if (error === MATCH_FAILED) throw failure!.error;
      if (error !== FOUND) throw error;
    }
    return hit;
  };
}

const argsOf = (log: Found) => (log as unknown as { args: Record<string, unknown> }).args;

/** A `Raised` by this raiser with this root key and description. */
export function raisedProbe(core: Address, terms: { rootKey: Address; dataHash: Hex }): Probe {
  return probeOf(core, coreEvent("Raised"), (from) => ({ raiser: from }), (log) => {
    const args = argsOf(log);
    return isAddressEqual(args.rootKey as Address, terms.rootKey) && String(args.dataHash).toLowerCase() === terms.dataHash.toLowerCase();
  });
}

/** A `Funded` for this Hand (of this amount, when it is known). Only its raiser can fund it. */
export function fundedProbe(core: Address, handId: bigint, amount?: bigint): Probe {
  return probeOf(core, coreEvent("Funded"), () => ({ handId }), (log) => amount === undefined || argsOf(log).amount === amount);
}

/** An `Extended` for this Hand (to this expiry, when it is known). Only its raiser can extend it. */
export function extendedProbe(core: Address, handId: bigint, expiry?: number): Probe {
  return probeOf(core, coreEvent("Extended"), () => ({ handId }), (log) => expiry === undefined || Number(argsOf(log).expiry) === expiry);
}

/** Where money was sent and how much, kept with the intent of a withdraw or a transfer for the probe a reload builds (`withdrawnProbeOfIntent`, `transferredProbeOfIntent`). */
export function withdrawnEffect(to: Address, amount: bigint): SendEffect {
  return { to, amount: amount.toString() };
}

/**
 * A `Withdrawn` of this token for this payee, to this address: the send's own call. Of this very
 * amount, it is the send. Of more, it is not. Of less, it is the send only when Core could have
 * taken all that was left for it: a part that left before the send, whoever sent it, makes Core
 * take what remains, so the send's `Withdrawn` carries less than it asked and leaves nothing
 * waiting. Sent elsewhere, only the payee's own call can log it (Core refuses anyone else's with
 * `NotPayee`), so a smaller one is the clamped send. Sent to the payee, anyone may deliver any part
 * there, so a smaller one counts only when it emptied what waits: it is the last `Withdrawn` for
 * this token and payee in its block, and `pending` read at that block is 0. A stranger's smaller
 * delivery leaves the rest waiting and is never taken for this send. A stranger's delivery to the
 * payee of the same amount is the same effect and counts: the account is not part of the match,
 * since a user operation's bundle comes from the bundler, not the account. A `Withdrawn` says only
 * that its amount left Core: the rest may still wait, and what waits is read again from `pending`.
 * A read of `pending` that fails fails the probe, and the send is looked for again on the next tick.
 */
export function withdrawnProbe(core: Address, token: Address, payee: Address, sent: { to: Address; amount: bigint }): Probe {
  return probeOf(core, coreEvent("Withdrawn"), () => ({ token, payee }), async (log, logs, client) => {
    const args = argsOf(log);
    const amount = args.amount as bigint;
    if (!isAddressEqual(args.to as Address, sent.to) || amount > sent.amount) return false;
    if (amount === sent.amount || !isAddressEqual(sent.to, payee)) return true;
    if (logs.some((other) => other.blockNumber === log.blockNumber && other.logIndex > log.logIndex)) return false;
    const left = await client.readContract({ address: core, abi: CORE_ABI, functionName: "pending", args: [token, payee], blockNumber: log.blockNumber });
    return left === 0n;
  });
}

/**
 * The withdraw probe a reload builds from the kept intent's `effect` (`withdrawnEffect`): none when
 * the intent kept no destination and amount, so no stranger's `Withdrawn` settles it.
 */
export function withdrawnProbeOfIntent(core: Address, token: Address, payee: Address): (intent: Intent) => Probe | undefined {
  return (intent) => {
    const sent = sentWhere(intent);
    return sent && withdrawnProbe(core, token, payee, sent);
  };
}

/** The destination and the amount an intent kept (`withdrawnEffect`); undefined when it kept none. */
export function sentWhere(intent: Intent): { to: Address; amount: bigint } | undefined {
  const to = intent.effect?.to;
  const amount = intent.effect?.amount;
  if (!to || !isAddress(to) || !amount || !/^[0-9]+$/.test(amount)) return undefined;
  return { to, amount: BigInt(amount) };
}

/** A `Refunded` for this Hand: it closes once, whoever sent it. */
export function refundedProbe(core: Address, handId: bigint): Probe {
  return probeOf(core, coreEvent("Refunded"), () => ({ handId }));
}

/** A `Thanked` for this Hand: only its raiser can thank it, and it closes once. */
export function thankedProbe(core: Address, handId: bigint): Probe {
  return probeOf(core, coreEvent("Thanked"), () => ({ handId }));
}

/**
 * A `Tipped` by this account for this Hand on AHandTip, along this answer's route: anyone may tip,
 * so the sender is part of the match. Two answers may come by one route, so the Give named in the
 * same transaction has to be this one too. Where nothing moved to the giver Tip names none, and the
 * route alone says it.
 */
export function tippedProbe(tip: Address, handId: bigint, answer: { routeHash: Hex; giveHash: Hex }): Probe {
  return probeOf(tip, getAbiItem({ abi: TIP_ABI, name: "Tipped" }) as AbiEvent, (from) => ({ handId, tipper: from }), async (log, _logs, client) => {
    const { routeHash, tipper } = argsOf(log);
    if (String(routeHash).toLowerCase() !== answer.routeHash.toLowerCase()) return false;
    const event = getAbiItem({ abi: TIP_ABI, name: "GiverTipped" }) as AbiEvent;
    const paid = (await client.getLogs({ address: tip, event, args: { handId, tipper }, fromBlock: log.blockNumber, toBlock: log.blockNumber, strict: true } as never)) as unknown as Found[];
    const named = paid.filter((one) => one.transactionHash === log.transactionHash);
    return named.length === 0 || named.some((one) => String(argsOf(one).giveHash).toLowerCase() === answer.giveHash.toLowerCase());
  });
}

/**
 * This Hand's 🙏 (`mintThank`) or 🙌 (`mintGive`) in Signals, minted by this account: made from
 * nothing with the account as operator. The log does not name the Hand, so a match is one at whose
 * block Signals has this Hand's own minted: somebody recorded as having asked through it, or its 🙌
 * given. A read that fails fails the probe.
 */
export function mintedProbe(signals: Address, handId: bigint, mark: "thank" | "give" = "thank"): Probe {
  return probeOf(signals, getAbiItem({ abi: SIGNALS_ABI, name: "TransferSingle" }) as AbiEvent, (from) => ({ operator: from, from: zeroAddress }), async (log, _logs, client) => {
    if (argsOf(log).id !== SIGNAL[mark]) return false;
    const [asker, giveMinted] = await client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "minted", args: [handId], blockNumber: log.blockNumber });
    return mark === "thank" ? asker !== zeroAddress : giveMinted;
  });
}

/**
 * This Hand's ✋ (`mintRaise`) in Signals, recorded by this account: made from nothing with the
 * account as operator. The log does not name the Hand, so a match is one at whose block Signals
 * holds this Hand's ✋ as recorded. A read that fails fails the probe.
 */
export function raiseMintedProbe(signals: Address, handId: bigint): Probe {
  return probeOf(signals, getAbiItem({ abi: SIGNALS_ABI, name: "TransferSingle" }) as AbiEvent, (from) => ({ operator: from, from: zeroAddress }), async (log, _logs, client) => {
    if (argsOf(log).id !== SIGNAL.raise) return false;
    return client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "raiseMinted", args: [handId], blockNumber: log.blockNumber });
  });
}

/**
 * This account's 🤝 of this Hand (`mintShake`) in Signals, taken by the account itself: made from
 * nothing with the account as operator, and at that block Signals holds the Hand's 🤝 as taken by
 * it. A read that fails fails the probe.
 */
export function shakeMintedProbe(signals: Address, handId: bigint, account: Address): Probe {
  return probeOf(signals, getAbiItem({ abi: SIGNALS_ABI, name: "TransferSingle" }) as AbiEvent, (from) => ({ operator: from, from: zeroAddress }), async (log, _logs, client) => {
    if (argsOf(log).id !== SIGNAL.shake) return false;
    return client.readContract({ address: signals, abi: SIGNALS_ABI, functionName: "shakeMinted", args: [handId, account], blockNumber: log.blockNumber });
  });
}

/** A `Donated` for this Hand paid by `payer`: the Hand's other side may donate too. The payer is not indexed, so it is compared here. */
export function donatedProbe(signals: Address, handId: bigint, payer: Address): Probe {
  return probeOf(signals, getAbiItem({ abi: SIGNALS_ABI, name: "Donated" }) as AbiEvent, () => ({ handId }), (log) => isAddressEqual(argsOf(log).payer as Address, payer));
}

/** A token's `Transfer` of this amount from this account to this address: money taken out of it. */
export function transferredProbe(token: Address, to: Address, amount: bigint): Probe {
  return probeOf(token, TRANSFER, (from) => ({ from, to }), (log) => argsOf(log).value === amount);
}

/** The transfer probe a reload builds from the kept intent's `effect`; none when the intent kept no destination and amount. */
export function transferredProbeOfIntent(token: Address): (intent: Intent) => Probe | undefined {
  return (intent) => {
    const sent = sentWhere(intent);
    return sent && transferredProbe(token, sent.to, sent.amount);
  };
}

/** An `Approval` by this account for this spender: the permission step of a raise or a fund. */
export function approvalProbe(token: Address, spender: Address): Probe {
  return probeOf(token, APPROVAL, (from) => ({ owner: from, spender }));
}
