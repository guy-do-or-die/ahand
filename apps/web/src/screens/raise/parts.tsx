import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { amountText, cardModelOf, DOLLAR_KINDS, metaOf, type CardModel, type HandFacts, type Lang } from "@ahand/card";
import { Card, CARD_WIDTH } from "@ahand/card/Card";

import { config, PREVIEWS } from "../../config";
import type { TokenConfig } from "../../config/schema";
import { currentTheme, subscribeTheme } from "../../design/theme";
import { clsx } from "../../lib/clsx";
import { useLate, useTurns } from "../../lib/turns";
import type { Mode } from "../../store/db";
import { t, useLang } from "../../i18n";
import { TID } from "../../testids";
import { Compose, ComposeText } from "../../ui/Compose";
import { EXAMPLES, titleKey } from "../landing/examples";

/**
 * Small pieces of the raise screen. `Chips` is the kit's chip row with a test id and a value on
 * each chip (the kit's ChipRow takes none); the rest are the visibility cards, the chat preview and
 * the plain disclosure that holds controls (the kit's Disclose holds evidence only).
 */

export interface Chip {
  key: string;
  label: string;
  dashed?: boolean;
}

export function Chips({ label, chips, selected, onSelect, onPress, testId }: {
  label: string;
  chips: Chip[];
  selected: string;
  onSelect: (key: string) => void;
  /** A chip was pressed (not reached with the arrow keys), after it is chosen: for what only a press should start. */
  onPress?: (key: string) => void;
  testId: string;
}) {
  const move = (from: number, by: number, row: HTMLElement | null) => {
    const index = (from + by + chips.length) % chips.length;
    const next = chips[index];
    if (!next) return;
    onSelect(next.key);
    row?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[index]?.focus();
  };
  return (
    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={label}>
      {chips.map((chip, index) => {
        const on = chip.key === selected;
        // With none chosen (the value was set another way) the first chip takes the keyboard.
        const reach = on || (index === 0 && !chips.some((each) => each.key === selected));
        return (
          <button
            key={chip.key}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={reach ? 0 : -1}
            data-testid={testId}
            data-value={chip.key}
            onClick={() => {
              onSelect(chip.key);
              onPress?.(chip.key);
            }}
            onKeyDown={(event) => {
              const by = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
              if (!by) return;
              event.preventDefault();
              move(index, by, event.currentTarget.parentElement);
            }}
            className={clsx("ah-chip", on && "ah-chip--selected", chip.dashed && !on && "ah-chip--dashed")}
          >
            {chip.label}
          </button>
        );
      })}
    </div>
  );
}

/** How long an example stands in the empty field before the next: time to read one line twice. */
export const EXAMPLE_MS = 5_000;
/** The beat between two examples: the old one fades out, then the new one in (components.css, `data-leaving`). */
const EXAMPLE_FADE_MS = 180;

/**
 * What a Hand says, typed as one thing: the title in the poster face and the details under it in
 * plain text, with no frame and no label between them, the way a note is written. The two are
 * two parts because the link treats them as two (docs/links.md: the title can stand in the
 * address, the details travel inside the link), and each has one way in:
 *
 * - Enter in the title goes on in the details, taking what stood after the caret with it;
 * - Backspace at the very start of the details goes back to the end of the title;
 * - text of several lines pasted or typed into the title is parted the same way: its first line
 *   stays, the rest goes to the head of the details.
 *
 * Both parts grow with what is in them (ui/Compose.tsx), so nothing typed is
 * ever out of sight. While the title is empty it shows an example of a question, and the examples
 * take turns: they are the landing's own set (screens/landing/examples.ts), so the range a visitor
 * saw there goes on here and one more place cannot drift from it. The turn waits while the title
 * has the focus (a hint that changes under the caret is in the way) and ends once something is
 * typed. The empty title is as tall as the tallest example, so a change of example moves nothing.
 */
export function Poster({
  title,
  details,
  onTitle,
  onDetails,
  disabled,
  titleMax,
  detailsMax,
  titleOver,
  detailsOver,
}: {
  title: string;
  details: string;
  onTitle: (title: string) => void;
  onDetails: (details: string) => void;
  disabled: boolean;
  /** The title field's hard stop, well past the cap: only a runaway paste is kept out. The cap itself is said in words. */
  titleMax: number;
  detailsMax: number;
  titleOver: boolean;
  detailsOver: boolean;
}) {
  const head = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const [focused, setFocused] = useState(false);
  const [turn] = useTurns(EXAMPLES.length, EXAMPLE_MS, title === "" && !focused);
  const [at, leaving] = useLate(turn, EXAMPLE_FADE_MS);
  // Where the caret goes once the parts are drawn again after a move between them.
  const going = useRef<"head-end" | "body-start">(undefined);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const go = (to: "head-end" | "body-start") => {
    going.current = to;
    redraw();
  };
  useEffect(() => {
    const to = going.current;
    going.current = undefined;
    if (to === "body-start") {
      body.current?.focus();
      body.current?.setSelectionRange(0, 0);
    } else if (to === "head-end") {
      const end = head.current?.value.length ?? 0;
      head.current?.focus();
      head.current?.setSelectionRange(end, end);
    }
  });

  /** The title keeps one line: what follows its first line break goes to the head of the details. */
  const part = (text: string) => {
    const cut = text.search(/\r?\n/);
    if (cut < 0) return onTitle(text);
    const rest = text.slice(cut).replace(/^\s+/, "");
    onTitle(text.slice(0, cut));
    if (rest) onDetails(details ? `${rest}\n${details}` : rest);
    go("body-start");
  };

  return (
    <Compose over={titleOver || detailsOver}>
      <ComposeText
        face="title"
        // The empty title has room for every example, so a change of example moves nothing.
        room={EXAMPLES.map((example) => t(titleKey(example)))}
          ref={head}
          id="raise-what"
          data-testid={TID.raise.what}
          value={title}
          disabled={disabled}
          maxLength={titleMax}
          placeholder={t(titleKey(EXAMPLES[at]!))}
          data-example={EXAMPLES[at]!.id}
          data-leaving={leaving ? "" : undefined}
          aria-describedby="raise-what-hint raise-what-count"
          aria-invalid={titleOver || undefined}
          enterKeyHint="next"
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(event) => part(event.target.value)}
          onKeyDown={(event) => {
            const field = event.currentTarget;
            if (event.key === "Enter" && !event.nativeEvent.isComposing) {
              // Enter goes on in the details, taking what stood after the caret with it.
              event.preventDefault();
              part(`${field.value.slice(0, field.selectionStart)}\n${field.value.slice(field.selectionEnd)}`);
            } else if (event.key === "ArrowDown" && field.selectionStart === field.value.length && field.selectionEnd === field.value.length) {
              event.preventDefault();
              go("body-start");
            }
          }}
          onPaste={(event) => {
            // A paste of several lines is parted here, before the field's own stop can cut it short.
            const pasted = event.clipboardData.getData("text");
            if (!/[\r\n]/.test(pasted)) return;
            event.preventDefault();
            const field = event.currentTarget;
            part(field.value.slice(0, field.selectionStart) + pasted + field.value.slice(field.selectionEnd));
          }}
        />
      <ComposeText
          ref={body}
          id="raise-details"
          data-testid={TID.raise.details}
          value={details}
          disabled={disabled}
          maxLength={detailsMax}
          placeholder={t("raise.details.placeholder")}
          aria-label={t("raise.details.label")}
          aria-describedby="raise-what-hint raise-details-count"
          aria-invalid={detailsOver || undefined}
          onChange={(event) => onDetails(event.target.value)}
          onKeyDown={(event) => {
            const field = event.currentTarget;
            const atStart = field.selectionStart === 0 && field.selectionEnd === 0;
            if (atStart && (event.key === "Backspace" || event.key === "ArrowUp")) {
              event.preventDefault();
              go("head-end");
            }
          }}
        />
    </Compose>
  );
}

const MODES: Mode[] = ["public", "unlisted", "dark"];
export const MODE_WORD: Record<Mode, string> = { public: "common.word.public", unlisted: "common.word.unlisted", dark: "common.word.dark" };

/**
 * The three visibility cards, from the most open to the most closed; which one is chosen at first
 * is the screen's to say, not the order's. The modes differ in two things. One is
 * whether the Hand may travel beyond the people the link is handed to: a public Hand's words are
 * all outside the link, so anyone may read, repost and list them, and choosing it is agreeing to
 * that (nothing in this build stores or lists public Hands; the card says what the asker allows,
 * not what the site does). The other is what stands open in the address itself (docs/links.md):
 * the title and the details, the title, or nothing, not even the Hand's number. Each card says
 * who the Hand reaches and what shows of it, as it is in this build: a public Hand's card says
 * that aHand is let to show it and help look, and that there are no lists yet, so it promises no
 * help the build does not give. What every mode shares is said once under them.
 */
export function Visibility({ mode, onMode }: { mode: Mode; onMode: (mode: Mode) => void }) {
  const name = useId();
  return (
    <fieldset className="ah-choices">
      <legend className="sr-only">{t("raise.who.label")}</legend>
      {MODES.map((each) => (
        <div key={each} className={clsx("ah-choice", mode === each && "ah-choice--on")}>
          <label className="ah-choice__head" data-testid={TID.raise.visibility} data-value={each}>
            <input type="radio" className="ah-choice__radio" name={name} value={each} checked={mode === each} onChange={() => onMode(each)} />
            <span className="flex flex-col gap-1">
              <span className="ah-choice__title">{t(MODE_WORD[each])}</span>
              <span className="ah-label">{t(`raise.who.${each}.site`)}</span>
            </span>
          </label>
        </div>
      ))}
    </fieldset>
  );
}

/**
 * What a messenger shows for this mode, as one message in a chat: a bubble with the link as its
 * text and, beside a rule, what a chat adds to a link, in the order most chats give it: the site's
 * name, the title and the line the preview service writes, then its picture. The picture is drawn
 * by the service's own code: the shared card (packages/card) built from the draft as it is typed,
 * scaled into the bubble. The message copies no one messenger. What each mode lets a preview say
 * is said where the mode is chosen, so it is not said again here. Nothing is fetched: before the
 * raise the Hand has no number, and the card never needed one. A hidden
 * Hand's address says nothing before `#`, so its preview is the card that names no Hand. The
 * address line is the shape the real one takes, cut short, on this build's chain. Where no server
 * writes previews (`PREVIEWS` false: a static test site) every link's preview is the site's own
 * name, and the block says so instead of promising a card it will not show.
 */
export function Unfurl({ mode, host, title, content, reward, decimals, token, expiry }: {
  mode: Mode;
  host: string;
  title: string;
  content: string;
  /** The reward in the token's smallest units; undefined until the amount is read. */
  reward: bigint | undefined;
  decimals: number;
  token: TokenConfig;
  /** The expiry, by the chain's clock; undefined while no block has arrived. */
  expiry: number | undefined;
}) {
  const lang = useLang() as Lang;
  const dark = useDarkTheme();
  const hidden = mode === "dark";
  const facts: HandFacts | undefined = hidden
    ? { kind: "generic" }
    : expiry === undefined || reward === undefined
      ? undefined
      : {
          kind: "hand",
          title: title || t("raise.who.untitled"),
          ...(mode === "public" && content ? { details: content } : {}),
          terms: {
            state: "open",
            ...(reward > 0n ? { amount: amountText(reward, { symbol: token.symbol, decimals, dollar: DOLLAR_KINDS.includes(token.kind) }, lang) } : {}),
            date: expiry,
          },
        };
  const meta = facts ? metaOf(facts, lang) : undefined;
  return (
    <div className="flex flex-col gap-2" data-testid={TID.raise.unfurl} data-mode={mode} data-previews={PREVIEWS ? "true" : "false"}>
      {/* One message in a chat: the link as its text, and under it what a chat adds to a link. */}
      <div className="ah-unfurl">
        <span className="ah-unfurl__link">{hidden ? `${host}/#E…` : `${host}/${config.chain.id}/…?d=…#E…`}</span>
        {!PREVIEWS ? (
          <div className="ah-unfurl__quote">
            <span className="ah-unfurl__title">{SITE_NAME}</span>
          </div>
        ) : facts && meta ? (
          <div className="ah-unfurl__quote">
            <span className="ah-unfurl__site">{SITE_NAME}</span>
            <span className="ah-unfurl__title" data-testid={TID.raise.unfurlTitle}>{meta.title}</span>
            <span className="ah-unfurl__desc">{meta.description}</span>
            <CardPicture model={cardModelOf(facts, lang, dark)} alt={meta.imageAlt} />
          </div>
        ) : (
          <p className="ah-note m-0">{t("common.time.offline")}</p>
        )}
      </div>
      {PREVIEWS ? null : <p className="ah-label m-0">{t("raise.who.noPreviews")}</p>}
    </div>
  );
}

/** The card at its own 1200×630, scaled to the width it is given, as a chat scales the picture. */
function CardPicture({ model, alt }: { model: CardModel; alt: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => setScale(element.clientWidth / CARD_WIDTH);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={box} className="ah-unfurl__image" role="img" aria-label={alt} data-testid={TID.raise.unfurlCard}>
      <div aria-hidden="true" style={{ transform: `scale(${scale})`, transformOrigin: "0 0" }}>
        <Card model={model} target="dom" family="var(--font-display)" marks={MARKS} />
      </div>
    </div>
  );
}

/** The lockup the header uses, the same files the service draws into its card. */
const MARKS = { light: "/ahand-mark-light.svg", dark: "/ahand-mark-dark.svg" };

/** Whether the page is in its dark theme now: the chosen one, else the device's (design/theme.ts). */
function useDarkTheme(): boolean {
  return useSyncExternalStore(subscribeTheme, () => currentTheme() === "dark", () => currentTheme() === "dark");
}

/** The site's own name: the title of index.html, all a preview shows where no server writes one. */
const SITE_NAME = "aHand";

/** A disclosure for controls: the kit's dashed mono toggle, its content in the page's own voice. */
export function Opens({ label, summary, children, testId }: { label: string; summary?: string; children: ReactNode; testId?: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="flex flex-col items-stretch gap-3">
      <button type="button" className="ah-disclose self-start" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)} data-testid={testId}>
        <span className="ah-disclose__toggle">{label}</span>
        {summary ? <span className="ah-disclose__summary">{summary}</span> : null}
        <span aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open ? (
        <div id={id} className="ah-panel flex flex-col gap-4">
          {children}
        </div>
      ) : null}
    </div>
  );
}
