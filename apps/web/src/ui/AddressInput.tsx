import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { clsx } from "../lib/clsx";
import { useFitLine } from "./fit";
import { readAddress, type AddressReading, type PayeeContext } from "./judge";
import { useWords } from "./words";

export interface AddressInputProps {
  /** The question above the field. */
  label: string;
  /** What stands around the field already asks the question: the label is kept for a screen reader only. */
  labelHidden?: boolean;
  /** This Hand's Core, raiser and token, and the build's Tip and Signals: what the SDK's `payeeProblem` judges the address against. */
  ctx: PayeeContext;
  /** What the field starts with (an account's address filled in by the screen). */
  initial?: string;
  /** What stands in the field, as read: told when the field appears, and at every change. Only "ok" and "flagged" carry an address that may be paid. */
  onReading: (reading: AddressReading) => void;
  /** A line under the field while it is empty. */
  hint?: ReactNode;
  /** What the empty field says. */
  placeholder?: string;
  /** The money goes to this address with the press itself: the token's own contract is then refused (judge.ts `readAddress`). */
  sending?: boolean;
  disabled?: boolean;
}

/** An address is 42 letters; one more leaves room for the caret at its end. */
const LINE = 43;

/**
 * An address, pasted by a person. It is typed on the page with no frame, in the face of exact
 * data, over a hairline that turns to ink while the field has the focus, and it is as tall as
 * what is in it. A whole address stands on one line at any width: on a narrow box the letters
 * get smaller instead of breaking the address in two. Under it stands one line: what the address reads as. That place under the field
 * is also where other ways of naming an address will stand when there are any (a name that
 * resolves to one, addresses used before): each is a reader of the same text that ends in an
 * `AddressReading`, so the field and its callers stay as they are.
 *
 * The field judges the address at once with the SDK's
 * `payeeProblem`: the zero address and Core's, Tip's and Signals' own are refused; the raiser's
 * and the token's are let through with a question, the token's refused where the press itself
 * sends the money there (`sending`). For any other address it says the one
 * honest thing: nobody can check whose it is.
 */
export function AddressInput({ label, labelHidden = false, ctx, initial = "", onReading, hint, placeholder, sending, disabled }: AddressInputProps) {
  const words = useWords().address;
  const id = useId();
  const noteId = useId();
  const [text, setText] = useState(initial);
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  useFitLine(box, field, LINE);
  const reading = readAddress(text, ctx, sending);
  // A field that appears again starts over, and the screen goes by what stands in it, not by what stood there before.
  useLayoutEffect(() => void onReading(reading), []);

  let tag: { text: string; ink: boolean } | undefined;
  let sentence: ReactNode;
  if (reading.status === "incomplete") sentence = words.incomplete;
  else if (reading.status === "typo") sentence = words.typo;
  else if (reading.status === "refused") {
    tag = { text: words.refused, ink: true };
    sentence = words[reading.problem === "token" ? "tokenKeeps" : reading.problem];
  } else if (reading.status === "flagged") {
    tag = { text: words.flagged, ink: false };
    sentence = words[reading.problem];
  } else if (reading.status === "ok") sentence = words.ok;
  else sentence = hint;

  const refusal = reading.status === "refused" || reading.status === "typo";
  const shown = placeholder ?? words.placeholder;

  return (
    <div className="ah-field" data-reading={reading.status} data-problem={"problem" in reading ? reading.problem : undefined}>
      <label htmlFor={id} className={labelHidden ? "sr-only" : "ah-field__label"}>
        {label}
      </label>
      {/* As tall as what is in it (design/components.css, `.ah-grow`): the same text lies unseen in the same cell. */}
      <div className="ah-grow" ref={box}>
        <span className="ah-address ah-grow__ghost" aria-hidden="true">{`${text || shown} `}</span>
        <textarea
          ref={field}
          id={id}
          rows={1}
          className="ah-address"
          placeholder={shown}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          value={text}
          disabled={disabled}
          aria-invalid={refusal ? true : undefined}
          aria-describedby={sentence ? noteId : undefined}
          onChange={(event) => {
            const next = event.target.value.replace(/\s+/g, "");
            setText(next);
            onReading(readAddress(next, ctx, sending));
          }}
        />
      </div>
      {sentence ? (
        <p id={noteId} className={clsx(tag || reading.status === "ok" ? "ah-verdict" : "ah-label")} role={refusal ? "alert" : "status"}>
          {tag ? <span className={clsx("ah-tag", tag.ink ? "ah-tag--ink" : "ah-tag--outline")}>{tag.text}</span> : null}
          <span>{sentence}</span>
        </p>
      ) : null}
    </div>
  );
}
