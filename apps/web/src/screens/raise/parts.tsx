import { useEffect, useId, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
import { amountText, cardModelOf, DOLLAR_KINDS, metaOf, type CardModel, type HandFacts, type Lang } from "@ahand/card";
import { Card, CARD_WIDTH } from "@ahand/card/Card";

import { config, PREVIEWS } from "../../config";
import type { TokenConfig } from "../../config/schema";
import { clsx } from "../../lib/clsx";
import { useLate, useTurns } from "../../lib/turns";
import type { Mode } from "../../store/db";
import { t, useLang } from "../../i18n";
import { setCardInk, useCardInk } from "../../shell/card-ink";
import { TID } from "../../testids";
import { Compose, ComposeText } from "../../ui/Compose";
import { ThemeToggle } from "../../ui/ThemeToggle";
import darkMark from "../../ui/marks/dark.svg";
import handMark from "../../ui/marks/hand-raised.png";
import thankMark from "../../ui/marks/hands-thank.png";
import lightMark from "../../ui/marks/light.svg";
import { EXAMPLES, titleKey } from "../landing/examples";
import { linkShape } from "./link-shape";

/**
 * Small pieces of the raise screen: the visibility cards, the chat preview and the plain
 * disclosure that holds controls (the kit's Disclose holds evidence only).
 */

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
 *   stays, the rest goes to the head of the details;
 * - text put into the title at once that the title has no room for starts the details whole: it is
 *   never cut to the title's length.
 *
 * Both parts grow with what is in them (ui/Compose.tsx), so nothing typed is
 * ever out of sight. While the title is empty it shows an example of a question, and the examples
 * take turns: they are the landing's own set (screens/landing/examples.ts), so the range a visitor
 * saw there goes on here and one more place cannot drift from it. The turn waits while the title
 * has the focus (a hint that changes under the caret is in the way) and ends once something is
 * typed. The empty title is as tall as the tallest example, so a change of example moves nothing.
 *
 * An answer is typed the same way on /give (`fields`): its first line, which goes at once with the
 * Give, set as a Hand's title is, and the details under it, which wait for the asker's reply. There
 * the first line has one fixed hint and no turning examples, and the ids and the words are the
 * answer's own.
 */
export interface PosterFields {
  head: { id: string; testId: string; describedBy: string; placeholder: string };
  body: { id: string; testId: string; describedBy: string; placeholder: string; label: string };
}

const RAISE_FIELDS: PosterFields = {
  head: { id: "raise-what", testId: TID.raise.what, describedBy: "raise-what-hint raise-what-count", placeholder: "" },
  body: { id: "raise-details", testId: TID.raise.details, describedBy: "raise-what-hint raise-details-count", placeholder: "raise.details.placeholder", label: "raise.details.label" },
};

export function Poster({
  title,
  details,
  onTitle,
  onDetails,
  titleMax,
  detailsMax,
  titleOver,
  detailsOver,
  fields,
}: {
  title: string;
  details: string;
  onTitle: (title: string) => void;
  onDetails: (details: string) => void;
  /** The title field's hard stop, well past the cap: only a runaway paste is kept out. The cap itself is said in words. */
  titleMax: number;
  detailsMax: number;
  titleOver: boolean;
  detailsOver: boolean;
  /** Another form's own ids and words (an answer on /give); a Hand's, with its turning examples, by default. */
  fields?: PosterFields;
}) {
  const look = fields ?? RAISE_FIELDS;
  const examples = fields === undefined;
  const head = useRef<HTMLTextAreaElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const [focused, setFocused] = useState(false);
  // A press in the details, told apart from a Tab, which must still be able to leave the block.
  const pressed = useRef(false);
  const [turn] = useTurns(EXAMPLES.length, EXAMPLE_MS, examples && title === "" && !focused);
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

  /** Text put into the title at once: a first line the title has no room for starts the details, instead of losing its end. */
  const put = (field: HTMLTextAreaElement, text: string) => {
    const before = field.value.slice(0, field.selectionStart);
    const rest = text + field.value.slice(field.selectionEnd);
    const fits = (before + rest).split(/\r?\n/, 1)[0]!.length <= titleMax;
    part(fits ? before + rest : `${before}\n${rest}`);
  };

  return (
    <Compose over={titleOver || detailsOver}>
      <ComposeText
        face="title"
        // The empty title has room for every example, so a change of example moves nothing.
        {...(examples ? { room: EXAMPLES.map((example) => t(titleKey(example))) } : {})}
          ref={head}
          id={look.head.id}
          data-testid={look.head.testId}
          value={title}
          maxLength={titleMax}
          placeholder={examples ? t(titleKey(EXAMPLES[at]!)) : t(look.head.placeholder)}
          data-example={examples ? EXAMPLES[at]!.id : undefined}
          data-leaving={examples && leaving ? "" : undefined}
          aria-describedby={look.head.describedBy}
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
            // A paste of several lines, or past the title's room, is parted here, before the field's own stop can cut it short.
            const pasted = event.clipboardData.getData("text");
            const field = event.currentTarget;
            const room = titleMax - field.value.length + field.selectionEnd - field.selectionStart;
            if (!/[\r\n]/.test(pasted) && pasted.length <= room) return;
            event.preventDefault();
            put(field, pasted);
          }}
          onBeforeInput={(event) => {
            // An Android keyboard puts its clipboard in as typing, with no paste to catch.
            const typed = (event.nativeEvent as InputEvent).data ?? "";
            if (typed.length <= titleMax) return;
            event.preventDefault();
            put(event.currentTarget, typed);
          }}
        />
      <ComposeText
          ref={body}
          id={look.body.id}
          data-testid={look.body.testId}
          value={details}
          maxLength={detailsMax}
          placeholder={t(look.body.placeholder)}
          aria-label={t(look.body.label)}
          aria-describedby={look.body.describedBy}
          aria-invalid={detailsOver || undefined}
          onChange={(event) => onDetails(event.target.value)}
          onPointerDown={() => {
            pressed.current = true;
          }}
          onPointerCancel={() => {
            // A touch that became a scroll brings no focus.
            pressed.current = false;
          }}
          onFocus={() => {
            // The details go on from the title, so a press in the empty block starts in the title.
            // Details already written stay theirs to select and move up.
            if (pressed.current && title.trim() === "" && details.trim() === "") go("head-end");
            pressed.current = false;
          }}
          onBlur={() => {
            // A press inside the details while they had the caret brought no focus to spend it on.
            pressed.current = false;
          }}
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

const MODES: Mode[] = ["public", "unlisted", "hidden"];
export const MODE_WORD: Record<Mode, string> = { public: "common.word.public", unlisted: "common.word.unlisted", hidden: "common.word.hidden" };

/**
 * The three visibility cards, from the most open to the most closed; which one is chosen at first
 * is the screen's to say, not the order's. The modes differ in two things. One is
 * whether the Hand may travel beyond the people the link is handed to: a public Hand's words are
 * all outside the link, so anyone may read, repost and list them, and choosing it is agreeing to
 * that (nothing in this build stores or lists public Hands; the card says what the raiser allows,
 * not what the site does). The other is what stands open in the address itself (docs/links.md):
 * the title and the details, the title, or nothing, not even the Hand's number. Each card says
 * who the Hand reaches and what shows of it: a public Hand's card says what the raiser allows
 * (aHand is let to show it and help look for an answer), not what the site does today. What
 * every mode shares is said once under them.
 */
export function Visibility({ mode, onMode }: { mode: Mode; onMode: (mode: Mode) => void }) {
  const name = useId();
  // One line under a control (docs/phone.md): the chosen way says what it does, the other two are
  // their names until one is chosen.
  return (
    <fieldset className="ah-choices">
      <legend className="sr-only">{t("raise.who.label")}</legend>
      {MODES.map((each) => (
        <div key={each} className={clsx("ah-choice", mode === each && "ah-choice--on")}>
          <label className="ah-choice__head" data-testid={TID.raise.visibility} data-value={each}>
            <input type="radio" className="ah-choice__radio" name={name} value={each} checked={mode === each} onChange={() => onMode(each)} />
            <span className="flex flex-col gap-1">
              <span className="ah-choice__title">{t(MODE_WORD[each])}</span>
              {mode === each ? <span className="ah-label">{t(`raise.who.${each}.site`)}</span> : null}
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
 * address line is the link itself, cut short, with nothing of what stands after `#`
 * (`linkShape`); before there is one, only the site's name. Where no server
 * writes previews (`PREVIEWS` false: a static test site) every link's preview is the site's own
 * name, and the block says so instead of promising a card it will not show.
 */
export function Unfurl({ mode, host, address, title, content, reward, decimals, token, expiry }: {
  mode: Mode;
  host: string;
  /** The link the screen hands over; undefined until it is made. */
  address?: string | undefined;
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
  const ink = useCardInk();
  const hidden = mode === "hidden";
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
        <span className="ah-unfurl__link">{linkShape(host, address)}</span>
        {!PREVIEWS ? (
          <div className="ah-unfurl__quote">
            <span className="ah-unfurl__title">{SITE_NAME}</span>
          </div>
        ) : facts && meta ? (
          <div className="ah-unfurl__quote">
            <span className="ah-unfurl__site">{SITE_NAME}</span>
            <span className="ah-unfurl__title" data-testid={TID.raise.unfurlTitle}>{meta.title}</span>
            <span className="ah-unfurl__desc">{meta.description}</span>
            {/* On paper or on ink by the sender's own choice below, in either theme of this page: the
                service cannot know a chat's theme, so the picture is what the receiver will see. */}
            <CardPicture model={cardModelOf(facts, lang, ink)} alt={meta.imageAlt} />
          </div>
        ) : (
          <p className="ah-note m-0">{t("common.time.offline")}</p>
        )}
      </div>
      {/* The picture's ground is the sender's: the page's own light-or-dark switch, flipped for the picture alone. */}
      {PREVIEWS && facts && meta ? (
        <div className="flex items-center gap-1">
          <ThemeToggle dark={ink} onFlip={() => setCardInk(!ink)} label={t("raise.who.ground")} testId={TID.raise.unfurlGround} className="-ml-[14px]" />
          <span className="ah-label -ml-2" aria-live="polite" data-testid={TID.raise.unfurlGroundSaid} data-value={ink ? "ink" : "paper"}>
            {t(ink ? "raise.who.ground.dark" : "raise.who.ground.light")}
          </span>
        </div>
      ) : null}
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
const MARKS = { light: lightMark, dark: darkMark, hand: handMark, thank: thankMark };

/** The site's own name: the title of index.html, all a preview shows where no server writes one. */
const SITE_NAME = "aHand";

