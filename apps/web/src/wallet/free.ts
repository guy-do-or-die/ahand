import { useEffect, useState } from "react";

import { config } from "../config";
import { connectedKeptByPrivy } from "./state";

/**
 * Whether aHand pays the gas now, asked of the site's sponsor server (docs/sponsor.md) by a screen
 * that would send something it pays for. A server that has no key, has spent its day or does not answer
 * says no, and the screen then speaks of the cost as it does anywhere else.
 */
const KEPT_MS = 60_000;
let last: Promise<boolean> | undefined;

function sponsorOpen(): Promise<boolean> {
  if (!last) {
    last = fetch("/api/sponsor", { credentials: "omit", cache: "no-store" })
      .then(async (answer) => answer.ok && ((await answer.json()) as { open?: unknown }).open === true)
      .catch(() => false);
    setTimeout(() => (last = undefined), KEPT_MS);
  }
  return last;
}

/** The same, asked at the press: the account may have come in by that very press, after the screen last read it. */
export async function freeNow(): Promise<boolean> {
  return config.sponsor === true && (await connectedKeptByPrivy().catch(() => false)) && sponsorOpen();
}

/** `asked`: the screen has something aHand could pay for, and an account that can take it. */
export function useFree(asked: boolean): boolean {
  const ask = asked && config.sponsor === true;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    void sponsorOpen().then((answer) => {
      if (live) setOpen(answer);
    });
    return () => {
      live = false;
    };
  }, [ask]);
  return ask && open;
}
