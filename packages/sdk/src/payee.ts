import type { Address } from "viem";

/**
 * What is wrong with an address as a payee of this Hand, if anything.
 *
 * - `zero`: the zero address; Core refuses it (`ZeroPayee`), and money sent there is gone.
 * - `core`: Core's own address; money paid to it is locked in Core for good.
 * - `tip`, `signals`: AHandTip's or AHandSignals' address, when the context names them; Core pays
 *   them, and neither can send it on, so it stays there for good. A tip on a route that pays
 *   Signals leaves that share in Signals too (Tip keeps back only its own, Core's and the
 *   tipper's).
 * - `raiser`: the person who asked; allowed by Core, but paying the raiser back is rarely meant.
 * - `token`: the token's own contract; allowed by Core, but most tokens keep what is sent to them.
 *
 * `zero`, `core`, `tip` and `signals` are refusals; `raiser` and `token` are flags the screen shows
 * and lets through. Comparison ignores letter case, so a checksummed and a lower-case address are
 * the same address.
 */
export type PayeeProblem = "ok" | "zero" | "core" | "tip" | "signals" | "raiser" | "token";

/** What a payee is judged against: this Hand's Core, raiser and token, and the deployment's Tip and Signals if it has them. */
export interface PayeeContext {
  core: Address;
  raiser: Address;
  token: Address;
  tip?: Address | undefined;
  signals?: Address | undefined;
}

const ZERO = "0x0000000000000000000000000000000000000000";

/** Judges an address as a payee of a Hand, before anyone signs it into a Shake or a Give. */
export function payeeProblem(payee: Address, ctx: PayeeContext): PayeeProblem {
  const at = payee.toLowerCase();
  if (at === ZERO) return "zero";
  if (at === ctx.core.toLowerCase()) return "core";
  if (ctx.tip !== undefined && at === ctx.tip.toLowerCase()) return "tip";
  if (ctx.signals !== undefined && at === ctx.signals.toLowerCase()) return "signals";
  if (at === ctx.raiser.toLowerCase()) return "raiser";
  if (at === ctx.token.toLowerCase()) return "token";
  return "ok";
}

/** Whether Core or common sense forbids paying this address at all (as opposed to a flag). */
export function payeeRefused(problem: PayeeProblem): problem is "zero" | "core" | "tip" | "signals" {
  return problem === "zero" || problem === "core" || problem === "tip" || problem === "signals";
}

/** A Shake on the route that names the raiser's own address (Core allows it; the app flags it). */
export interface RaiserShake {
  /** The Shake's position on the route. */
  position: number;
  /** Whether the Shake pays the raiser, hands the link to a key at the raiser's address, or both. */
  as: "payee" | "key" | "payee and key";
}

/**
 * The Shakes whose payee or next key is the raiser's address. Core takes both;
 * a share paid back to the raiser, or a link handed to the raiser's own address, is rarely what the
 * shakers meant, so the screen shows each one. A payee counts only where the Shake kept a share.
 */
export function raiserShakes(raiser: Address, signedShakes: readonly { shake: { nextKey: Address; payee: Address; claimBps: number; nextClaimBps: number } }[]): RaiserShake[] {
  const at = raiser.toLowerCase();
  const shakes: RaiserShake[] = [];
  signedShakes.forEach(({ shake }, position) => {
    const pays = shake.nextClaimBps < shake.claimBps && shake.payee.toLowerCase() === at;
    const holds = shake.nextKey.toLowerCase() === at;
    if (pays || holds) shakes.push({ position, as: pays && holds ? "payee and key" : pays ? "payee" : "key" });
  });
  return shakes;
}
