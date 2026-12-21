import { messageIdOf } from "@ahand/sdk/app";

import { config } from "../config";
import { currentLang, t } from "../i18n";
import { chainName } from "../i18n/common/chain";
import { costMoney, ethText } from "../ui";
import type { SendResult } from "../wallet";

/**
 * Why a send did not go, as one sentence and, for the lens, its exact name: Core's for a refusal,
 * Signals' or a token's own when one of them refused, the wallet's own code and message when it was
 * the wallet that failed (wallet/said.ts). Undefined when it went, or when the screen only stopped
 * following. Where the first of two steps went and the second did not, that is what is said:
 * "Nothing was sent" would be untrue. `own`: a screen's own sentence for a reason it can say more
 * about.
 */
export function sendFailure(result: SendResult, own: Partial<Record<Exclude<SendResult, { ok: true }>["reason"], string>> = {}): { what: string; code?: string } | undefined {
  if (result.ok) return result.step < result.of - 1 ? { what: t("common.send.firstStep") } : undefined;
  const failure = common(result);
  const what = own[result.reason];
  return failure && what ? { ...failure, what } : failure;
}

/** The reasons whose own sentence is true whatever went before them. */
const TELLS_ITSELF = new Set(["stopped", "unknown", "dropped", "refused", "reverted"]);

function common(result: Exclude<SendResult, { ok: true }>): { what: string; code?: string } | undefined {
  const said = result.said ? { code: result.said } : {};
  if (result.step > 0 && result.sent.length > 0 && !TELLS_ITSELF.has(result.reason)) return { what: t("common.send.firstStep"), code: result.reason === "failed-check" ? result.message : result.reason.toUpperCase(), ...said };
  switch (result.reason) {
    case "stopped":
      return undefined;
    case "dropped":
      return { what: t("common.send.dropped"), code: "DROPPED" };
    case "unknown":
      return { what: t("common.send.unknown"), code: "UNKNOWN", ...said };
    case "wrong-network":
      return { what: t("common.error.wrongNetwork", { network: chainName(config.chain) }), ...said };
    case "refused":
      return { what: t(messageIdOf(result.refusal)), code: result.refusal.name };
    case "reverted":
      return { what: result.refusal ? t(messageIdOf(result.refusal)) : t("common.send.reverted"), code: result.refusal?.name ?? result.named ?? "REVERTED" };
    case "failed-check":
      // What refused it names its reason: Signals' own error, or a token's message.
      return { what: t("common.error.unknown"), code: result.message };
    case "rejected":
      return { what: t("common.error.refused"), ...said };
    case "short-gas":
      return { what: t("common.error.shortGas", { extra: costMoney(result.gas, 6, currentLang()) }) };
    case "not-free":
      return { what: t("common.error.notFree"), code: result.message };
    case "short-eth":
      return { what: t("common.error.shortEth", { extra: ethText(result.need - result.have, currentLang()) }) };
    case "offline":
      return { what: t("common.error.offline") };
    default:
      return { what: t("common.error.unknown"), code: result.reason.toUpperCase(), ...said };
  }
}
