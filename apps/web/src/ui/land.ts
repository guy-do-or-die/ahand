import type { Address } from "viem";

/**
 * "Where the money lands": what a person chose, and how a Give would then be
 * confirmed. The kit only describes the choice; the screen does the signing.
 *
 * - `account`: the connected account receives; for a Give it also confirms, on its own screen.
 * - `one-time`: a pasted address receives; for a Give the screen makes a one-time key, uses it
 *   once and drops it. `keep` says the person asked for that key as a file.
 */
export type GiveSigning =
  | { kind: "account"; address: Address }
  | { kind: "one-time"; keep: boolean };

export interface Landing {
  choice: "account" | "address";
  payee: Address;
  signing: GiveSigning;
  /** The payee is the asker's or the token's own address: allowed, and the person was asked. */
  flagged?: "raiser" | "token";
}
