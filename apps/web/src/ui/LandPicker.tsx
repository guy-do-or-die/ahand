import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";

import { AddressInput } from "./AddressInput";
import { Identity } from "./Identity";
import { payeeOf, readAddress, type AddressReading, type PayeeContext } from "./judge";
import type { Landing } from "./land";
import { Proof } from "./Proof";
import { QuietButton } from "./QuietButton";
import { useWords } from "./words";

type Choice = Landing["choice"];

export interface LandPickerProps {
  /**
   * give: the money of a Give lands here, and the choice also says how the Give is confirmed.
   * share: a holder's share of a pass lands here; nothing is confirmed by an account.
   */
  purpose: "give" | "share";
  /** The connected account, if there is one. It is then where the money lands, and the choice is complete. */
  account?: Address;
  /** Opens the screen's own way of logging in. The kit knows nothing about wallets. */
  onConnect: () => void;
  /** Logging in takes an email (Privy): the line under the button then says so. */
  logIn?: boolean;
  /** This Hand's Core, asker and token, for the SDK's `payeeProblem`. */
  ctx: PayeeContext;
  /**
   * The id of a heading that already asks the picker's question (a section's own heading): the
   * picker is then named by it and draws no question of its own, so it is not asked twice.
   */
  labelledBy?: string;
  /** An address to start the field of "Somewhere else" with. */
  initialAddress?: string;
  /** The choice as it stands: a landing once it is complete, undefined until then. */
  onChange: (landing: Landing | undefined) => void;
}

/**
 * "Where the money lands". One way stands on the page, the other is a line under it: there are
 * no cards and no marks to tick. It stands in the screen's own section (/give, /pass) and has no
 * action of its own: the screen's one action waits for the choice.
 *
 * - The person's own account: what is shown at first. With an account it names it and the choice
 *   is complete; with none it holds the button that logs in, and nothing is chosen until one is.
 * - Somewhere else: opened by the line under the account. For now it is a pasted address.
 *   Refused: the zero address and the contract's own. Flagged, and let through: the asker's and
 *   the token's.
 *
 * No key is ever made here for the money: someone with no account gets one by logging in.
 */
export function LandPicker({ purpose, account, onConnect, logIn = false, ctx, labelledBy, initialAddress = "", onChange }: LandPickerProps) {
  const words = useWords().land;
  // A picker restarted with an address to offer opens on it; any other starts on the account.
  const [choice, setChoice] = useState<Choice>(!account && initialAddress ? "address" : "account");
  const [reading, setReading] = useState<AddressReading>(() => readAddress(initialAddress, ctx));
  const [keep, setKeep] = useState(false);

  let landing: Landing | undefined;
  if (choice === "account" && account) {
    landing = { choice, payee: account, signing: { kind: "account", address: account } };
  } else if (choice === "address") {
    const payee = payeeOf(reading);
    if (payee) {
      landing = { choice, payee, signing: { kind: "one-time", keep } };
      if (reading.status === "flagged") landing.flagged = reading.problem;
    }
  }

  // Report the choice when what it says changes, not on every render.
  const report = useRef(onChange);
  report.current = onChange;
  const held = useRef(landing);
  held.current = landing;
  const signature = landing ? `${landing.choice}:${landing.payee}:${landing.signing.kind}:${landing.signing.kind === "one-time" ? landing.signing.keep : ""}` : "";
  useEffect(() => {
    report.current(held.current);
  }, [signature]);

  // The line that was pressed is gone once the other way is shown: the focus goes to what took its place.
  const box = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    box.current?.querySelector<HTMLElement>("textarea, button")?.focus();
  }, [choice]);
  const choose = (next: Choice) => {
    moved.current = true;
    setChoice(next);
    // The address field starts over each time it opens, so the reading starts over with it.
    if (next === "address") setReading(readAddress(initialAddress, ctx));
  };

  return (
    <div ref={box} className="ah-land" role="group" aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : purpose === "give" ? words.askGive : words.askShare} data-choice={choice} data-complete={landing ? "true" : "false"}>
      {labelledBy ? null : <p className="ah-field__label m-0">{purpose === "give" ? words.askGive : words.askShare}</p>}

      {choice === "account" ? (
        <>
          {account ? (
            <>
              <Identity address={account} full />
              <p className="ah-label m-0">{purpose === "give" ? words.accountGive : words.accountShare}</p>
            </>
          ) : (
            <>
              <QuietButton onClick={onConnect} className="self-start">
                {words.logIn}
              </QuietButton>
              {logIn ? <p className="ah-label m-0">{words.logInHint}</p> : null}
            </>
          )}
          <QuietButton variant="text" onClick={() => choose("address")} className="self-start">
            {words.elsewhere}
          </QuietButton>
        </>
      ) : (
        <>
          <AddressInput label={words.addressLabel} ctx={ctx} initial={initialAddress} hint={words.addressHint} onReading={setReading} />
          {purpose === "give" ? (
            // How the answer is confirmed is the lens's: the calm view has one line under the field.
            <Proof>
              <p className="ah-label m-0">{words.oneTime}</p>
              <label className="ah-check">
                <input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />
                <span>
                  {words.keepKey}
                  <span className="ah-label block">{words.keepKeyHint}</span>
                </span>
              </label>
            </Proof>
          ) : null}
          <QuietButton variant="text" onClick={() => choose("account")} className="self-start">
            {words.toAccount}
          </QuietButton>
        </>
      )}
    </div>
  );
}
