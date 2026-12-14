import { useId, useLayoutEffect, useState, type ReactNode } from "react";

import { useLang } from "./ambient";
import { money, unitsText } from "./format";
import { maxFor, readMoney, type MoneyMax, type MoneyReading } from "./judge";
import { useWords } from "./words";

export interface MoneyInputProps {
  /** The question above the field, in the human voice. */
  label: string;
  /** The token's decimals. */
  decimals: number;
  /** The amount the field starts with; zero is an amount like any other. */
  initial?: bigint;
  /** The most the field accepts (a balance, a cap), or what it is for the amount typed. */
  max?: MoneyMax;
  /** What stands in the field, as read (empty, an amount, not an amount, or above the limit): told when the field appears, and at every change. */
  onReading: (reading: MoneyReading) => void;
  /** Whether the build lists the token (`money`'s `listed`): false asks in units, never in dollars. */
  listed?: boolean;
  /** A line under the field. */
  hint?: ReactNode;
  disabled?: boolean;
}

/**
 * An amount of dollars, or of units for a token the build does not list. It accepts a point or a comma, reads exactly what was typed (nothing
 * is rounded), and takes zero as a valid amount: Core takes a reward of zero. A comma before
 * exactly three digits ("1,000") is asked about, never read as a decimal comma.
 */
export function MoneyInput({ label, decimals, initial, max, listed = true, onReading, hint, disabled }: MoneyInputProps) {
  const words = useWords();
  const lang = useLang();
  const id = useId();
  const noteId = useId();
  const [text, setText] = useState(initial === undefined ? "" : unitsText(initial, decimals));
  const reading = readMoney(text, decimals, max);
  // A field that appears again starts over, and the screen goes by what stands in it, not by what stood there before.
  useLayoutEffect(() => void onReading(reading), []);
  const most = reading.status === "too-much" ? maxFor(max, reading.amount) : undefined;
  const problem =
    reading.status === "invalid"
      ? reading.hint === "thousands" && reading.plain !== undefined
        ? words.money.thousands(reading.plain)
        : words.money.invalid(decimals)
      : most !== undefined ? words.money.tooMuch(money(most, decimals, lang, { listed })) : undefined;

  return (
    <div className="ah-field">
      <label htmlFor={id} className="ah-field__label">
        {label}
      </label>
      <div className="ah-money" onClick={(event) => event.currentTarget.querySelector("input")?.focus()}>
        {listed ? <span aria-hidden="true">$</span> : null}
        <input
          id={id}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          placeholder="0"
          value={text}
          disabled={disabled}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem || hint ? noteId : undefined}
          onChange={(event) => {
            setText(event.target.value);
            onReading(readMoney(event.target.value, decimals, max));
          }}
        />
        {listed ? null : <span aria-hidden="true">{words.units("").trim()}</span>}
      </div>
      {problem ? (
        <p id={noteId} className="ah-verdict" role="alert">
          {problem}
        </p>
      ) : hint ? (
        <p id={noteId} className="ah-label">
          {hint}
        </p>
      ) : null}
    </div>
  );
}
