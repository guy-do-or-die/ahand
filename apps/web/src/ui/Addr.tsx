import type { Address } from "viem";

import { explorerUrl } from "../config";
import { clsx } from "../lib/clsx";
import { shortAddress } from "./format";

/**
 * An address as every screen draws it: in mono, with its own capitals, short unless `full`. Where
 * the configuration names the chain's explorer it is a link to the address's page there, so anyone
 * can read the account without this site; the link opens a new tab and sends no referrer. On a
 * stand with no explorer it is plain text.
 *
 * An address is always this and nothing else: pressing it never does something of the app's own.
 * What the app can show about a hand (its signed record) opens from a word beside the address.
 */
export function Addr({
  address,
  full = false,
  plain = false,
  className,
}: {
  address: Address | string;
  full?: boolean;
  /** Text only, for an address that stands inside a button (a link cannot stand in one). */
  plain?: boolean;
  className?: string;
}) {
  const text = full ? address : shortAddress(address);
  const href = plain ? undefined : explorerUrl("address", address);
  if (!href) {
    return (
      <span className={clsx("ah-meta ah-meta--exact", className)} title={full ? undefined : address}>
        {text}
      </span>
    );
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={clsx("ah-meta ah-meta--exact ah-addr", className)} title={full ? undefined : address} data-address={address}>
      {text}
    </a>
  );
}
