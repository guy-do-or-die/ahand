import type { Address } from "viem";

/**
 * Who a Shake or an answer names (ui/PayeePicker.tsx): what a person chose, and how a Give would
 * then be confirmed. The kit only describes the choice; the screen does the signing.
 *
 * - `account`: the connected account receives; for a Give it also confirms, on its own screen.
 * - `one-time`: a pasted address receives; for a Give the screen makes a one-time key, uses it
 *   once and drops it. `keep` says the person asked for that key as a file.
 */
export type GiveSigning =
  | { kind: "account"; address: Address }
  | { kind: "one-time"; keep: boolean };

export interface PayeeChoice {
  choice: "account" | "address";
  payee: Address;
  signing: GiveSigning;
  /** The payee is the raiser's or the token's own address: allowed, and the person was asked. */
  flagged?: "raiser" | "token";
  /** The person pressed for this choice themselves, rather than the screen starting on it. */
  chosen?: true;
}

/** What the picker reports: a payeeChoice, "none" where nobody may be named, or undefined while the choice is not complete. */
export type Picked = PayeeChoice | "none" | undefined;
