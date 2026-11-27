import { Fragment, type ReactNode } from "react";
import type { Address } from "viem";

import { explorerUrl } from "../config";
import { clsx } from "../lib/clsx";
import { shortAddress } from "./format";

/**
 * An address, as every screen draws it: the one component for it. In mono, with its own capitals,
 * short unless `full`. Where the configuration names the chain's explorer it is a link to the
 * address's page there, so anyone can read the account without this site; the link opens a new tab
 * and sends no referrer. On a stand with no explorer it is plain text.
 *
 * An address is always this and nothing else: pressing it never does something of the app's own.
 * What the app can show about a hand (its signed record) opens from a word beside the address.
 *
 * Whatever shows an address goes through here: a name with its address (ui/Identity.tsx), an
 * address inside a sentence (`addrsIn` below), one among the exact values of a signed record
 * (ui/ShakeBack.tsx `Exact`, which asks for `grouped`).
 */
export function Addr({
  address,
  full = false,
  plain = false,
  inline = false,
  grouped = false,
  className,
}: {
  address: Address | string;
  full?: boolean;
  /** Text only, for an address that stands inside a button (a link cannot stand in one). */
  plain?: boolean;
  /** Inside a sentence: the address keeps the sentence's size, weight and colour, and only its letters are mono. */
  inline?: boolean;
  /**
   * The whole address in groups of four that stand a little apart and break only between groups,
   * so no line ends with one orphaned digit. What is copied is the address itself, with no spaces.
   */
  grouped?: boolean;
  className?: string;
}) {
  const whole = full || grouped;
  const text = grouped ? (
    hexGroups(address)
  ) : whole ? (
    address
  ) : (
    shortAddress(address)
  );
  const look = clsx(grouped ? "ah-back__exact ah-hex" : inline ? "ah-exact" : "ah-meta ah-meta--exact", className);
  const href = plain ? undefined : explorerUrl("address", address);
  if (!href) {
    return (
      <span className={look} title={whole ? undefined : address} data-value={grouped ? address : undefined}>
        {text}
      </span>
    );
  }
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={clsx(look, "ah-addr")} title={whole ? undefined : address} data-address={address} data-value={grouped ? address : undefined}>
      {text}
    </a>
  );
}

/** A hex value in groups of four that break only between groups (an address here, a hash in ui/ShakeBack.tsx). */
export function hexGroups(value: string): ReactNode {
  return (
    <>
      0x
      {value
        .slice(2)
        .match(/.{4}/g)!
        .map((group, index) => (
          <Fragment key={index}>
            <wbr />
            <span className="ah-hex__group">{group}</span>
          </Fragment>
        ))}
    </>
  );
}

/**
 * A sentence that names addresses, with `Addr` standing in the place of each. The sentence is
 * written as it always was (the catalogue's words with the address put in, short or whole); the
 * addresses it may name are handed over beside it, and wherever one stands in the text, in either
 * form, the address's own component stands instead. An address the sentence does not name changes
 * nothing. A function, not a second component: there is one drawing of an address.
 */
export function addrsIn(text: string, addresses: readonly (Address | string | undefined | null)[]): ReactNode {
  const forms = new Map<string, { address: string; full: boolean }>();
  for (const address of addresses) {
    if (!address) continue;
    forms.set(address, { address, full: true });
    forms.set(shortAddress(address), { address, full: false });
  }
  if (forms.size === 0) return text;
  // Longest first, so a whole address is never taken for a short one's start.
  const pattern = new RegExp(`(${[...forms.keys()].sort((a, b) => b.length - a.length).map((form) => form.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`);
  return text.split(pattern).map((part, index) => {
    const found = index % 2 === 1 ? forms.get(part) : undefined;
    return found ? <Addr key={index} address={found.address} full={found.full} inline /> : <Fragment key={index}>{part}</Fragment>;
  });
}
