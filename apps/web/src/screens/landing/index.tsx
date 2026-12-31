import { useId, useRef, useState, type FormEvent } from "react";

import { LINK_OPTIONS } from "../../chain/paths";
import { config } from "../../config";
import { pathFromThere } from "../../elsewhere";
import { originHere } from "../../here";
import { t, useLang } from "../../i18n";
import { navigate } from "../../router";
import { remember } from "../../store/memory";
import { TID } from "../../testids";
import { ErrorBand, GestureEmoji, GestureWord, SwipeButton, useLens, useOpenOne, type GestureKind } from "../../ui";
import { peekHeld } from "../print/link";
import { readPaste, type Paste } from "./paste";
import { Sample } from "./Sample";
import "./landing.css";

/**
 * The landing `/`: what this is in one breath, the one way in a newcomer has
 * (raise a hand), and beside them a Hand as the person it reaches sees it, so the page shows the
 * thing and does not only describe it. Then the four gestures a Hand is made of, each with the
 * one thing a newcomer asks next. Each gesture turns over to Core's own
 * function, so the plain sentence and the exact call are one object. One's own hands
 * are a tap away on every screen (the header's button), and doing it without the site is in every
 * screen's footer, so neither is repeated here. Someone who holds a link opens it as any link;
 * the box to paste one is folded into one quiet line after the gestures, for where there is
 * no address bar to paste into. A pasted link is held in this tab's memory only and opened by the
 * Hand view.
 */

/** The four gestures a Hand is made of; the tip is given beside a Hand, not one of its own steps. */
type Gesture = Exclude<GestureKind, "tip" | "down">;
const GESTURES: readonly Gesture[] = ["raise", "shake", "give", "thank"];

/** The three old habits the product stands on: a friend's word, a short chain of people, help that goes on. */
const WHY = ["mouth", "six", "forward"] as const;

/**
 * Where a habit's line leads a reader who wants the habit itself: the article in the English
 * Wikipedia, in every language. Not every language has an article on each (Russian has none on
 * paying it forward), and one place for all keeps the three alike; the link's words say it is the
 * English one. The build's audit lists where such links may lead (tests/bundle/audit.ts, READING_LINKS).
 */
const WHY_HREF: Record<(typeof WHY)[number], string> = {
  mouth: "https://en.wikipedia.org/wiki/Word_of_mouth",
  six: "https://en.wikipedia.org/wiki/Six_degrees_of_separation",
  forward: "https://en.wikipedia.org/wiki/Pay_it_forward",
};

/**
 * One habit of the statement, under the name its article has: its line opens two sentences that
 * tie it to a hand and a link to that article. One stands open at a time (ui/open-one.ts).
 */
function Habit({ idea }: { idea: (typeof WHY)[number] }) {
  const { id, open, toggle } = useOpenOne("landing-why", { drawsItself: true });
  return (
    <li data-value={idea} data-open={open}>
      <button type="button" className="lp-why__line lp-why__habit" aria-expanded={open} aria-controls={id} onClick={toggle}>
        {t(`landing.why.${idea}`)}
      </button>
      {/* Always in the page, so it can unfold: shut, it is hidden from sight, from the keyboard and
          from a screen reader alike (`visibility`, in the landing's styles). */}
      <div id={id} className="lp-why__fold">
        <div className="lp-why__more">
          <p className="lp-why__lead">{t(`landing.why.${idea}.more`)}</p>
          {/* The way out to read about the habit itself, named by where it leads. */}
          <a href={WHY_HREF[idea]} target="_blank" rel="noopener noreferrer" className="lp-why__out">
            {t(`landing.why.${idea}.out`)}
          </a>
        </div>
      </div>
    </li>
  );
}

/** When each card's gesture moves in the five-second round: after the raise button's hand, one after another. */
const TURN: Record<Gesture, number> = { raise: 2.2, shake: 2.8, give: 3.4, thank: 4 };

/** The way to the open Hands, on the card of whoever came to help. Only where the build has a list to show. */
function ToHands() {
  return (
    <a href="/hands" className="lp-flip__link" data-testid={TID.landing.hands}>
      {t("landing.hands")}
    </a>
  );
}

/** Core's own names, never translated: the call each gesture ends in. */
const CORE_WORDS: Record<Gesture, string[]> = {
  raise: ["raise(token, reward, expiry, rootKey, payoutGasK, minClaimBps, dataHash)", "  → handId"],
  shake: ["Shake { nextKey, payee, claimBps, nextClaimBps, dataHash }", "checkRoute(handId, signedShakes)", "  → (lastKey, claimBps, routeHash)"],
  give: ["Give { signer, payee, claimBps, routeHash, dataHash }", "checkGive(handId, signedShakes, signedGive)", "  → giveHash"],
  thank: ["thank(handId, signedShakes, signedGive, dataHash)", "refund(handId)"],
};

function GestureCard({ gesture }: { gesture: Gesture }) {
  const lens = useLens();
  // Under the lens a card turns over when it is pressed: it starts on its front, as in the calm view.
  const [open, setOpen] = useState(false);
  const backId = useId();
  const front = useRef<HTMLButtonElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  // A press on a card plays its gesture again, at once: the card answers the hand that touched it.
  const [played, setPlayed] = useState(0);
  // Beside the face, not in it: under the lens the face is a button, and a link cannot stand in one.
  const link = gesture === "give" && !!config.lists?.length;
  const turn = (to: boolean) => {
    setOpen(to);
    // The side that was pressed turns away; the hand that pressed it lands on the other side.
    requestAnimationFrame(() => (to ? back : front).current?.focus({ preventScroll: true }));
  };
  // Core's call on the back is proof: in the calm view the card is its sentence and does not turn.
  if (!lens) {
    return (
      <li className="lp-flip" data-open={false} data-link={link || undefined} data-testid={TID.landing.gesture} data-value={gesture} data-played={played}>
        {/* The press is a pointer's small pleasure and nothing more: the card says the same to a keyboard and a screen reader without it. */}
        <div className="lp-flip__face lp-flip__front" onClick={() => setPlayed((n) => n + 1)}>
          {/* A new element each time, so the motion starts from its first frame; once pressed it moves at the start of its round. */}
          <GestureWord kind={gesture} />
          <GestureEmoji key={played} kind={gesture} turn={played > 0 ? 0 : TURN[gesture]} className="lp-flip__emoji" />
          {/* When a reader makes this gesture: a visitor in any role finds their own card by it. */}
          <span className="lp-flip__when">{t(`landing.${gesture}.when`)}</span>
          <span className="text-[length:var(--fs-card-title)] font-extrabold leading-[1.15] tracking-[-0.015em]">{t(`landing.${gesture}.say`)}</span>
          <span className="lp-flip__more">{t(`landing.${gesture}.more`)}</span>
        </div>
        {link ? <ToHands /> : null}
      </li>
    );
  }
  return (
    <li className="lp-flip" data-open={open} data-link={link || undefined} data-testid={TID.landing.gesture} data-value={gesture}>
      <button ref={front} type="button" className="lp-flip__face lp-flip__front" aria-expanded={open} aria-controls={backId} onClick={() => turn(!open)}>
        <GestureWord kind={gesture} />
        <GestureEmoji kind={gesture} turn={TURN[gesture]} className="lp-flip__emoji" />
        {/* When a reader makes this gesture: a visitor in any role finds their own card by it. */}
          <span className="lp-flip__when">{t(`landing.${gesture}.when`)}</span>
          <span className="text-[length:var(--fs-card-title)] font-extrabold leading-[1.15] tracking-[-0.015em]">{t(`landing.${gesture}.say`)}</span>
        <span className="lp-flip__more">{t(`landing.${gesture}.more`)}</span>
        <span className="lp-flip__turn" aria-hidden="true">
          ↻ {t("landing.turn")}
        </span>
      </button>
      {link && !open ? <ToHands /> : null}
      <div id={backId} className="lp-flip__face lp-flip__back" aria-hidden={!open}>
        <p className="ah-meta m-0">{t("landing.lens.back")}</p>
        <pre className="lp-flip__code">{CORE_WORDS[gesture].join("\n")}</pre>
        <p className="ah-label m-0">{t(`landing.lens.${gesture}`)}</p>
        <button ref={back} type="button" className="lp-flip__turn" tabIndex={open ? 0 : -1} onClick={() => turn(false)}>
          ↺ {t("landing.turnBack")}
        </button>
      </div>
    </li>
  );
}

/** The hero line, with the words the brand covers mark in amber. */
function Hero() {
  const [pre, marked, post] = t("landing.hero.line").split("*");
  return (
    <h1
      data-testid={TID.landing.hero}
      className="m-0 text-[length:var(--fs-title-m-lg)] font-extrabold leading-[1.12] tracking-[-0.035em] md:text-[length:var(--fs-hero)]"
    >
      <span className="block">{t("landing.hero.lead")}</span>
      <span className="block">
        {pre}
        <mark className="lp-mark">{marked}</mark>
        {post}
      </span>
    </h1>
  );
}

type Said = { kind: "empty" } | { kind: "bad" } | { kind: "foreign"; paste: Extract<Paste, { kind: "address" | "public" }> };

/**
 * The path here of an address's: the other site's Hands keep their network, the one their link names
 * when there is a link, and any other site's path stays as it is.
 */
function pathHere(origin: string, path: string, fragment: string): string {
  return origin === config.elsewhere?.site ? pathFromThere(config.elsewhere, config.chain.id, path, peekHeld(fragment, LINK_OPTIONS)?.chainId) : path;
}

/** Holds what was pasted in this tab's memory and goes to the Hand view. */
function openPaste(paste: Paste): void {
  const site = originHere();
  if (paste.kind === "link") {
    remember({ before: `${site}/h/`, fragment: paste.fragment, via: "paste" });
    navigate("/h/");
  } else if (paste.kind === "address") {
    remember({ before: paste.before, fragment: paste.fragment, via: "paste" });
    navigate(paste.to);
  } else if (paste.kind === "public") {
    navigate(paste.to);
  }
}

function OpenLink() {
  const [text, setText] = useState("");
  const [said, setSaid] = useState<Said>();
  const [open, setOpen] = useState(false);
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const paste = readPaste(text, originHere(), pathHere);
    if (paste.kind === "empty" || paste.kind === "bad") return setSaid({ kind: paste.kind });
    if ((paste.kind === "address" || paste.kind === "public") && paste.foreign) return setSaid({ kind: "foreign", paste });
    openPaste(paste);
  };
  // Folded, the row is one question. Someone with a link in hand opens the box; nobody else meets it.
  if (!open) {
    return (
      <section className="lp-paste lp-paste--folded" aria-label={t("landing.open.title")}>
        <button
          type="button"
          className="lp-paste__ask"
          aria-expanded={false}
          data-testid={TID.landing.openAsk}
          onClick={() => {
            setOpen(true);
            requestAnimationFrame(() => input.current?.focus());
          }}
        >
          {t("landing.open.ask")}
        </button>
      </section>
    );
  }
  return (
    <section className="lp-paste flex flex-col gap-2" aria-label={t("landing.open.title")}>
      <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3" noValidate>
        <label htmlFor={inputId} className="lp-paste__label">
          {t("landing.open.title")}
        </label>
        <input
          ref={input}
          id={inputId}
          data-testid={TID.landing.openInput}
          className="ah-input min-h-[44px] min-w-0 flex-1 font-mono text-[length:var(--fs-mono-md)]"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setSaid(undefined);
          }}
          aria-invalid={said?.kind === "bad" || said?.kind === "empty" ? true : undefined}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          inputMode="url"
          placeholder="https://…/#…"
        />
        <button type="submit" data-testid={TID.landing.openSubmit} className="ah-quiet min-h-[44px] self-start sm:self-auto">
          {t("landing.open.go")}
        </button>
      </form>
      {said?.kind === "empty" ? <ErrorBand what={t("landing.open.empty")} /> : null}
      {said?.kind === "bad" ? <ErrorBand what={t("landing.open.bad")} code="LINK · MALFORMED" /> : null}
      {said?.kind === "foreign" ? (
        <div className="flex flex-col gap-3 border-t-[length:var(--bw-hair)] border-[color:var(--ink-a12)] pt-3" data-testid={TID.landing.otherSite} role="status">
          <p className="m-0 text-[length:var(--fs-body-lg)] font-semibold leading-snug">{t("landing.open.otherSite", { host: said.paste.host })}</p>
          <button
            type="button"
            onClick={() => openPaste(said.paste)}
            className="inline-flex min-h-[48px] items-center justify-center self-start rounded-[var(--r-btn)] border-0 bg-[color:var(--amber)] px-5 font-bold text-[color:var(--on-amber)]"
          >
            {t("landing.open.here")}
          </button>
        </div>
      ) : null}
    </section>
  );
}

export default function LandingScreen() {
  useLang(); // re-render on a language switch
  return (
    <section className="mx-auto flex w-full max-w-[1120px] flex-col gap-20 px-6 pb-14 pt-8 md:gap-24 md:px-10 md:pt-14" data-screen="landing">
      {/* The raised hand stands on the button below and on the first gesture's card: a third one over the headline said nothing more. */}
      <div className="lp-hero">
        <div className="lp-hero__say flex flex-col gap-6">
          <header className="flex flex-col gap-5">
            <Hero />
            <p className="m-0 max-w-[560px] text-[length:var(--fs-body-xl)] leading-[1.45]">{t("landing.lead")}</p>
          </header>
          <div className="flex flex-col gap-3 sm:max-w-[420px]">
            <SwipeButton gesture="raise" className="w-full" data-testid={TID.landing.raise} aria-describedby="landing-raise-note" onClick={() => navigate("/raise")}>
              {t("landing.raise")}
            </SwipeButton>
            <p id="landing-raise-note" className="lp-hero__note m-0">
              {t("landing.raise.note")}
            </p>
          </div>
        </div>
        <Sample />
      </div>

      <section className="flex flex-col gap-4" aria-labelledby="landing-how">
        <h2 id="landing-how" className="m-0 text-[length:var(--fs-card-title-lg)] font-extrabold leading-[1.1] tracking-[-0.02em]">
          {t("landing.how")}
        </h2>
        <ol className="lp-gestures m-0 grid list-none grid-cols-1 gap-4 p-0 sm:grid-cols-2 lg:grid-cols-4">
          {GESTURES.map((gesture) => (
            <GestureCard key={gesture} gesture={gesture} />
          ))}
        </ol>
      </section>

      {/* What the product stands on, as one statement in a title's size: three habits older than any
          network in a quiet tone, and what is new about them in full. The habits are sayings a
          reader knows, so none is explained until it is pressed. */}
      <section className="lp-why" aria-labelledby="landing-why" data-testid={TID.landing.why}>
        <h2 id="landing-why" className="sr-only">
          {t("landing.why")}
        </h2>
        <ul className="lp-why__list">
          {WHY.map((idea) => (
            <Habit key={idea} idea={idea} />
          ))}
        </ul>
        {/* What is new about the three, and the way to the whitepaper: what aHand stands on in full. */}
        <a href="/paper" className="lp-why__line lp-why__now" data-testid={TID.landing.paper}>
          {t("landing.why.now")}
        </a>
      </section>

      <div className="max-w-[720px]">
        <OpenLink />
      </div>
    </section>
  );
}
