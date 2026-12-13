import { clsx } from "../lib/clsx";

export interface ChipOption {
  key: string;
  /** Written out by the caller (money and dates through Intl). */
  label: string;
  /** The label is a name, not a figure: its dots and digits keep their own width. */
  named?: boolean;
  /** The dashed "your call" chip. */
  dashed?: boolean;
  /** A choice that cannot be made now; `title` says why to a pointer. */
  disabled?: boolean;
  title?: string;
  /** What a test reads from the chip beside its key (`data-target` and the like). */
  data?: { [attribute: `data-${string}`]: string | number | undefined };
}

export interface ChipRowProps {
  /** What is being chosen, for a screen reader. */
  label: string;
  options: ChipOption[];
  selectedKey?: string;
  onSelect: (key: string) => void;
  /**
   * A chip was pressed (clicked, tapped, Enter or Space), after `onSelect`. The arrow keys choose
   * without pressing, so what a chip opens (a window to log in) opens only when it is pressed.
   */
  onPress?: (key: string) => void;
  desktop?: boolean;
  /**
   * The row switches what is shown, not what is chosen: the one in view stands on a tone, as the
   * current section does in the strip, and amber stays for a choice that changes the Hand.
   */
  quiet?: boolean;
  className?: string;
  /** Put on every chip, which says its key in `data-value`. */
  testId?: string;
}

/**
 * A row of chips where one is chosen (amounts, days, visibility). 44px chips (48 on desktop);
 * the chosen one is an amber fill with an ink border at weight 800. The arrow keys move the
 * choice, as in any radio group.
 */
export function ChipRow({ label, options, selectedKey, onSelect, onPress, desktop = false, quiet = false, className, testId }: ChipRowProps) {
  // The next chip that can be chosen, going round; the one left from when there is no other.
  const reach = (from: number, by: number) => {
    for (let step = 1; step <= options.length; step++) {
      const index = (((from + by * step) % options.length) + options.length) % options.length;
      if (!options[index]?.disabled) return index;
    }
    return from;
  };
  const first = options.findIndex((option) => !option.disabled);
  return (
    <div className={clsx("flex flex-wrap gap-2", className)} role="radiogroup" aria-label={label}>
      {options.map((option, index) => {
        const selected = option.key === selectedKey;
        return (
          <button
            key={option.key}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected || (!options.some((each) => each.key === selectedKey) && index === first) ? 0 : -1}
            disabled={option.disabled}
            title={option.title}
            data-testid={testId}
            data-value={option.key}
            {...option.data}
            onClick={() => {
              onSelect(option.key);
              onPress?.(option.key);
            }}
            onKeyDown={(event) => {
              const by = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
              if (by === 0) return;
              event.preventDefault();
              const to = reach(index, by);
              const next = options[to];
              if (!next || to === index) return;
              onSelect(next.key);
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[to]?.focus();
            }}
            className={clsx("ah-chip", desktop && "ah-chip--desktop", quiet && "ah-chip--quiet", selected && "ah-chip--selected", option.dashed && !selected && "ah-chip--dashed", option.named && "ah-named")}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
