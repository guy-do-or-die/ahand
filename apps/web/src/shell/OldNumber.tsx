import { useEffect, useState } from "react";

import { CANONICAL_CORE } from "../chain";
import { config } from "../config";
import { placeThere } from "../elsewhere";
import { t } from "../i18n";
import { arrivedAt, type Params, type Place } from "../router";
import { forHand, handKey } from "../store/db";
import { useOpened } from "../store/memory";
import { TID } from "../testids";

/**
 * Whether a place may be an old address: a number alone, as this site wrote it while it stood on the
 * other network (`elsewhere.oldHands`). It names this network's Hand of the same number now. A link
 * names its network itself, so this is asked only of an address that came without one, and only of
 * the one this page was opened at: what the app itself leads to is this network's.
 */
export function isOldNumber(place: Pick<Place, "path">, params: Params, arrived: Pick<Place, "path">, linkBefore: string | undefined, site: { chain: number; oldHands?: number }): boolean {
  if (site.oldHands === undefined || params.hand === undefined || params.core !== undefined || params.chain !== String(site.chain)) return false;
  if (place.path !== arrived.path || (linkBefore !== undefined && linkBefore.replace(/^https?:\/\/[^/]+/, "").split("?")[0] === place.path)) return false;
  const number = BigInt(params.hand);
  return number > 0n && number <= BigInt(site.oldHands);
}

/**
 * One line over the screen: the Hand an old number named, and where it is. Never for a Hand this
 * device keeps. The Hand view draws it only once the network answered and the address turned out not
 * to carry this Hand's own words: with them it is this network's for certain.
 */
export function OldNumber({ place, params }: { place: Place; params: Params }) {
  const opened = useOpened();
  const other = config.elsewhere;
  const old = isOldNumber(place, params, arrivedAt(), opened?.before, { chain: config.chain.id, ...(other?.oldHands === undefined ? {} : { oldHands: other.oldHands }) });
  const key = old && CANONICAL_CORE ? handKey(config.chain.id, CANONICAL_CORE, params.hand!) : undefined;
  const [strange, setStrange] = useState<string>();
  useEffect(() => {
    if (!key) return;
    let live = true;
    forHand("hands", key).then(
      (records) => live && records.length === 0 && setStrange(key),
      () => live && setStrange(key),
    );
    return () => {
      live = false;
    };
  }, [key]);
  if (!other || !key || strange !== key) return null;
  return (
    <p className="ah-label m-0 px-6 pt-4 text-center" data-testid={TID.shell.oldNumber}>
      <a href={placeThere(other, other.chainId, place.path + place.search)} className="underline underline-offset-4">
        {t("common.oldNumber", { id: params.hand!, site: new URL(other.site).host })}
      </a>
    </p>
  );
}
