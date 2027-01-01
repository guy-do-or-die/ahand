import { openAddress, type OpenedAddress } from "@ahand/sdk";
import { useEffect, useState } from "react";
import type { Address } from "viem";

import type { Mode } from "../../store/db";
import { TID } from "../../testids";
import { ReceiptTable } from "../../ui";
import { receiptPeople, thankedRoute } from "../../ui/receipt-people";
import { useReceipt } from "../hand/Closed";
import { useRouteHands } from "../hand/useHeld";
import { GET_HAND, OPTIONS } from "./place";

/**
 * Who got what, on the raiser's own page of a thanked Hand: Core's events in the block of the
 * thank, as on the Hand's own page. The people on the route are named from the answer this device
 * keeps (`giveLinks`), the one whose Shakes are those Core logged; on a device without it the rows
 * say only what each did.
 */
export function ThankedReceipt({ core, handId, closedAt, decimals, listed, giveLinks, mode }: { core: Address; handId: bigint; closedAt: number; decimals: number; listed: boolean; giveLinks: readonly string[]; mode?: Mode }) {
  const receipt = useReceipt(core, handId, closedAt);
  const rows = receipt.status === "read" ? receipt.rows : undefined;
  const [opened, setOpened] = useState<OpenedAddress>();
  const links = giveLinks.join("\n");
  useEffect(() => {
    if (!rows) return;
    let live = true;
    void (async () => {
      for (const link of links.split("\n").filter((text) => text.includes("#"))) {
        const answer = await openAddress(link.trim(), GET_HAND, OPTIONS).catch(() => undefined);
        if (!live) return;
        if (answer?.hand.handId === handId && thankedRoute(rows, answer.signedShakes)) return setOpened(answer);
      }
    })();
    return () => {
      live = false;
    };
  }, [rows, links, handId]);
  const hands = useRouteHands(opened, mode);
  // Nothing is said of it before it comes, and the footer waits for it below the window (shell/Shell.tsx).
  if (!rows) return receipt.status === "reading" ? <span hidden data-holds="" /> : null;
  return (
    <div className="mt-4" data-testid={TID.my.receipt}>
      <ReceiptTable rows={rows} {...(opened ? { people: receiptPeople(rows, opened.signedShakes, hands) } : {})} decimals={decimals} listed={listed} />
    </div>
  );
}
