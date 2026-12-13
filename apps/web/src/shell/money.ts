import type { Call } from "@ahand/sdk";
import { encodeFunctionData, erc20Abi, type Address } from "viem";

import type { AddMoneyOutcome, SendResult } from "../wallet";

/**
 * What the viewer's sheet does with the money at their address (shell/PersonMoney.tsx), kept apart
 * from the drawing so it is tested without a browser.
 *
 * "Take out" is a plain transfer of the token from the viewer's own account, not a call to Core:
 * Core holds nothing of a person between hands, so their money is at their address and moves as
 * any token moves.
 */

/** The token's `transfer(to, amount)` from the connected account. */
export function transferCall(token: Address, to: Address, amount: bigint): Call {
  return { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] }) };
}

/** The sentence a failed "Take out" ends with: one of the app's common lines, or the sheet's own. */
export type OutFailure =
  | "common.error.refused"
  | "common.error.offline"
  | "common.error.shortEth"
  | "common.error.shortGas"
  | "common.send.unknown"
  | "common.send.dropped"
  | "common.error.wrongNetwork"
  | "common.person.money.out.refused"
  | "common.person.money.out.failed";

export function outFailureOf(result: Exclude<SendResult, { ok: true }>): OutFailure | undefined {
  switch (result.reason) {
    case "stopped":
      // The sheet was closed or a new send began: nothing to say on a sheet that is gone.
      return undefined;
    case "rejected":
      return "common.error.refused";
    case "offline":
      return "common.error.offline";
    case "short-eth":
      return "common.error.shortEth";
    case "short-gas":
      return "common.error.shortGas";
    case "unknown":
      return "common.send.unknown";
    case "dropped":
      return "common.send.dropped";
    case "wrong-network":
      return "common.error.wrongNetwork";
    case "refused":
    case "failed-check":
    case "reverted":
      // The token itself said no (a blocked address, a paused token): nothing moved.
      return "common.person.money.out.refused";
    default:
      return "common.person.money.out.failed";
  }
}

/** What the card window's end says under its button; nothing when the person closed it. */
export function cardLineOf(outcome: AddMoneyOutcome): "common.person.money.card.done" | "common.person.money.card.failed" | undefined {
  if (outcome === "submitted" || outcome === "confirmed") return "common.person.money.card.done";
  if (outcome === "failed") return "common.person.money.card.failed";
  return undefined;
}
