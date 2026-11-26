import { useEffect, useRef, useState } from "react";

import type { Lang } from "./ambient";
import { ChipRow, type ChipOption } from "./ChipRow";
import { DayPick } from "./DayPick";
import { useWords } from "./words";

/**
 * How long a Hand stays open, chosen the same way wherever it is chosen (the form a Hand is
 * raised from, and the screen that keeps one open longer): a row of ready terms, then the date
 * the choice comes to, which opens the app's own month of days (ui/DayPick.tsx) for any other
 * date. The date is said once, in that chip, and stands chosen when it came from the calendar.
 *
 * The screen owns the arithmetic: it says which chips there are, which date the choice comes to,
 * the first and last day allowed, and what a picked day means. Nothing here reads a clock.
 */
export function TermPick({
  label,
  chips,
  selected,
  onSelect,
  date,
  onPick,
  lang,
  disabled = false,
  calendarId,
  testIds,
}: {
  /** What is being chosen, for a screen reader. */
  label: string;
  chips: ChipOption[];
  /** The chosen chip's key; undefined when the date came from the calendar, or nothing is chosen. */
  selected: string | undefined;
  onSelect: (key: string) => void;
  /**
   * The date in the row ("2027-04-01", and the same day written for the reader), the span the
   * calendar offers, and whether it stands chosen. Left out while the network's time is not known: then only the chips.
   */
  date?: { value: string; text: string; min: string; max: string; chosen: boolean } | undefined;
  onPick: (date: string) => void;
  lang: Lang;
  disabled?: boolean;
  /** The id of the calendar's place, which the date chip controls. */
  calendarId: string;
  testIds: { chip: string; date: string; calendar: string };
}) {
  const words = useWords().term;
  const [picking, setPicking] = useState(false);
  // The keyboard comes back to the date when the calendar closes.
  const dateChip = useRef<HTMLButtonElement>(null);
  const close = () => {
    setPicking(false);
    requestAnimationFrame(() => dateChip.current?.focus());
  };
  // Opened, the calendar is brought whole onto the screen where it fits.
  useEffect(() => {
    if (picking) document.getElementById(calendarId)?.scrollIntoView({ block: "nearest" });
  }, [picking, calendarId]);
  const open = picking && date !== undefined && !disabled;
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <ChipRow label={label} options={disabled ? chips.map((chip) => ({ ...chip, disabled: true })) : chips} {...(selected !== undefined ? { selectedKey: selected } : {})} onSelect={onSelect} testId={testIds.chip} />
        {date ? (
          <button
            ref={dateChip}
            type="button"
            className={date.chosen ? "ah-chip ah-chip--date ah-chip--selected" : "ah-chip ah-chip--date"}
            aria-current={date.chosen ? "true" : undefined}
            aria-expanded={open}
            aria-controls={calendarId}
            disabled={disabled}
            data-testid={testIds.date}
            data-value={date.value}
            onClick={() => setPicking(!picking)}
          >
            {words.until(date.text)}
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d={open ? "M3.5 10L8 5.5l4.5 4.5" : "M3.5 6L8 10.5 12.5 6"} />
            </svg>
          </button>
        ) : null}
      </div>
      <div id={calendarId}>
        {open && date ? (
          <DayPick
            value={date.value < date.min ? date.min : date.value > date.max ? date.max : date.value}
            min={date.min}
            max={date.max}
            lang={lang}
            label={words.pick}
            earlier={words.earlier}
            later={words.later}
            testId={testIds.calendar}
            onPick={(picked) => {
              onPick(picked);
              close();
            }}
            onClose={close}
          />
        ) : null}
      </div>
    </>
  );
}
