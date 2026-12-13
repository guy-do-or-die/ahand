import { t } from "../i18n";
import { Proof } from "../ui";

/**
 * A send that is only followed, said in words while its button is held. `lost`: the wallet's answer
 * was lost, so it is being looked for; else it was sent from this device before a reload. `said` is
 * what the wallet answered, for the lens.
 */
export function SendNote({ lost, said, testId, value }: { lost: boolean; said?: string; testId: string; value?: string }) {
  return (
    <p className="ah-note m-0" role="status" data-testid={testId} data-value={value}>
      {t(lost ? "common.send.unknown" : "common.send.inFlight")}
      {said ? (
        <Proof>
          <span className="ah-meta ah-meta--exact block">{said}</span>
        </Proof>
      ) : null}
    </p>
  );
}
