import type { ReactNode, Ref, TextareaHTMLAttributes } from "react";

import { clsx } from "../lib/clsx";

/**
 * Where a person's own words are typed: what a Hand says, an answer to it. It has no frame: the
 * words stand on the page as they will be read, with one line under the block that turns to ink
 * while the block has the focus (design/components.css, "Compose surface"). A value (an address,
 * an amount) is not typed here but in the ordinary framed field, so the two are told apart at a
 * glance: words on the page, values in a box.
 */
export function Compose({ over = false, children }: { over?: boolean; children: ReactNode }) {
  return (
    <div className="ah-post" data-over={over || undefined}>
      {children}
    </div>
  );
}

export interface ComposeTextProps extends Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "rows" | "className"> {
  value: string;
  /** `title`: the poster face, for the one line a screen is made for. `text` (the default): plain text. */
  face?: "title" | "text";
  /**
   * What the empty text must have room for besides its placeholder: every text listed is given
   * room at once, so the place is as tall as the tallest and changing the placeholder moves nothing.
   */
  room?: readonly string[];
  /** The fewest lines the text is tall, however little is in it. */
  minRows?: number;
  ref?: Ref<HTMLTextAreaElement>;
}

/**
 * One text of a `Compose` block, as tall as what is in it: the same text lies unseen in the same
 * cell and gives the cell its height, in the text's own face, so nothing typed is ever out of
 * sight and no script measures anything.
 */
export function ComposeText({ value, face = "text", room, minRows = 1, placeholder, ref, ...rest }: ComposeTextProps) {
  const look = clsx("ah-compose", face === "text" && "ah-compose--body");
  const unseen = value !== "" ? [value] : (room ?? (placeholder ? [placeholder] : []));
  return (
    <div className="ah-grow">
      {unseen.map((text, index) => (
        <span key={index} className={clsx(look, "ah-grow__ghost")} aria-hidden="true">
          {`${text} `}
        </span>
      ))}
      {minRows > 1 ? (
        <span className={clsx(look, "ah-grow__ghost")} aria-hidden="true">
          {`${"\n".repeat(minRows - 1)} `}
        </span>
      ) : null}
      <textarea ref={ref} {...rest} className={look} rows={1} value={value} placeholder={placeholder} />
    </div>
  );
}
