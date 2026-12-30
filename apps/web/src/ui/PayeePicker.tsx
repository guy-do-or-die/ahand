import { useEffect, useRef, useState } from "react";
import type { Address } from "viem";

import { AddressInput } from "./AddressInput";
import { ChipRow, type ChipOption } from "./ChipRow";
import { shortAddress } from "./format";
import { Identity } from "./Identity";
import { payeeOf, readAddress, type AddressReading, type PayeeContext } from "./judge";
import type { PayeeChoice, Picked } from "./payee";
import { Proof } from "./Proof";
import { useWords, type Words } from "./words";

/** What is chosen; nothing while the person has no account and has not said who else. */
type Choice = "none" | PayeeChoice["choice"] | "passer" | undefined;

export interface PayeePickerProps {
  /**
   * give: the answer is thanked at this address, and the choice also says how the Give is confirmed.
   * pass: the Shake names this address on the route, and a share kept lands there.
   */
  purpose: "give" | "shake";
  /** Nobody may be named: a pass that keeps nothing. Core refuses a share, or an answer, with nobody to pay. */
  allowNone?: boolean;
  /**
   * Where nobody may be named: start on "Me" for an account that is in, until the person chooses
   * for themselves. Once false, a choice nobody made goes back to "No one".
   */
  meFirst?: boolean;
  /** pass: a share is kept, so the line under the account says where it lands too. What naming the account brings, and that the address is then public, is said with a share as without one. */
  share?: boolean;
  /** The connected account, if there is one. "Me" then names it, and the choice is complete. With none, pressing "Me" logs in. */
  account?: Address;
  /** Opens the screen's own way of logging in. The kit knows nothing about wallets. */
  onConnect: () => void;
  /** This Hand's Core, raiser and token, and the build's Tip and Signals, for the SDK's `payeeProblem`. */
  ctx: PayeeContext;
  /**
   * The id of a heading that already asks the picker's question (a section's own heading): the
   * choices are then named by it and the picker draws no question of its own, so it is not asked twice.
   */
  labelledBy?: string;
  /** An address to start the field of "Someone else" with. */
  initialAddress?: string;
  /**
   * give: the address the last pass on the route named, offered as a chip of its own ("Who passed it
   * to me"), so the one who passed the Hand on can be thanked without copying their address. It is
   * offered only where it could be pasted with no flag: never nobody, Core's own or the raiser's.
   */
  passer?: Address;
  /** The choice as it stands: a payeeChoice, "none", or undefined while it is not complete. */
  onChange: (picked: Picked) => void;
}

/**
 * "Who gets the thanks?": who a Shake or an answer names on the Hand's route. The address named is
 * also where money lands when there is any, so the question is asked of a pass that keeps nothing
 * too. It stands in the screen's own section (/give, /shake) and has no action of its own: the
 * screen's one action waits for the choice.
 *
 * The choices are a row of chips, the kit's own way of choosing one of a few (ui/ChipRow.tsx):
 *
 * - No one (`allowNone`): chosen at first where it is allowed, unless the screen asks to start on
 *   "Me" (`meFirst`) and an account is in.
 * - Me: the person's own account. With one connected it names it and the choice is complete. With
 *   none the chip is the way to log in: pressing it opens that, and it is chosen once there is an
 *   account, so the screen never shows "Me" chosen with nobody behind it.
 * - Who passed it to me (`passer`): the address the last pass named, as if it were pasted under
 *   "Someone else", with the same one-time key for a Give. Not offered where that address is
 *   nobody, Core's own, the raiser's or the token's, nor on a Hand that came straight from the raiser.
 * - Someone else: any pasted address (ui/AddressInput.tsx), the person's own included. Refused: the zero address and the
 *   contract's own. Flagged, and let through: the raiser's and the token's.
 *
 * More kinds of payee (a cause, an address used before) are more chips: each ends in a `Landing`.
 * No key is ever made here for the money: someone with no account gets one by logging in.
 */
export function PayeePicker({ purpose, allowNone = false, meFirst = false, share = false, account, onConnect, ctx, labelledBy, initialAddress = "", passer, onChange }: PayeePickerProps) {
  const words = useWords().payee;
  const passerReading = passer ? readAddress(passer, ctx) : undefined;
  const before = purpose === "give" && passerReading?.status === "ok" ? passerReading.address : undefined;
  // A picker restarted with an address to offer opens on it; else nobody where that is allowed and
  // the screen does not start on "Me"; else the person's own account when there is one; else nothing
  // is chosen yet.
  const [choice, setChoice] = useState<Choice>(!account && initialAddress ? "address" : allowNone && !(meFirst && account) ? "none" : account ? "account" : undefined);
  // "Me" was pressed with no account: it is chosen as soon as the log-in brings one.
  const wantsMe = useRef(false);
  // The person chose for themselves: what the screen would start on no longer moves the choice.
  const chose = useRef(false);
  // The same, for the screen: reported with the choice (`chosen`).
  const [pressed, setPressed] = useState(false);
  const [reading, setReading] = useState<AddressReading>(() => readAddress(initialAddress, ctx));
  const [keep, setKeep] = useState(false);

  let picked: Picked;
  if (choice === "none") {
    if (allowNone) picked = "none";
  } else if (choice === "account") {
    if (account) picked = { choice, payee: account, signing: { kind: "account", address: account }, ...(pressed ? { chosen: true as const } : {}) };
  } else if (choice === "passer") {
    if (before) picked = { choice: "address", payee: before, signing: { kind: "one-time", keep }, ...(pressed ? { chosen: true as const } : {}) };
  } else if (choice === "address") {
    const payee = payeeOf(reading);
    if (payee) {
      picked = { choice, payee, signing: { kind: "one-time", keep }, ...(pressed ? { chosen: true as const } : {}) };
      if (reading.status === "flagged") picked.flagged = reading.problem;
    }
  }

  // Nobody can be named only while that is allowed. Once it is not, the account takes its place;
  // once it is again, a choice that is not complete gives way to it, so a pass that keeps nothing
  // never waits for a name.
  const complete = picked !== undefined;
  useEffect(() => {
    if (!allowNone) setChoice((now) => (now === "none" ? (account ? "account" : undefined) : now));
    else if (!complete) setChoice("none");
    // `complete` and `account` are read as they stand when the permission changes, not followed.
  }, [allowNone]);

  // An account arrives: it is the choice if "Me" asked for it or nothing was chosen. It leaves:
  // "Me" names nobody any more, so nothing is chosen (or nobody, where that is allowed).
  useEffect(() => {
    if (account) {
      setChoice((now) => (wantsMe.current || now === undefined || (now === "none" && meFirst && !chose.current) ? "account" : now));
      wantsMe.current = false;
    } else setChoice((now) => (now === "account" ? (allowNone ? "none" : undefined) : now));
    // `allowNone` and `meFirst` are read as they stand when the account changes.
  }, [account]);

  // What the screen starts on changes (the pass is made anonymous, or not): a choice nobody made follows it.
  useEffect(() => {
    if (!allowNone || !account || chose.current) return;
    setChoice((now) => (now === "none" || now === "account" ? (meFirst ? "account" : "none") : now));
    // `allowNone` and `account` have effects of their own above.
  }, [meFirst]);

  // Report the choice when what it says changes, not on every render.
  const report = useRef(onChange);
  report.current = onChange;
  const held = useRef(picked);
  held.current = picked;
  const signature = picked === undefined ? "" : picked === "none" ? "none" : `${choice}:${picked.choice}:${picked.payee}:${picked.signing.kind}:${picked.signing.kind === "one-time" ? picked.signing.keep : ""}:${picked.chosen ? "chosen" : ""}`;
  useEffect(() => {
    report.current(held.current);
  }, [signature]);

  const choose = (next: Choice) => {
    chose.current = true;
    setPressed(true);
    // "Me" with no account is not a choice yet: pressing it logs in (`onPress` below).
    if (next === choice || (next === "account" && !account)) return;
    setChoice(next);
    // The address field starts over each time it opens, so the reading starts over with it.
    if (next === "address") setReading(readAddress(initialAddress, ctx));
  };

  const options: ChipOption[] = [...(allowNone ? [{ key: "none", label: words.none }] : []), { key: "account", label: words.me }, ...(before ? [{ key: "passer", label: words.passer }] : []), { key: "address", label: words.address }];
  const ask = words.ask;

  return (
    <div className="ah-payee" role="group" aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : ask} data-choice={choice} data-complete={complete ? "true" : "false"}>
      {labelledBy ? null : <p className="ah-field__label m-0">{ask}</p>}
      <ChipRow
        label={ask}
        options={options}
        selectedKey={choice}
        onSelect={(key) => choose(key as Choice)}
        // Pressing "Me" with no account is asking to log in; the arrow keys only reach it.
        onPress={(key) => {
          if (key !== "account" || account) return;
          wantsMe.current = true;
          onConnect();
        }}
      />

      {choice === "account" && account ? (
        <div className="flex flex-col gap-1">
          {/* Which address that is, is the lens's: the calm view says where the money goes in the person's own terms. */}
          <Proof>
            <Identity address={account} full />
          </Proof>
          <p className="ah-label m-0">{purpose === "give" ? words.accountGive : share ? `${words.accountMargin} ${words.accountName}` : words.accountName}</p>
        </div>
      ) : null}

      {choice === "passer" && before ? (
        <div className="flex flex-col gap-1">
          <Proof>
            <Identity address={before} full />
          </Proof>
          <p className="ah-label m-0">{words.passerGive}</p>
        </div>
      ) : null}

      {choice === "address" || (choice === "passer" && before) ? (
        <>
          {/* The chip names the field: its label is for a screen reader only. */}
          {choice === "address" ? <AddressInput label={words.addressLabel} labelHidden ctx={ctx} initial={initialAddress} hint={words.addressHint} onReading={setReading} /> : null}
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
