import { openAddress, readLogWindows, TIP_ABI } from "@ahand/sdk";
import { getAbiItem, isAddressEqual, type AbiEvent, type Address } from "viem";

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
 */
export type TipPlace = { kind: "shaker"; payee: Address } | { kind: "giver"; giveLink: string };

const SHAKER = getAbiItem({ abi: TIP_ABI, name: "ShakerTipped" }) as AbiEvent;
const GIVER = getAbiItem({ abi: TIP_ABI, name: "GiverTipped" }) as AbiEvent;

type Found = { args: Record<string, unknown> };

/** The sum of the tips to this place, read again on every block; undefined until read, or where no Tip stands. */
export function useTipsTo(hand: { chainId: number; core: string; handId: string }, place: TipPlace | undefined): bigint | undefined {
  const tip = config.tip;
  const canonical = config.cores.canonical;
  const here = tip && canonical && hand.chainId === config.chain.id && isAddressEqual(hand.core as Address, canonical);
  const key = here && place ? `${hand.handId}:${place.kind === "shaker" ? place.payee : place.giveLink}` : undefined;
  return useBlockRead(key, async (head) => {
    const client = clientOf(hand.chainId);
    const handId = BigInt(hand.handId);
    const range = { fromBlock: BigInt(config.deployment?.deployBlock ?? 0), toBlock: head.number };
    if (place!.kind === "shaker") {
      const payee = place!.payee;
      const logs = await readLogWindows(client, range, (fromBlock, toBlock) => client.getLogs({ address: tip!, event: SHAKER, args: { handId, payee }, fromBlock, toBlock, strict: true } as never) as unknown as Promise<Found[]>);
      return logs.reduce((sum, log) => sum + (log.args.amount as bigint), 0n);
    }
    const opened = await openAddress(place!.giveLink, GET_HAND, OPTIONS);
    const give = opened.signedGive?.give;
    if (!give) return 0n;
    const logs = await readLogWindows(client, range, (fromBlock, toBlock) => client.getLogs({ address: tip!, event: GIVER, args: { handId, signer: give.signer }, fromBlock, toBlock, strict: true } as never) as unknown as Promise<Found[]>);
    return logs.filter((log) => isAddressEqual(log.args.payee as Address, give.payee)).reduce((sum, log) => sum + (log.args.amount as bigint), 0n);
  }, hand.chainId).data;
}

/** The tips a row's place got, in the row's state: the tip's hand and the sum. Nothing while there are none. */
export function TipsLine({ hand, place }: { hand: { chainId: number; core: string; handId: string }; place: TipPlace | undefined }) {
  const lang = useLang();
  const read = useHand(hand.core as Address, BigInt(hand.handId), hand.chainId);
  const sum = useTipsTo(hand, place);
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
