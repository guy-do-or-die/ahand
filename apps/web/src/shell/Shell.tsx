import { Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

import { config, TESTNET } from "../config";
import { t } from "../i18n";
import { chainName } from "../i18n/common/chain";
import { shortAddress } from "../ui/format";
import { usePlace } from "../router";
import { TID } from "../testids";
import { LogIn } from "../ui/LogIn";
import { Logo } from "../ui/Logo";
import { PersonDisc } from "../ui/PersonDisc";
import { Sheet } from "../ui/Sheet";
import { ThemeToggle } from "../ui/ThemeToggle";
import { WindowNote } from "../wallet/WindowNote";
import { useComingBack, useWho } from "../wallet/who";
import { useLens } from "./lens";
import { Social } from "./Social";
import { Handy } from "./Handy";
import { LangSwitch } from "./LangSwitch";
import { lazyScreen } from "./lazyScreen";
import { LensToggle } from "./LensToggle";
import { askToEnter, doneEntering, showMe, useEntering, usePersonShown } from "./person";
import { Loading, Dots } from "../ui";

/** What stands in the sheet's place when its code can't load: a layer over the page, which stays as it was. */
function InSheet({ children }: { children: ReactNode }) {
  return (
    <Sheet label={t("common.person.sheet.other")} onClose={() => doneEntering(false)}>
      {children}
    </Sheet>
  );
}

/** The person sheet reads the chain and this device's store: it loads when first opened. */
const PersonSheet = lazyScreen(() => import("./PersonSheet"), InSheet);
const PersonEnter = lazyScreen(async () => ({ default: (await import("./PersonSheet")).PersonEnter }), InSheet);

/**
 * The frame every screen is mounted in: the header (the local ribbon, then lockup,
 * and the viewer's own button), the screen, and the footer (where else aHand is, then the language,
 * the lens and the theme switch side by side; under the lens only, "Do it without us" and Core's
 * address linking to /core).
 */


/** The test-money ribbon: on a local stand, and on a public test network (Base Sepolia) named by its network. */
export function Ribbon() {
  if (!TESTNET) return null;
  return (
    <div
      role="note"
      data-testid={TID.shell.ribbon}
      className="bg-[var(--sunken)] px-4 py-[6px] text-center text-[length:var(--fs-body-xs)] font-medium leading-[1.3]"
      style={{ color: "var(--ink-a70)" }}
    >
      {config.chain.local ? t("common.ribbon") : t("common.ribbon.testnet", { network: chainName(config.chain) })}
    </div>
  );
}

/**
 * Whether this device keeps a hand passed on from it. A Shake needs no account, so these are the
 * only hands that are someone's own with nobody logged in; a hand raised here belongs to the
 * account that raised it and is reached after logging in. Read from the device's store when the
 * place changes; the store's code is fetched only with no account connected, after the page is
 * drawn.
 */
function useDeviceHands(ask: boolean): boolean {
  const { path } = usePlace();
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!ask) return;
    let live = true;
    import("../store/db")
      .then(({ all }) => all("shaken"))
      .then(
        (passed) => live && setHas(passed.length > 0),
        () => undefined, // storage refused (a private window): nothing is kept here, so nothing to lead to
      );
    return () => {
      live = false;
    };
  }, [ask, path]);
  return ask && has;
}

/**
 * The viewer, in the header of every screen. With an account connected it is their mark, and it
 * opens their sheet (PersonSheet.tsx) over the page: the account and its money, the hands of this
 * device, this device's settings, the way out.
 *
 * With no account there is nobody to draw a mark for, and a head that opened a sheet of settings
 * told someone who came back to log in nothing. So the header says the way in in a word, and the
 * word opens it at once (shell/person.ts `askToEnter`), over the page it stands on. The language,
 * the theme and the proof are in the footer, as on every screen. A device that passed a hand on
 * without an account gets one quiet link to its hands.
 */
function Viewer() {
  // The frame's own copy of who is connected: reading it starts no wallet code (wallet/who.ts).
  const address = useWho();
  const comingBack = useComingBack();
  const hands = useDeviceHands(address === undefined && !comingBack);
  if (address === undefined && comingBack) {
    // Logged in and being let back in (wallet/who.ts): no "Log in" to press. The mark's place says
    // that the account is on its way: a disc of tone the mark's size with the three dots a
    // conversation shows while words are on their way. The language is the footer's, here as in
    // every other state of the header.
    return (
      <span className="ah-person-btn ah-person-btn--opening" role="status" aria-label={t("common.person.opening")} title={t("common.person.opening")} data-testid={TID.shell.comingBack}>
        <span className="ah-person-wait" aria-hidden="true">
          <Dots />
        </span>
      </span>
    );
  }
  if (address === undefined) {
    return (
      <>
        {hands ? (
          <a href="/my/shaken" className="ah-head-link" data-testid={TID.shell.myHands}>
            {t("common.word.myHands")}
          </a>
        ) : null}
        {/* The same control every screen asks to log in with (ui/LogIn.tsx), at the header's height. */}
        <LogIn place="header" onPress={askToEnter} testId={TID.shell.logIn} />
      </>
    );
  }
  return (
    <>
      <button type="button" className="ah-person-btn" aria-label={t("common.person.open")} aria-haspopup="dialog" data-testid={TID.shell.personOpen} data-value={address} onClick={showMe}>
        <PersonDisc address={address} size={28} />
      </button>
    </>
  );
}

/** The open person sheet, if any: drawn once for the whole app, over whatever screen is shown. */
function PersonHost() {
  const shown = usePersonShown();
  const entering = useEntering();
  if (!shown && !entering) return null;
  return <Suspense fallback={null}>{shown ? <PersonSheet shown={shown} /> : <PersonEnter />}</Suspense>;
}

/**
 * The banner landmark: the test-money ribbon (test networks only) above the row of the lockup and
 * the viewer. The ribbon stands inside the banner so that no content sits outside a landmark.
 */
export function Header() {
  const { path } = usePlace();
  return (
    <header data-testid={TID.shell.header}>
      <Ribbon />
      {/* The lockup, "My hands" and Log in fit one row on a phone of 360px. On a narrower one the
          row wraps, and the viewer's part stands under the lockup on the right, with nothing off the side. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2 sm:px-6 md:px-10">
        {/* Named by its text, not by aria-label: the lockup's letters sit in separate boxes around the
            hands, so the drawn word is hidden from assistive technology and the name is given whole. */}
        <a href="/" data-testid={TID.shell.logo} className="inline-flex min-h-11 items-center text-ink no-underline">
          {/* The lockup at a size that holds its own beside a screen's headline and beside the gesture's word
              that shares the header with it on a wide screen (design/components.css reads this header's
              height and sides): smaller on a phone, where the header's row is short. */}
          <span aria-hidden="true" className="inline-flex sm:hidden">
            <Logo size={32} />
          </span>
          <span aria-hidden="true" className="hidden sm:inline-flex">
            <Logo size={48} />
          </span>
          <span className="sr-only">{t("common.home")}</span>
        </a>
        <div className="ml-auto flex items-center gap-2">
          {/* The way to the open Hands, on the front page only: every other screen is about one Hand or its viewer. */}
          {path === "/" && config.lists?.length ? (
            <a href="/hands" className="ah-head-link" data-testid={TID.shell.openHands}>
              {t("common.word.openHands")}
            </a>
          ) : null}
          <Viewer />
        </div>
      </div>
    </header>
  );
}

/**
 * The footer's line under the lens only: "Core 0x0f05…9685", a quiet link to /core, the address in mono.
 *
 * The first build's line was "Unaudited · Core {core} · No owner · No fee" (the calm view without
 * the address). Since 2026-11-21: the footer drops "Unaudited", "No owner" and
 * "No fee" from both views, and only Core's address stays, under the lens. The warning is not lost: /core says
 * "Unaudited" in full (`core.unaudited`) and in its accepted limits.
 */
function CoreLine({ core }: { core: string }) {
  const MARK = "\u0000";
  const [before = "", after = ""] = t("common.lens.core", { core: MARK }).split(MARK);
  return (
    <span className="whitespace-nowrap">
      {before}
      <span className="ah-exact">{shortAddress(core)}</span>
      {after}
    </span>
  );
}

export function Footer() {
  const core = config.cores.canonical ?? config.cores.trusted.find((c) => c.chainId === config.chain.id)!.core;
  const link = "inline-flex min-h-11 items-center whitespace-nowrap text-[length:var(--fs-body-sm)] text-[color:var(--ink-a70)] underline decoration-[color:var(--ink-a30)] decoration-[1.5px] underline-offset-[5px] hover:text-ink";
  // Off the lens the footer is where else aHand is (shell/Social.tsx) and the three switches. The
  // lens adds its two: Core's line beside the switches, and "Do it without us" beside the links
  // out. Both stand in room the footer already has, so turning the lens on and off moves nothing:
  // in one row on a wide screen, and on a narrow one in a second row, the link under the marks and
  // Core's line under the switches, whose place is kept while the lens is off. The link keeps to
  // one line: on a phone of 320px its column is a little narrower than the words, and the room
  // before Core's line takes the rest.
  const lens = useLens();
  return (
    <footer data-testid={TID.shell.footer} className="mt-10 border-t border-solid border-[color:var(--ink-a10)] px-4 pb-6 pt-4 sm:px-6 md:px-10">
      <div className="flex items-start gap-x-6">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5">
          <Social />
          {lens ? (
            <a href="/without-us" data-testid={TID.shell.footerWithoutUs} className={link}>
              {t("common.footer.withoutUs")}
            </a>
          ) : null}
        </div>
        <span className="flex shrink-0 flex-col items-end lg:flex-row lg:items-center lg:gap-x-4">
          <span className="flex items-center gap-1 lg:order-2">
            <LangSwitch />
            <LensToggle />
            <span data-testid={TID.shell.theme}>
              <ThemeToggle />
            </span>
          </span>
          {lens ? (
            <a
              href="/core"
              data-testid={TID.shell.footerCore}
              className="inline-flex min-h-11 items-center text-[length:var(--fs-body-xs)] leading-[1.6] text-[color:var(--ink-a60)] no-underline hover:text-ink lg:order-1"
            >
              <CoreLine core={core} />
            </a>
          ) : (
            <span aria-hidden="true" className="block h-11 lg:hidden" />
          )}
        </span>
      </div>
    </footer>
  );
}

/** The page: the header (with the ribbon in it), the screen inside its error boundary, footer. */
export function Shell({ path, children }: { path: string; children: ReactNode }) {
  const main = useRef<HTMLElement>(null);
  const first = useRef(true);
  useEffect(() => {
    // After a move (not on the first load), bring a screen reader to the new screen.
    if (first.current) {
      first.current = false;
      return;
    }
    main.current?.focus({ preventScroll: true });
  }, [path]);
  // The footer waits only for a screen on its way in. Once the screen has stood at its own height the
  // footer is in its place, and a later read there (an account that comes in) does not move it off.
  useLayoutEffect(() => {
    const at = main.current!;
    at.dataset.arriving = "";
    const look = () => {
      if (at.querySelector("[data-holds]")) return;
      delete at.dataset.arriving;
      watch.disconnect();
    };
    const watch = new MutationObserver(look);
    watch.observe(at, { subtree: true, childList: true, attributeFilter: ["data-holds"] });
    const drawn = requestAnimationFrame(look);
    return () => {
      cancelAnimationFrame(drawn);
      watch.disconnect();
    };
  }, [path]);

  return (
    <div className="flex min-h-dvh flex-col bg-paper text-ink">
      <button
        type="button"
        onClick={() => main.current?.focus()}
        className="absolute left-2 top-2 z-50 -translate-y-24 rounded-[var(--r-control)] border-[1.5px] border-solid border-ink bg-card min-h-[44px] px-3 py-2 text-[length:var(--fs-body-sm)] text-ink focus:translate-y-0"
      >
        {t("common.skip")}
      </button>
      <Header />
      <main ref={main} id="main" tabIndex={-1} data-testid={TID.shell.main} className="flex-1 outline-none data-arriving:has-data-holds:min-h-dvh">
        {/* While a screen's code, or what the screen is for, is on its way (`data-holds`), this takes the window's height: a footer drawn in view would be pushed off by the screen the next moment, from under a press. */}
        <Suspense fallback={<Loading holds className="px-6 py-12 md:px-10">{t("common.loading")}</Loading>}>{children}</Suspense>
      </main>
      <Footer />
      <PersonHost />
      <Handy path={path} />
      <WindowNote />
    </div>
  );
}
