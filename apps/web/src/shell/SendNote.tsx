import { t } from "../i18n";
import { TID } from "../testids";
import { Proof, QuietButton } from "../ui";

/**
 * A send that is only followed, said in words while its button is held. `lost`: the wallet's answer
 * was lost, so it is being looked for; else it was sent from this device before a reload. `said` is
 * what the wallet answered, for the lens. `stop`: the network has not seen it after a fair wait, so
 * the person may stop waiting (`KeptSend.stopWaiting`), in /raise's own words. `again`: nothing
 * on the chain refuses a second one, so the person is told to look at the balance before a new press.
 */
export function SendNote({ lost, said, stop, told, kept, again, testId, value }: { lost: boolean; said?: string; stop?: (() => void) | undefined; told?: boolean; kept?: boolean; again?: boolean; testId: string; value?: string }) {
  const note = (
    <p className="ah-note m-0" role="status" data-testid={testId} data-value={value}>
      {t(lost ? "common.send.unknown" : "common.send.inFlight")}
      {said ? (
        <Proof>
          <span className="ah-meta ah-meta--exact block">{said}</span>
        </Proof>
      ) : null}
    </p>
  );
  if (!stop) return note;
  return (
    <div className="flex flex-col items-start gap-2">
      {/* `told`: the steps beside say already that it is not seen (ui/TxRail.tsx), so only a lost answer is said here too. */}
      {told && !lost ? null : note}
      <QuietButton compact data-testid={TID.kit.stopWaiting} onClick={stop}>
        {t("common.send.stopWaiting")}
      </QuietButton>
      {/* `kept`: the device keeps it after it is let go of, and Core takes it once: the next visit does look again. */}
      <p className="ah-label ah-label--dim m-0">{t(again || (lost && !kept) ? "common.send.stopWaitingLost" : "common.send.stopWaitingNote")}</p>
    </div>
  );
}
