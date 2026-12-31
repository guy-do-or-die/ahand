import "./design/index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./app";
import { countCrash, startCounting, tally } from "./count";
import { initLang, preloadLang } from "./i18n";
import { startKeeping } from "./keep";
import { restoreCarriedLink } from "./link-carry";
import { intakeLink, startIntake } from "./link-intake";
import { framed, inWebClient, launchedLink, miniApp, miniAppAtLast, miniAppBack, miniAppReady } from "./miniapp";
import { stillDelivering } from "./screens/give/waiting";
// Here for a log out on any screen: words typed on /raise and kept in this tab go with it.
import "./screens/raise/kept";
import { initLens, listenForLensKey } from "./shell/lens";
import { initCardInk } from "./shell/card-ink";
import { initNames } from "./names";
import { initAskUnlock } from "./store/keys";
import { applyTheme, watchTheme } from "./shell/theme";
import { keepFocusFromZooming } from "./shell/viewport";
import { all, escrowStamps, loadPrefs, outboxStore, type Prefs } from "./store/db";
import { clientMayEnter, wayPresses } from "./wallet/last-way";
import { privyMarked, privyReturning } from "./wallet/privy-mark";
import { walletMarked } from "./wallet/wallet-mark";
import { setComingBack, whoNow } from "./wallet/who";
import { keepStoreKeysOf, openCarried, takeCarriedKeys } from "./store/key-carry";

/** Set by the build from the configuration's `privy` (vite.config.ts); false or absent: nothing of Privy runs. */
declare const __AHAND_PRIVY__: boolean | undefined;

/**
 * Boot, in this order: take the link out of the address bar first (before anything waits), then
 * take out a link carried across a social login (link-carry.ts: erased on every load, put back
 * into memory only on the way back from Google, Apple or X), start
 * fetching the device language's words, read this device's preferences (language, lens, theme;
 * none where storage is refused), load the chosen language's words, then render. React's own error reports are silenced: an error can carry text from a link, and
 * nothing of a link may reach the console. A build that counts takes the error's class and place from it, never its text (count.ts).
 */
async function boot(): Promise<void> {
  startIntake();
  startCounting();
  keepFocusFromZooming();
  restoreCarriedLink();
  preloadLang();
  // Storage that never answers (a blocked upgrade, a locked-down profile) must not hold the page.
  const slow = new Promise<Prefs>((resolve) => setTimeout(() => resolve({}), 1500));
  const loaded = loadPrefs().catch((): Prefs => ({}));
  const prefs: Prefs = await Promise.race([loaded, slow]);
  await initLang(prefs.lang);
  initLens(prefs.lens);
  initCardInk(prefs.cardInk);
  initAskUnlock(prefs.askUnlock);
  // A choice to be asked on every visit holds once storage answers, however late (store/keys.ts also reads it before it keeps anything).
  void loaded.then((late) => late.askUnlock === true && initAskUnlock(true));
  // Names turned off hold once storage answers, however late: no index is asked before it does (names.ts).
  initNames(prefs, loaded);
  applyTheme(prefs.theme);
  watchTheme();
  listenForLensKey();

  createRoot(document.getElementById("root")!, {
    onCaughtError: countCrash,
    onUncaughtError: countCrash,
    onRecoverableError: () => undefined,
  }).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  void joinMiniApp();
  void resumeOutbox();
  void resumeHeld();
  void sweepCopies();
  void tendLinks();
  void restoreLogin();
  startKeeping();
}

/** How long the frame waits, with no "Log in", for a client to let the person in with its own account (it is asked after that too). */
const MINIAPP_WAIT_MS = 4_000;
/** The same in Farcaster's web client for Privy to let back in who logged in by email: its code loads first. */
const PRIVY_WAIT_MS = 10_000;
/** How long the splash waits for a phone app to hand its Back over. */
const BACK_WAIT_MS = 700;
const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Inside a Farcaster client (miniapp.ts): tell the client the page is drawn, take in the link the
 * cast carried when the client opened its address without the part after `#`, and let the person in
 * with the client's own account where the client gives it without asking (no window of the client's
 * as a Hand opens: "Log in" or an action asks). All of it waits for the client's answer however
 * late it comes. Outside a client nothing of this loads. In Farcaster's web client someone whose
 * last way in was the email is let in by it instead (`restoreLogin`), and someone who logged out
 * is not let in at all (wallet/last-way.ts).
 */
async function joinMiniApp(): Promise<void> {
  if (!(await miniAppAtLast())) return;
  // Back is asked for under the splash, which a client that loads the app again for it then hides.
  void Promise.race([miniAppBack(), pause(BACK_WAIT_MS)]).then(miniAppReady);
  const link = await launchedLink();
  if (link) intakeLink(link);
  if (!clientMayEnter()) return;
  // Until this ends the frame draws no "Log in": the person is being let in. A client may first ask
  // the person which account its mini apps use (Farcaster's web client does, once) and never answer
  // while that is open: after a while "Log in" comes back, and the connection lands whenever it does.
  // A phone app opened afresh may give no account at first: it is asked again after that, more and
  // more rarely, and whenever the app is shown again (`watchMiniApp`), so its "Log in" goes by itself.
  setComingBack(true);
  try {
    const { watchMiniApp } = await import("./wallet/state");
    await Promise.race([watchMiniApp(MINIAPP_WAIT_MS), pause(MINIAPP_WAIT_MS)]);
  } catch {
    // The code failed to load: "Log in" offers the client's account.
  } finally {
    setComingBack(false);
  }
}

/**
 * A person who logged in on this browser stays logged in. With the mark of a Privy session
 * (wallet/privy-mark.ts) Privy loads once the page is idle and lets them back in without a window;
 * coming back from a social login, at once. With the mark of a browser wallet
 * (wallet/wallet-mark.ts), where nobody came back by Privy, that wallet lets them back in, also
 * without a window, if it still gives this site an account. Without either, nothing loads for it here.
 */
async function restoreLogin(): Promise<void> {
  // What a reload of this tab carried of an account's store key is taken out, and erased, on
  // every load (store/key-carry.ts); it is used only while someone is on their way back in.
  const carried = takeCarriedKeys();
  // A way pressed from here on wins over whatever comes back by itself (wallet/last-way.ts).
  const since = wayPresses();
  const marked = walletMarked() !== undefined;
  // Until this ends the frame draws no "Log in": the person is logged in, and is being let back in.
  // Outside a frame it is set at once. In a frame it waits for the answer whether this is a client's
  // (joinMiniApp holds "Log in" there while the client's account comes in, and is not to be cut short).
  const early = !framed() && (marked || privyMarked() || privyReturning());
  if (early) setComingBack(true);
  const privy = await privyComesBack();
  // Inside a Farcaster client the client's account is the way in, never a browser wallet
  // (wallet/config.ts). A phone wallet's own browser is framed too, and is not a client.
  const wallet = marked && !(framed() && (await miniApp()));
  if (!privy && !wallet) {
    if (early) setComingBack(false);
    return;
  }
  const returning = privyReturning();
  setComingBack(true);
  // What the device keeps for them opens at once; their keys still wait for the confirmation.
  await openCarried(carried).catch(() => undefined);
  try {
    const { restoreSession, restoreWallet } = await import("./wallet/state");
    // In a client's frame a slow Privy does not hold "Log in": its other way in works without Privy.
    if (privy) await (inWebClient() ? Promise.race([restoreSession(since), pause(PRIVY_WAIT_MS)]) : restoreSession(since));
    // The Privy session was the last way in; where it is gone, the wallet marked before it is tried.
    if (wallet && !whoNow()) await restoreWallet(since);
    if (returning && whoNow()) tally("logged-in", "social");
  } catch {
    // The code failed to load: the person presses "Log in" again.
  } finally {
    // Nobody came in, or another account did: a carried key is not theirs to read with.
    keepStoreKeysOf(whoNow());
    setComingBack(false);
  }
}

/** Whether a Privy session may come back on this page: the build has Privy, this is not a phone app's frame, and its mark or a social login's way back is here. */
async function privyComesBack(): Promise<boolean> {
  if (typeof __AHAND_PRIVY__ !== "boolean" || !__AHAND_PRIVY__) return false;
  // In a Farcaster phone app the client's own account is the way in (joinMiniApp), never Privy.
  if (framed() && (await miniApp()) && !inWebClient()) return false;
  return privyMarked() || privyReturning();
}

/**
 * The raiser's locked copies are swept on every start (screens/raise/sweep.ts): a device that holds none
 * loads nothing for it. A copy whose Hand cannot be read now is kept for the next start.
 */
async function sweepCopies(): Promise<void> {
  try {
    if ((await escrowStamps()).length === 0) return;
    // The SDK's two reads are named in .then, so the build keeps only them, not the SDK's whole namespace.
    const sdk = import("@ahand/sdk").then(({ chainNow, readHand }) => ({ chainNow, readHand }));
    const [{ sweepLockedCopies }, { clientOf }, { chainNow, readHand }, { config }] = await Promise.all([import("./screens/raise/sweep"), import("./chain"), sdk, import("./config")]);
    const client = clientOf();
    const now = await chainNow(client);
    await sweepLockedCopies(now.timestamp, async (record) => {
      const trusted = config.cores.trusted.some((entry) => entry.chainId === record.chainId && entry.core.toLowerCase() === record.core.toLowerCase());
      if (record.chainId !== config.chain.id || !trusted || record.handId === undefined) return undefined;
      const { coreHand } = await readHand(client, record.core as `0x${string}`, BigInt(record.handId));
      return { raiser: coreHand.raiser, rootKey: coreHand.rootKey, expiry: coreHand.expiry, closedAt: coreHand.closedAt };
    });
  } catch {
    // Storage refused, the network away, or the code failed to load: the next start tries again.
  }
}

/** How long after the start the links made here are seen to: the page a person came for goes first. */
const TEND_LINKS_AFTER_MS = 10_000;

/** The short links made on this device are looked after once a day (short-keep.ts); one with none due loads and asks nothing. */
async function tendLinks(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, TEND_LINKS_AFTER_MS));
  try {
    const [{ tendKept }, { config }] = await Promise.all([import("./short-keep"), import("./config")]);
    await tendKept(config.relays);
  } catch {
    // Storage refused, the network away, or the code failed to load: the next start tries again.
  }
}

/**
 * A give written into the outbox but not yet delivered (fewer acknowledgements than the outbox
 * needs, `stillDelivering`) is retried on every screen, not only on /give: when this device holds
 * one, the giver's outbox (screens/give/deliver.ts) is opened, which retries until enough relays
 * hold it. A delivered give's remaining relays are tried only while /give or /my is open. A device
 * with nothing waiting loads no delivery code and contacts no relay.
 */
async function resumeOutbox(): Promise<void> {
  try {
    const store = outboxStore<{ acks?: number; of?: number; nextTryMs?: number }>();
    const keys = await store.keys();
    const entries = await Promise.all(keys.map((key) => store.get(key)));
    if (!entries.some(stillDelivering)) return;
    const { giverOutbox } = await import("./screens/give/deliver");
    await giverOutbox();
  } catch {
    // Storage refused or the delivery code failed to load: /give itself still retries.
  }
}

/**
 * Details this device holds back until a raiser replies are waited for on every screen
 * (screens/give/release.ts), not only on the answer's own page, until the Hand ends. A device that
 * holds none loads no delivery code for it and contacts no relay.
 */
async function resumeHeld(): Promise<void> {
  try {
    if (!(await all("held")).some((record) => record.gist && record.reply && record.sent === undefined && !record.over)) return;
    const { tendHeld } = await import("./screens/give/release");
    await tendHeld();
  } catch {
    // Storage refused or the code failed to load: the answer's own page still sends them.
  }
}

void boot();
