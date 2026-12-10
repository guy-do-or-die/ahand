import { castLine, refundCall } from "@ahand/sdk";
import { messageIdOf } from "@ahand/sdk/app";
import { useMemo, useState } from "react";
import type { Address } from "viem";

import { useChainStatus, useCost } from "../../chain";
import { config } from "../../config";
import { currentLang, t } from "../../i18n";
import { chainName } from "../../i18n/common/chain";
import { handKey } from "../../store/db";
import { TID } from "../../testids";
import { Carried, CostLine, costMoney, ethText, Disclose, ErrorBand, Mark, Proof, ActButton, TxRail, WindowWhy } from "../../ui";
import { ConnectSheet, ownWindow, pressedNow, refundedProbe, useKeptSend, useWallet, type SendResult } from "../../wallet";
import { OnExplorer } from "../../shell/OnExplorer";
import { pathFor } from "../waiting/logic";
import { refundOutcome } from "./refunded";

/**
 * After the end, still open: "Time's up. Anyone can send the reward back to the
 * raiser now." Core's `refund` passes from the second the Hand ends, for any caller, and always
 * pays the raiser. Any account can press it (with nobody in, the button itself opens the way in
 * and sends nothing); the call is tried against the network
 * first, so a refusal arrives as its sentence and nothing is sent. Whether the Hand is past its
 * end is the network's clock (the caller decides from `stateAt(useNow())`), never this device's.
 *
 * The send is one kept intent (`useKeptSend`): after a reload it is followed again, its button
 * held, and a lost answer is settled by the account's nonce and the Hand's `Refunded`; it is never
 * offered a second time while the first may still land.
 */
export function Refund({ core, handId, funded, raiser }: { core: Address; handId: bigint; funded: boolean; raiser: Address }) {
  const wallet = useWallet();
  const { offline, stale } = useChainStatus();
  const [result, setResult] = useState<SendResult>();
  // The way in, opened by the button itself when nobody is in.
  const [asking, setAsking] = useState(false);
  const probe = useMemo(() => refundedProbe(core, handId), [core, handId]);
  const kept = useKeptSend(`refund:${handKey(config.chain.id, core, handId)}`, { refund: probe }, (resumed) => {
    if (resumed.ok || resumed.reason !== "stopped") setResult(resumed);
  });
  const tx = kept.tx;
  const call = useMemo(() => refundCall(core, handId), [core, handId]);
  const ready = wallet.status === "connected" && wallet.canSend && wallet.address !== undefined;
  const busy = kept.holding || (tx.state.phase !== "idle" && tx.state.phase !== "done" && tx.state.phase !== "failed");
  const cost = useCost(ready && !busy ? [call] : undefined, wallet.address);
  const outcome = result?.ok ? refundOutcome(result.receipt.logs, core, handId) : undefined;

  async function go() {
    if (busy) return;
    setResult(undefined);
    const sent = await kept.send([call], { steps: [{ action: "refund", probe }] });
    if (sent.ok || sent.reason !== "stopped") setResult(sent);
  }

  return (
    <div className="flex flex-col gap-4" data-testid={TID.hand.expired}>
      {result?.ok ? (
        <p className="m-0 flex flex-wrap items-center gap-2 font-bold" data-testid={TID.hand.refunded} data-value={outcome}>
          {/* "Went back" only for a Paid: a Pending reward is in Core still, for the raiser to take from /waiting. */}
          {outcome === "pending" ? (
            <>
              {t("hand.refund.pending")}{" "}
              <a href={pathFor(raiser)} className="underline underline-offset-4">
                {t("hand.refund.pending.where")}
              </a>
            </>
          ) : (
            t(funded && outcome === "paid" ? "hand.refund.done" : "hand.refund.doneNoReward")
          )}
          <Mark kind="chain" source={<span className="ah-meta ah-meta--exact">{`block ${result.receipt.blockNumber} · tx ${result.receipt.transactionHash}`}</span>} />
          <Proof>
            <OnExplorer tx={result.receipt.transactionHash} />
          </Proof>
        </p>
      ) : (
        <>
          {kept.unknown ? (
            <p className="ah-note m-0" role="status" data-testid={TID.hand.refundInFlight} data-value="unknown">
              {t("common.send.unknown")}
            </p>
          ) : kept.resumed && busy ? (
            <p className="ah-note m-0" role="status" data-testid={TID.hand.refundInFlight} data-value="resumed">
              {t("common.send.inFlight")}
            </p>
          ) : null}
          {wallet.status === "connected" && !wallet.canSend ? <p className="ah-label m-0">{t("hand.refund.cannot")}</p> : null}
          {/* One button, named by what it does. With nobody in, its press opens the way in and
              sends nothing; the card above already says that anyone may do this and where the
              reward goes. */}
          <ActButton hold={wallet.status === "connected"} data-testid={TID.hand.refund} disabled={busy || (wallet.status === "connected" && !ready)} onClick={() => (wallet.status === "connected" ? void go() : setAsking(true))}>
            {t(funded ? "hand.refund.title" : "hand.refund.title.noReward")}
          </ActButton>
          {asking && wallet.status !== "connected" ? <ConnectSheet onClose={() => setAsking(false)} /> : null}
          {ready && cost.status === "checking" ? <p className="ah-meta m-0">{t("hand.refund.checking")}</p> : null}
          {ready && cost.status === "ok" ? <CostLine cost={cost.cost} prices={config.prices} gas={cost.gas} {...(cost.usdc ? { usdc: cost.usdc } : {})} /> : null}
          {ready && cost.status === "refused" ? <ErrorBand what={t(messageIdOf(cost.refusal))} code={`CORE · ${cost.refusal.name}`} /> : null}
          {ready && cost.status === "offline" ? <ErrorBand what={t("common.error.offline")} /> : null}
        </>
      )}
      {/* Over the page while a send pressed here is carried out, in the page once it has ended. */}
      {tx.state.reached || pressedNow(kept) ? (
        <Carried busy={pressedNow(kept)} label={t(funded ? "hand.refund.working" : "hand.refund.working.noReward")} testId={TID.hand.refundBusy}>
          {ownWindow(wallet) && tx.state.phase === "asking" ? <WindowWhy>{t(funded ? "hand.refund.why" : "hand.refund.why.noReward")}</WindowWhy> : null}
          {tx.state.reached ? (
            <div data-testid={TID.hand.refundRail} data-value={tx.state.reached} data-phase={tx.state.phase}>
              <div data-testid={TID.kit.txRail} data-value={tx.state.reached}>
                <TxRail reached={tx.state.reached} local={!config.chain.hasL1} offline={(offline || stale) && tx.state.phase === "watching"} unseen={tx.state.unseen === true && tx.state.phase === "watching"} />
              </div>
            </div>
          ) : null}
        </Carried>
      ) : null}
      {result && !result.ok ? <ErrorBand what={failureSentence(result)} {...(result.reason === "refused" ? { code: `CORE · ${result.refusal.name}` } : {})} /> : null}
      <Disclose label={t("common.footer.withoutUs")}>
        <span className="ah-meta ah-meta--exact break-all">{castLine(call, { rpc: "$RPC" })}</span>
        <span className="ah-meta ah-meta--exact break-all">{`refund(${handId}) · to ${core} · data ${call.data}`}</span>
      </Disclose>
    </div>
  );
}

/** What a failed send says: Core's own sentence for a refusal, then what was not lost. */
function failureSentence(result: Exclude<SendResult, { ok: true }>): string {
  switch (result.reason) {
    case "refused":
      return t(messageIdOf(result.refusal));
    case "reverted":
      return result.refusal ? t(messageIdOf(result.refusal)) : t("common.error.unknown");
    case "rejected":
      return t("common.error.refused");
    case "short-gas":
      return t("common.error.shortGas", { extra: costMoney(result.gas, 6, currentLang()) });
    case "short-eth":
      return t("common.error.shortEth", { extra: ethText(result.need - result.have, currentLang()) });
    case "offline":
      return t("common.error.offline");
    case "cannot-send":
      return t("hand.refund.cannot");
    case "dropped":
      return t("common.send.dropped");
    case "unknown":
      return t("common.send.unknown");
    case "wrong-network":
      return t("common.error.wrongNetwork", { network: chainName(config.chain) });
    default:
      return t("common.error.unknown");
  }
}
