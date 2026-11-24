import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";

import { AddressInput } from "./AddressInput";
import { ChipRow, type ChipOption } from "./ChipRow";
import { shortAddress } from "./format";
import { Identity } from "./Identity";
import { payeeOf, readAddress, type AddressReading, type PayeeContext } from "./judge";
import type { Landing, Picked } from "./land";
import { Proof } from "./Proof";
import { QuietButton } from "./QuietButton";
import { useWords, type Words } from "./words";

type Choice = "none" | Landing["choice"];

export interface PayeePickerProps {
  /**
   * give: the answer is thanked at this address, and the choice also says how the Give is confirmed.
   * pass: the pass names this address on the route, and a share kept lands there.
   */
  purpose: "give" | "pass";
  /** Nobody may be named: a pass that keeps nothing. Core refuses a share, or an answer, with nobody to pay. */
  allowNone?: boolean;
  /** pass: a share is kept, so the line under the account says where it lands. */
  share?: boolean;
  /** The connected account, if there is one. "Me" then names it, and the choice is complete. */
  account?: Address;
  /** Opens the screen's own way of logging in. The kit knows nothing about wallets. */
  onConnect: () => void;
  /** Logging in takes an email (Privy): the line under the button then says so. */
  logIn?: boolean;
  /** This Hand's Core, asker and token, for the SDK's `payeeProblem`. */
  ctx: PayeeContext;
  /**
   * The id of a heading that already asks the picker's question (a section's own heading): the
   * choices are then named by it and the picker draws no question of its own, so it is not asked twice.
   */
  labelledBy?: string;
  /** An address to start the field of "Someone else" with. */
  initialAddress?: string;
  /** The choice as it stands: a landing, "none", or undefined while it is not complete. */
  onChange: (picked: Picked) => void;
}

/**
 * "Who gets the thanks?": who a pass or an answer names on the Hand's route. The address named is
 * also where money lands when there is any, so the question is asked of a pass that keeps nothing
 * too. It stands in the screen's own section (/give, /pass) and has no action of its own: the
 * screen's one action waits for the choice.
 *
 * The choices are a row of chips, the kit's own way of choosing one of a few (ui/ChipRow.tsx):
 *
 * - No one (`allowNone`): chosen at first where it is allowed.
 * - Me: the person's own account. With one connected it names it and the choice is complete; with
 *   none, pressing the chip opens the way to log in, and the button under it does the same.
 * - Someone else: any pasted address (ui/AddressInput.tsx), the person's own included. Refused: the zero address and the
 *   contract's own. Flagged, and let through: the asker's and the token's.
 *
 * More kinds of payee (a cause, an address used before) are more chips: each ends in a `Landing`.
 * No key is ever made here for the money: someone with no account gets one by logging in.
 */
export function PayeePicker({ purpose, allowNone = false, share = false, account, onConnect, logIn = false, ctx, labelledBy, initialAddress = "", onChange }: PayeePickerProps) {
  const words = useWords().payee;
  // A picker restarted with an address to offer opens on it; else nobody where that is allowed
  // and there is no account to name, else the person's own account.
  const [choice, setChoice] = useState<Choice>(!account && initialAddress ? "address" : allowNone && !account ? "none" : "account");
  const [reading, setReading] = useState<AddressReading>(() => readAddress(initialAddress, ctx));
  const [keep, setKeep] = useState(false);

  let picked: Picked;
  if (choice === "none") {
    if (allowNone) picked = "none";
  } else if (choice === "account") {
    if (account) picked = { choice, payee: account, signing: { kind: "account", address: account } };
  } else {
    const payee = payeeOf(reading);
    if (payee) {
      picked = { choice, payee, signing: { kind: "one-time", keep } };
      if (reading.status === "flagged") picked.flagged = reading.problem;
    }
  }

  // Nobody can be named only while that is allowed. Once it is not, the account takes its place;
  // once it is again, a choice that is not complete gives way to it, so a pass that keeps nothing
  // never waits for a name.
  const complete = picked !== undefined;
  useEffect(() => {
    if (!allowNone) setChoice((now) => (now === "none" ? "account" : now));
    else if (!complete) setChoice("none");
    // `complete` is read as it stands when the permission changes, not followed.
  }, [allowNone]);

  // Report the choice when what it says changes, not on every render.
  const report = useRef(onChange);
  report.current = onChange;
  const held = useRef(picked);
  held.current = picked;
  const signature = picked === undefined ? "" : picked === "none" ? "none" : `${picked.choice}:${picked.payee}:${picked.signing.kind}:${picked.signing.kind === "one-time" ? picked.signing.keep : ""}`;
  useEffect(() => {
    report.current(held.current);
  }, [signature]);

  const choose = (next: Choice) => {
    if (next === choice) return;
    setChoice(next);
    // The address field starts over each time it opens, so the reading starts over with it.
    if (next === "address") setReading(readAddress(initialAddress, ctx));
  };

  const options: ChipOption[] = [...(allowNone ? [{ key: "none", label: words.none }] : []), { key: "account", label: words.me }, { key: "address", label: words.address }];
  const ask = words.ask;

  return (
    <div className="ah-payee" role="group" aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : ask} data-choice={choice} data-complete={complete ? "true" : "false"}>
      {labelledBy ? null : <p className="ah-field__label m-0">{ask}</p>}
      <ChipRow
        label={ask}
        options={options}
        selectedKey={choice}
        onSelect={(key) => choose(key as Choice)}
        // Pressing "Me" with no account is asking to log in; the arrow keys only choose it.
        onPress={(key) => {
          if (key === "account" && !account) onConnect();
        }}
      />

      {choice === "none" ? <p className="ah-label m-0">{words.noneLine}</p> : null}

      {choice === "account" ? (
        account ? (
          <>
            <Identity address={account} full />
            <p className="ah-label m-0">{purpose === "give" ? words.accountGive : share ? words.accountShare : words.accountName}</p>
          </>
        ) : (
          <>
            <QuietButton compact onClick={onConnect} className="self-start">
              {words.logIn}
            </QuietButton>
            {logIn ? <p className="ah-label m-0">{words.logInHint}</p> : null}
          </>
        )
      ) : null}

      {choice === "address" ? (
        <>
          {/* The chip names the field: its label is for a screen reader only. */}
          <AddressInput label={words.addressLabel} labelHidden ctx={ctx} initial={initialAddress} hint={words.addressHint} onReading={setReading} />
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
        </>
      ) : null}
    </div>
  );
}

/** What the strip says the choice is set to: "no one", "me", a short address, or "not chosen". */
export function payeeSummary(picked: Picked, words: Words["payee"]): string {
  if (picked === undefined) return words.navOpen;
  if (picked === "none") return words.navNone;
  return picked.choice === "account" ? words.navMe : shortAddress(picked.payee);
}
