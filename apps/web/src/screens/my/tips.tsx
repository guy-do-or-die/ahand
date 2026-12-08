import { findBlockAt, openAddress, readHand, readLogWindows, TIP_ABI } from "@ahand/sdk";
import { getAbiItem, isAddressEqual, type AbiEvent, type Address, type PublicClient } from "viem";

import { clientOf, useBlockRead, useHand } from "../../chain";
import { config } from "../../config";
import { t, useLang } from "../../i18n";
import { TID } from "../../testids";
import { Emoji, gestureEmoji, money } from "../../ui";
import { isListed, useDecimals } from "../hand/useHeld";
import { GET_HAND, OPTIONS } from "./place";

/**
 * What tips reached this device's place on a Hand (AHandTip): read from Tip's own events, so a
 * tip shows wherever the place is listed. A shaker is found by its payee on the Hand
 * (`ShakerTipped` names it); a giver by the signer of its Give and the payee it named
 * (`GiverTipped` names the signer, and the payee in its data). Each tip is one log; the sum is shown.
 *
 * Scans start at the Hand's `openedAt` block (never from `deployBlock`) and advance an
 * incremental cursor so each block poll only reads new blocks.
 */
export type TipPlace = { kind: "shaker"; payee: Address } | { kind: "giver"; giveLink: string };

export interface TipCursor {
  openedBlock: bigint;
  scannedTo: bigint;
  sum: bigint;
  give?: { signer: Address; payee: Address };
}

const SHAKER = getAbiItem({ abi: TIP_ABI, name: "ShakerTipped" }) as AbiEvent;
const GIVER = getAbiItem({ abi: TIP_ABI, name: "GiverTipped" }) as AbiEvent;

type Found = { args: Record<string, unknown> };

const tipCursors = new Map<string, TipCursor>();

export function clearTipCursors(): void {
  tipCursors.clear();
}

export async function readTipsTo(
  client: PublicClient,
  tip: Address,
  hand: { chainId: number; core: string; handId: string },
  place: TipPlace,
  headNumber: bigint,
  options: {
    deployBlock?: bigint;
    openedAt?: number;
    cursors?: Map<string, TipCursor>;
    getHand?: Parameters<typeof openAddress>[1];
  } = {},
): Promise<bigint> {
  const map = options.cursors ?? tipCursors;
  const placeKey = place.kind === "shaker" ? place.payee.toLowerCase() : place.giveLink;
  const cursorKey = `${hand.chainId}:${hand.core.toLowerCase()}:${hand.handId}:${placeKey}`;
  let cursor = map.get(cursorKey);

  if (cursor) {
    if (headNumber === cursor.scannedTo) return cursor.sum;
    if (headNumber < cursor.scannedTo) {
      map.delete(cursorKey);
      cursor = undefined;
    }
  }

  const handId = BigInt(hand.handId);
  const core = hand.core as Address;
  const minBlock = options.deployBlock ?? 0n;

  let openedBlock: bigint;
  let fromBlock: bigint;
  let baseSum: bigint;
  let give = cursor?.give;

  if (cursor) {
    openedBlock = cursor.openedBlock;
    fromBlock = cursor.scannedTo + 1n;
    baseSum = cursor.sum;
  } else {
    const openedAt = options.openedAt ?? (await readHand(client, core, handId)).coreHand.openedAt;
    if (openedAt === 0) return 0n;
    let found: bigint;
    try {
      found = await findBlockAt(client, openedAt);
    } catch (error) {
      if (error instanceof RangeError) return 0n;
      throw error;
    }
    openedBlock = found > minBlock ? found : minBlock;
    if (openedBlock > headNumber) return 0n;
    fromBlock = openedBlock;
    baseSum = 0n;
  }

  let delta = 0n;
  if (place.kind === "shaker") {
    const payee = place.payee;
    const logs = await readLogWindows(
      client,
      { fromBlock, toBlock: headNumber },
      (from, to) => client.getLogs({ address: tip, event: SHAKER, args: { handId, payee }, fromBlock: from, toBlock: to, strict: true } as never) as unknown as Promise<Found[]>,
    );
    delta = logs.reduce((sum, log) => sum + (log.args.amount as bigint), 0n);
  } else {
    if (!give) {
      const opened = await openAddress(place.giveLink, options.getHand ?? GET_HAND, OPTIONS);
      const parsed = opened.signedGive?.give;
      if (!parsed) return 0n;
      give = { signer: parsed.signer, payee: parsed.payee };
    }
    const logs = await readLogWindows(
      client,
      { fromBlock, toBlock: headNumber },
      (from, to) => client.getLogs({ address: tip, event: GIVER, args: { handId, signer: give!.signer }, fromBlock: from, toBlock: to, strict: true } as never) as unknown as Promise<Found[]>,
    );
    delta = logs.filter((log) => isAddressEqual(log.args.payee as Address, give!.payee)).reduce((sum, log) => sum + (log.args.amount as bigint), 0n);
  }

  const sum = baseSum + delta;
  map.set(cursorKey, { openedBlock, scannedTo: headNumber, sum, ...(give ? { give } : {}) });
  return sum;
}

/** The sum of the tips to this place, read incrementally on new blocks; undefined until read, or where no Tip stands. */
export function useTipsTo(hand: { chainId: number; core: string; handId: string }, place: TipPlace | undefined, openedAt?: number): bigint | undefined {
  const tip = config.tip;
  const canonical = config.cores.canonical;
  const here = tip && canonical && hand.chainId === config.chain.id && isAddressEqual(hand.core as Address, canonical);
  const key = here && place ? `${hand.handId}:${place.kind === "shaker" ? place.payee : place.giveLink}` : undefined;
  return useBlockRead(
    key,
    (head) =>
      readTipsTo(clientOf(hand.chainId), tip!, hand, place!, head.number, {
        deployBlock: BigInt(config.deployment?.deployBlock ?? 0),
        ...(openedAt !== undefined ? { openedAt } : {}),
      }),
    hand.chainId,
  ).data;
}

/** The tips a row's place got, in the row's state: the tip's hand and the sum. Nothing while there are none. */
export function TipsLine({ hand, place }: { hand: { chainId: number; core: string; handId: string }; place: TipPlace | undefined }) {
  const lang = useLang();
  const read = useHand(hand.core as Address, BigInt(hand.handId), hand.chainId);
  const sum = useTipsTo(hand, place, read.data?.coreHand.openedAt);
  const token = read.data?.coreHand.token;
  const decimals = useDecimals(token, hand.chainId);
  if (!sum || !token || decimals === undefined) return null;
  const amount = money(sum, decimals, lang, { listed: isListed(token) });
  return (
    <span data-testid={TID.my.tipped} data-value={sum.toString()} aria-label={t("my.tipped", { amount })}>
      <Emoji>{gestureEmoji("tip")}</Emoji> {amount}
    </span>
  );
}
