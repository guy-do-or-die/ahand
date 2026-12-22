import { TID } from "../testids";
import { clsx } from "../lib/clsx";
import { useLens } from "./ambient";
import { Disclose } from "./Disclose";
import { useWords } from "./words";

/** How far a sent action has got. The last three are the SDK's `finalityOf` answers. */
export type TxReached = "sent" | "in-block" | "safe" | "final";

export interface TxRailProps {
  reached: TxReached;
  /**
   * The chain has no Ethereum behind it (the local stand). The last step then carries the tag
   * LOCAL STAND-IN, and a disclosure says what it means there.
   */
  local?: boolean;
  /**
   * The network can't be reached (or blocks stopped arriving): the rail is where it was last seen,
   * and a line beside it says so, instead of a "Sent (now)" that seems to be waiting calmly.
   */
  offline?: boolean;
  /**
   * The network has not seen the send after a fair wait, and its nonce is still free: it may
   * still arrive. A line says so, and that nothing is sent again.
   */
  unseen?: boolean;
  className?: string;
}

const STEPS = ["sent", "in-block", "final"] as const;

/**
 * Three steps joined in one line from edge to edge: Sent · In a block · Final, each name under its
 * own dot. The chain's `safe` tag is no step of its own: it asks nothing of the person and lets
 * them do nothing new, and a node may give it hours late, so until Final the block is the step.
 * A step that is behind is an ink dot, the one reached is amber, the ones ahead are hollow;
 * each also says "done", "now" or "not yet" to a screen reader, so the state is never told by
 * colour alone.
 *
 * That is the lens's view. The calm view says the same progress as one plain sentence ("It went
 * through."), with the offline line under it as ever, and says nothing once the
 * action is final: the screen's own words say what was done, and a line that it is done, and
 * cannot be undone, adds nothing after the fact.
 */
export function TxRail({ reached, local = false, offline = false, unseen = false, className }: TxRailProps) {
  const words = useWords();
  const lens = useLens();
  const at = STEPS.indexOf(reached === "safe" ? "in-block" : reached);
  const offlineLine = offline ? (
    <p className="ah-note m-0" role="status" data-testid={TID.kit.txOffline}>
      {words.hand.noClock}
    </p>
  ) : null;
  const unseenLine =
    unseen && reached === "sent" ? (
      <p className="ah-note m-0" role="status" data-testid={TID.kit.txUnseen}>
        {words.tx.unseen}
      </p>
    ) : null;
  if (!lens) {
    const calm = words.tx.calm[at];
    if (calm === undefined && !offline) return null;
    return (
      <div className={clsx("ah-stack", className)}>
        <p className="ah-label m-0" role="status" data-reached={reached}>
          {calm}
        </p>
        {unseenLine}
        {offlineLine}
      </div>
    );
  }
  return (
    <div className={clsx("ah-stack", className)}>
      <ol className="ah-tx" aria-label={words.tx.label}>
        {STEPS.map((step, index) => {
          const state = index < at || at === STEPS.length - 1 ? "done" : index === at ? "now" : "todo";
          return (
            <li key={step} className="ah-tx__step" data-state={state} aria-current={index === at ? "step" : undefined}>
              <span aria-hidden="true" className="ah-tx__track">
                {/* The line between two dots is drawn by both steps, half each. */}
                {index > 0 ? <span className="ah-tx__line" data-done={index <= at} /> : null}
                <span className="ah-tx__dot" />
                {index < STEPS.length - 1 ? <span className="ah-tx__line" data-done={index < at} /> : null}
              </span>
              <span className="ah-tx__label">
                {words.tx.steps[index]}
                <span className="sr-only">
                  {" "}
                  ({words.tx[state]}
                  {local && step === "final" ? `, ${words.tx.localTag}` : ""})
                </span>
              </span>
            </li>
          );
        })}
        {/* The tag under the last step; a screen reader hears it with the step. */}
        {local ? (
          <li aria-hidden="true" className="ah-tx__local">
            {words.tx.localTag}
          </li>
        ) : null}
      </ol>
      {unseenLine}
      {offlineLine}
      {local ? (
        <Disclose label={words.tx.localTag}>
          <span className="ah-label">{words.tx.localWhy}</span>
        </Disclose>
      ) : null}
    </div>
  );
}
