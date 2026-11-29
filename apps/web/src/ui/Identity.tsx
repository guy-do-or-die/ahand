import type { Address } from "viem";

import { clsx } from "../lib/clsx";
import { useLens } from "./ambient";
import { Addr } from "./Addr";
import { useWords } from "./words";

export interface IdentityProps {
  address: Address;
  /**
   * A name for the address, only when the caller has proved it: an ENS name that resolves to
   * this address and back. The kit resolves nothing itself.
   */
  name?: string;
  /** The whole address on its own line instead of the short form. */
  full?: boolean;
  /**
   * The viewer's own account, or one they are about to pick. It is not proof about someone else:
   * it is how a person knows which account they use, so it stands in both views.
   */
  own?: boolean;
  /** Text only: for an identity that stands inside a button, where a link cannot. */
  plain?: boolean;
  className?: string;
}

/**
 * An address as it stands on screen: in mono, because it is exact data, with its own capitals,
 * and a link to the chain's explorer where there is one (ui/Addr.tsx).
 * A proved name stands before it in the human voice; the address is never replaced by a name.
 *
 * The short form is proof of who someone is, so the calm view (lens off) says the proved name,
 * or "someone", in its place. The whole address (`full`) is what a person checks before money
 * lands there, and the viewer's own account (`own`) is how they know which one they use, so both
 * stand in both views.
 */
export function Identity({ address, name, full = false, own = false, plain = false, className }: IdentityProps) {
  const lens = useLens();
  const words = useWords();
  if (!full && !own && !lens) return <span className={clsx("ah-label", className)}>{name ?? words.routeProofs.someone}</span>;
  return (
    <span className={clsx("inline-flex max-w-full flex-wrap items-baseline gap-x-[6px]", className)}>
      {name ? <span className="ah-label">{name}</span> : null}
      <Addr address={address} full={full} plain={plain} />
    </span>
  );
}
