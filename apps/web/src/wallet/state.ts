import { useSyncExternalStore } from "react";
import { UserRejectedRequestError, type Address, type EIP1193Provider } from "viem";
import type { Config, Connector } from "wagmi";
import { connect, disconnect, getConnection, getConnections, getConnectors, reconnect, switchChain, watchConnection, watchConnectors } from "wagmi/actions";

import { config as app, DATA_SUFFIX } from "../config";
import { pollMsOf } from "../config/schema";
import { tally } from "../count";
import { inMiniApp, inWebClient, miniApp } from "../miniapp";
import { chainOf } from "../chain/clients";
import { onTabs, tellTabs } from "../store/tabs";
import { saidWithNetworks } from "./client-networks";
import { FARCASTER_ID, farcasterOf, walletConfig } from "./config";
import { FALLBACK_ID } from "./fallback";
import { chooseWay, clientMayEnter, enteredByClient, leaveWays, nothingChosen, pressWay, wayPresses, wayStands } from "./last-way";
import { PRIVY_ID, PRIVY_TYPE, isPrivyEmbedded, PRIVY_METHODS, privyAddMoneyOf, privyAddPasskeyOf, privyGasOwnerOf, privyPasskeysOf, privyWaysOf, unreachableOf, type PrivyAsk, type PrivyUnreachable, type PrivyWays } from "./privy";
import { usdcRoute } from "./route";
import type { GasOwner } from "./userop";
import { markPasskeyHere, type PasskeyOutcome } from "./passkeys";
import { markPrivy, privyMarked, privyReturning } from "./privy-mark";
import { markWallet, walletMarked } from "./wallet-mark";
import type { DevRole, DevWho } from "./dev";
import { unknownNetwork } from "./errors";
import { safeIcon } from "./icons";
import { walletOver, type SignedInWallet } from "./send";
import { loggedOut, setByClient, setUsdcPayer, setWho, whoNow } from "./who";

/**
 * The wallet as screens see it: who is connected, on which chain, whether that account can send,
 * and the choices "Connect a wallet" offers. Built on wagmi's actions and one external store, so
 * no provider has to wrap the app and screens never touch wagmi.
 */

export { unknownNetwork } from "./errors";

export interface WalletState {
  /** False until the wallet configuration is made (one tick after first use). */
  ready: boolean;
  status: "disconnected" | "connecting" | "connected";
  address?: Address;
  chainId?: number;
  connectorId?: string;
  /** The wallet's own name for itself (never checked; see ConnectSheet). */
  name?: string;
  devRole?: DevRole;
  /** On the build's chain. */
  onChain: boolean;
  /** False for an account that cannot send (the dev wallet's "not set up yet"). */
  canSend: boolean;
  /**
   * A wallet Privy keeps (logged in by email, a social account or a passkey): with the lens off it
   * confirms on this page with no window of its own (Privy's shows only with the lens on,
   * privy-host.tsx `showWalletUIs`), so whatever it confirms must stand on the app's own screen in
   * both views. Not set for a crypto wallet, even one logged in through Privy.
   */
  email?: boolean;
  /** Logged in through Privy (any way in): the control says "Log out", not "Disconnect". */
  privy?: boolean;
  /**
   * The passkeys on a Privy account whose wallet Privy keeps (the person sheet offers to add one).
   * Not set for any other account: a crypto wallet logged in through Privy still has to be on the
   * device to send, so a passkey would let its owner in where their money cannot move. Nor in
   * Farcaster's web client, whose frame the browser gives no passkeys to.
   */
  passkeys?: number;
  /**
   * Gas is paid in USDC: a wallet Privy keeps, on a build whose configuration has `gas`. Each
   * action then goes as one user operation (wallet/userop.ts), and the screens price it in USDC.
   * Not set for a crypto wallet, which pays gas in ETH.
   */
  usdcGas?: boolean;
}

export interface WalletOption {
  /** The connector's id. */
  id: string;
  name: string;
  /** A `data:` image, or none. */
  icon?: string;
  /** "privy": logging in through Privy's one window (wallet/privy.ts), only when the configuration has `privy`. */
  kind: "found" | "dev" | "privy";
  /** `window.ethereum`, offered only when no wallet announced itself (wallet/config.ts). */
  fallback?: boolean;
  devRole?: DevRole;
  devWho?: DevWho;
}

interface Snapshot {
  state: WalletState;
  options: WalletOption[];
}

const listeners = new Set<() => void>();
let snapshot: Snapshot = { state: { ready: false, status: "disconnected", onChain: false, canSend: false }, options: [] };
let started: Promise<Config> | undefined;

function emit(next: Snapshot): void {
  snapshot = next;
  const byClient = next.state.status === "connected" && next.state.connectorId === FARCASTER_ID;
  setByClient(byClient);
  if (byClient) clientRefused = false;
  // The frame's own copy (who.ts): the header shows who is connected without loading this layer.
  setWho(next.state.status === "connected" ? next.state.address : undefined);
  setUsdcPayer(next.state.status === "connected" && next.state.usdcGas ? next.state.address : undefined);
  for (const listener of [...listeners]) listener();
}

function optionOf(connector: Connector): WalletOption {
  const dev = connector.type === "dev";
  if (connector.type === PRIVY_TYPE) return { id: connector.id, name: connector.name, kind: "privy" };
  const extra = connector as unknown as { devRole?: DevRole; devWho?: DevWho };
  const icon = dev ? undefined : safeIcon(connector.icon);
  return {
    id: connector.id,
    name: connector.name,
    kind: dev ? "dev" : "found",
    ...(!dev && connector.id === FALLBACK_ID ? { fallback: true } : {}),
    ...(icon ? { icon } : {}),
    ...(dev ? { devRole: extra.devRole, devWho: extra.devWho } : {}),
  };
}

function read(config: Config): Snapshot {
  const connection = getConnection(config);
  const connector = connection.connector;
  const extra = connector as unknown as { devRole?: DevRole } | undefined;
  const passkeys = privyPasskeysOf(connector);
  const status = connection.status === "connected" ? "connected" : connection.status === "disconnected" ? "disconnected" : "connecting";
  const state: WalletState = {
    ready: true,
    status,
    onChain: connection.chainId === app.chain.id,
    canSend: status === "connected" && extra?.devRole !== "unset",
    ...(connection.address ? { address: connection.address } : {}),
    ...(connection.chainId !== undefined ? { chainId: connection.chainId } : {}),
    ...(connector ? { connectorId: connector.id, name: connector.name } : {}),
    ...(extra?.devRole ? { devRole: extra.devRole } : {}),
    ...(connector?.type === PRIVY_TYPE ? { privy: true } : {}),
    ...(isPrivyEmbedded(connector) ? { email: true } : {}),
    ...(isPrivyEmbedded(connector) && usdcRoute() ? { usdcGas: true } : {}),
    ...(passkeys !== undefined && !inWebClient() ? { passkeys } : {}),
  };
  return { state, options: getConnectors(config).map(optionOf) };
}

function start(): Promise<Config> {
  started ??= walletConfig().then((config) => {
    const refresh = () => emit(read(config));
    watchConnection(config, { onChange: refresh });
    watchConnectors(config, { onChange: refresh });
    refresh();
    onTabs(({ out }) => {
      if (!out) return;
      loggedOut(out as Address);
      void leftInAnotherTab(config, out).catch(() => undefined);
    });
    return config;
  });
  return started;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  void start();
  return () => listeners.delete(listener);
}

/** Who is connected now; re-renders on every change. */
export function useWallet(): WalletState {
  return useSyncExternalStore(subscribe, () => snapshot.state);
}

/** What the wallet layer offers: Privy (when configured), wallets this browser announced, then the dev accounts (local only). */
export function useWalletOptions(): WalletOption[] {
  return useSyncExternalStore(subscribe, () => snapshot.options);
}

export { foundOptions } from "./fallback";

/** "unavailable": Privy could not be reached (the browser's wallets still work), with why and Privy's own message. */
export type ConnectOutcome =
  | { ok: true; address: Address }
  | { ok: false; reason: "refused" | "failed" | "unknown-network" }
  | { ok: false; reason: "unavailable"; why: PrivyUnreachable; detail: string };

function said(error: unknown, code: number): boolean {
  let node: unknown = error;
  const seen = new Set<unknown>();
  while (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    if ((node as { code?: unknown }).code === code) return true;
    node = (node as { cause?: unknown }).cause;
  }
  return false;
}

/** Connects the option with this id, on the build's chain; `privy` is what to ask of Privy's window. */
export async function connectWallet(id: string, privy?: PrivyAsk): Promise<ConnectOutcome> {
  if (id === FARCASTER_ID) return connectMiniApp();
  const config = await start();
  const connector = getConnectors(config).find((c) => c.id === id);
  if (!connector) return { ok: false, reason: "failed" };
  const current = getConnection(config);
  if (current.status === "connected" && current.connector) await disconnect(config, { connector: current.connector }).catch(() => undefined);
  if (connector.type === PRIVY_TYPE) chooseWay("privy");
  pressWay();
  try {
    const result = await connect(config, { connector, chainId: app.chain.id, ...(privy ? { privy: { ...privy, stands: wayStands("privy") } } : {}) } as { connector: typeof connector; chainId: number });
    // The way back in on the next visit: a browser wallet by its mark, Privy by its own (privy-mark.ts).
    const browser = connector.type !== PRIVY_TYPE && connector.type !== "dev";
    markWallet(browser ? connector.id : undefined);
    // A Privy session left in another tab is not the last way in any more.
    if (browser && !inWebClient()) markPrivy(false);
    // A login through Privy is counted where its kind is known (ConnectSheet.tsx).
    if (connector.type !== PRIVY_TYPE) tally("logged-in", "wallet");
    return { ok: true, address: result.accounts[0]! };
  } catch (error) {
    const unreachable = unreachableOf(error);
    if (unreachable) return { ok: false, reason: "unavailable", ...unreachable };
    if (unknownNetwork(error)) return { ok: false, reason: "unknown-network" };
    return { ok: false, reason: said(error, 4001) ? "refused" : "failed" };
  }
}

/** The ways in without Privy's window (the app's own first screen), Privy loaded first. */
export async function privyWays(): Promise<PrivyWays> {
  const config = await start();
  return privyWaysOf(getConnectors(config).find((c) => c.type === PRIVY_TYPE));
}

/** After a way in of the app's own screen let the person in: the session becomes the app's account, with no window. */
export function enterPrivy(): Promise<ConnectOutcome> {
  return connectWallet(PRIVY_ID, { restore: true });
}

/** Opens Privy's one window with every way in: email, social accounts, a passkey and crypto wallets. */
export function logIn(): Promise<ConnectOutcome> {
  return connectWallet(PRIVY_ID, { methods: PRIVY_METHODS });
}

/**
 * How long a Farcaster client's account has to answer before the app says it is waiting for it, or in
 * a phone app that it has not answered (ConnectSheet.tsx `MiniAppIn`), and how long a reconnect
 * with an account it gave is waited for (`rejoinMiniApp`).
 */
export const MINIAPP_CONNECT_MS = 15_000;

let clientRefused = false;

/**
 * Whether the client's account was asked for on this page and refused, and nobody came in by it
 * since. Farcaster's web client keeps its first refusal until the mini app is opened again and
 * answers the next request with it, showing nothing, so there "Log in" does not ask a second time by itself.
 */
export function miniAppRefused(): boolean {
  return clientRefused;
}

/** The request for the client's account still unanswered in a phone app (`connectMiniApp`): what it came to, an error or nothing. */
let openAsk: Promise<unknown> | undefined;

/** Whether a request for the client's account is still unanswered here: pressing it again in a phone app asks no second time. */
export function miniAppAsking(): boolean {
  return openAsk !== undefined && !inWebClient();
}

/** Sends the client one request for its account, or in a phone app waits on the one still open. Settles with the error, or nothing. */
function askAccount(config: Config, connector: Connector): Promise<unknown> {
  const asking = connect(config, { connector }).then(
    () => undefined,
    (error: unknown) => error ?? new Error("the client failed"),
  );
  if (inWebClient()) return asking;
  openAsk = asking;
  void asking.then(() => {
    if (openAsk === asking) openAsk = undefined;
  });
  return asking;
}

/**
 * Inside a Farcaster client: lets the person in with the client's own account, with no window of
 * the app's. Only the account is asked for: a client's wallet may not answer a move to another
 * network (a phone app's, seen 2026-12-08, never did), so the move to the build's chain is asked
 * after, without waiting, and each action asks again before it sends, as with any wallet.
 * It ends when the client answers and never by a clock: the person may be choosing a wallet in the
 * client's own window for as long as they like. A client that never answers leaves it open. The web
 * client's refusal counts only once it is seen to give no account (`GIVEN_AFTER_NO_MS`): `onAnswer`
 * is called as that begins, with the client's window gone and nothing to say yet.
 *
 * In a phone app the request is sent once: pressed again while it is open, the client is asked
 * only whether it gives an account by now. Meanwhile it is asked so, more and more rarely
 * (`keepAsking`), in case a phone app leaves the request unanswered while it gives the account
 * without asking. Whichever lets the person in ends this, and only the call that sent the request
 * counts the login and settles what follows it: a press that shared it is told the same outcome.
 */
export async function connectMiniApp(onAnswer?: () => void): Promise<ConnectOutcome> {
  chooseWay("client");
  pressWay();
  const stands = wayStands("client");
  const config = await start();
  const connector = await farcasterOf(config);
  if (!connector) return { ok: false, reason: "failed" };
  const inNow = () => {
    const now = getConnection(config);
    return now.status === "connected" ? now.address : undefined;
  };
  let failure: unknown;
  let shared = false;
  const before = inNow();
  if (!before && inWebClient()) failure = await askAccount(config, connector);
  else if (!before) {
    shared = openAsk !== undefined;
    const asking = openAsk ?? askAccount(config, connector);
    let settled = false;
    void asking.then(() => (settled = true));
    const came = cameIn(config);
    keepAsking(stands, () => !settled);
    if (shared) void rejoinMiniApp(0, stands);
    failure = await Promise.race([asking, came.promise.then(() => undefined)]);
    came.stop();
  }
  if (failure && inWebClient()) {
    onAnswer?.();
    await rejoinMiniApp(GIVEN_AFTER_NO_MS);
  }
  // Whoever is in is in, even where this request was refused and another one let them in.
  const address = inNow();
  if (!address) {
    const refused = said(failure, 4001);
    // An answer turned down here, because another way was chosen meanwhile, is not the client's refusal.
    if (refused && stands()) clientRefused = true;
    return { ok: false, reason: refused ? "refused" : "failed" };
  }
  if (shared) return { ok: true, address };
  if (!before) tally("logged-in", "farcaster");
  if (getConnection(config).connector?.id === FARCASTER_ID) {
    enteredByClient();
    // The email's session, if one was coming back, will not be asked for again.
    void endPrivySession(config);
  }
  if (getConnection(config).chainId !== app.chain.id) void switchChain(config, { chainId: app.chain.id }).catch(() => undefined);
  return { ok: true, address };
}

/** Settles once someone is in, by whichever request; `stop` lets go of it. */
function cameIn(config: Config): { promise: Promise<void>; stop: () => void } {
  let stop = () => undefined as void;
  const promise = new Promise<void>((resolve) => {
    if (getConnection(config).status === "connected") return resolve();
    stop = watchConnection(config, { onChange: (now) => now.status === "connected" && resolve() });
  });
  return { promise, stop: () => stop() };
}

/** How often the client is asked again whether it gives an account by now (`rejoinMiniApp`). */
const GIVEN_AGAIN_MS = 500;
/**
 * How long Farcaster's web client may still give an account after it refused one. It lets a request
 * for an account lapse 30 s after it was made and then answers it with a refusal, even when the
 * person has just chosen a wallet in its window (its code of 2026-12-13): the account is there, and nothing says so.
 */
const GIVEN_AFTER_NO_MS = 2_000;
/** The longest wait between two asks of `keepAsking`, which starts at `GIVEN_AGAIN_MS` and doubles. */
const ASKED_AT_MOST_EVERY_MS = 8_000;
/** How long `keepAsking` goes on after the last call that started or joined it, by a timer of its own. */
const KEEP_ASKING_MS = 120_000;

/**
 * Inside a Farcaster client, as the page opens: lets the person in only with an account the client
 * already gives without asking (`eth_accounts`), so opening a Hand never brings up a window of the
 * client's. Farcaster's web client answers a request for an account in a browser it has not seen
 * with its own "continue in the app" code; that waits for "Log in" or an action (`connectMiniApp`).
 * It also says "no accounts" until it has connected the wallet the person chose there before, so
 * it is asked again for `waitMs`. Nobody is let in where the person's last way in was another, or out (last-way.ts),
 * nor once `stands` says no: it is asked again right before the reconnect, since the person may
 * have logged out while the client was being asked.
 */
export async function rejoinMiniApp(waitMs = 0, stands: () => boolean = () => true): Promise<Address | undefined> {
  if (!clientMayEnter()) return undefined;
  const config = await start();
  const connector = await farcasterOf(config);
  if (!connector) return undefined;
  const inNow = () => {
    const now = getConnection(config);
    return now.status === "connected" ? now.address : undefined;
  };
  let more = Math.ceil(waitMs / GIVEN_AGAIN_MS);
  const gives = await new Promise<boolean>((resolve) => {
    const ask = async () => {
      if (inNow() || !clientMayEnter() || !stands()) return resolve(false);
      const again = more-- > 0;
      if (again) setTimeout(() => void ask(), GIVEN_AGAIN_MS);
      const given = await connector.isAuthorized();
      if (given || !again) resolve(given);
    };
    void ask();
  });
  if (inNow() || !gives || !clientMayEnter() || !stands()) return inNow();
  const found = await Promise.race([
    reconnect(config, { connectors: [connector] }).catch(() => []),
    new Promise<[]>((resolve) => setTimeout(() => resolve([]), MINIAPP_CONNECT_MS)),
  ]);
  const address = found[0]?.accounts[0] as Address | undefined;
  if (address && getConnection(config).chainId !== app.chain.id) void switchChain(config, { chainId: app.chain.id }).catch(() => undefined);
  return address;
}

/**
 * Inside a Farcaster client, as the page opens: `rejoinMiniApp` for `firstMs`, and after that the
 * client is asked again, more and more rarely (`keepAsking`), and once more each time the app is
 * shown again, in case a phone app opened afresh gives no account at first: the person then comes
 * in whenever it does, with no press. Nobody comes in this way once the person chose another way
 * in, or logged out.
 */
export async function watchMiniApp(firstMs: number): Promise<Address | undefined> {
  const stands = wayStands("client");
  const found = await rejoinMiniApp(firstMs, stands);
  if (!found) {
    keepAsking(stands);
    whenShown(stands);
  }
  return found;
}

/** What keeps the one `keepAsking` loop of this page going: each caller's own reason, and the way it began for. */
const askedFor = new Set<{ going: () => boolean; stands: () => boolean }>();
let askLoop = false;
let askGap = GIVEN_AGAIN_MS;
let askOver = false;
let askTimer: ReturnType<typeof setTimeout> | undefined;
/** Ends the loop's wait under way, if any. */
let askWake: (() => void) | undefined;

/**
 * Asks the client whether it gives an account by now while `going` and `stands` both hold, with a
 * wait that starts at `GIVEN_AGAIN_MS` and doubles up to `ASKED_AT_MOST_EVERY_MS`, for
 * `KEEP_ASKING_MS` (a timer's, so the device's clock is not read). One loop runs on a page: a call
 * while it runs joins it, starts the waits from the shortest again and gives it its full time
 * anew. It stops once someone is in, once no caller's reason holds, or once its time is over.
 */
function keepAsking(stands: () => boolean, going: () => boolean = () => true): void {
  askedFor.add({ going, stands });
  askGap = GIVEN_AGAIN_MS;
  askOver = false;
  clearTimeout(askTimer);
  askTimer = setTimeout(() => (askOver = true), KEEP_ASKING_MS);
  if (askLoop) {
    const wake = askWake;
    if (wake) setTimeout(wake, GIVEN_AGAIN_MS);
    return;
  }
  askLoop = true;
  void (async () => {
    const config = await start();
    for (;;) {
      await new Promise<void>((resolve) => {
        askWake = resolve;
        setTimeout(resolve, askGap);
      });
      askWake = undefined;
      for (const one of askedFor) if (!one.going() || !one.stands()) askedFor.delete(one);
      // Ended in the same step as it is checked, so a call that comes just after starts a loop of its own.
      if (askOver || askedFor.size === 0 || getConnection(config).status === "connected") {
        askLoop = false;
        askedFor.clear();
        clearTimeout(askTimer);
        return;
      }
      const ways = [...askedFor].map((one) => one.stands);
      askGap = Math.min(askGap * 2, ASKED_AT_MOST_EVERY_MS);
      await rejoinMiniApp(0, () => ways.some((way) => way()));
    }
  })();
}

/** Asks the client once more whenever the app is shown again, until someone is in or the way no longer stands. */
function whenShown(stands: () => boolean): void {
  if (typeof document === "undefined") return;
  const shown = async () => {
    if (document.visibilityState !== "visible") return;
    const config = await start();
    if (!stands() || getConnection(config).status === "connected") return document.removeEventListener("visibilitychange", shown);
    await rejoinMiniApp(0, stands);
  };
  document.addEventListener("visibilitychange", shown);
}

/**
 * "Log in" pressed again after the client refused: lets the person in if the client gives an account
 * by now, with no window of the client's. It says nothing by itself when it begins to (a wallet
 * connected from its own settings, in its web client's code of 2026-12-13).
 */
export async function askMiniAppAgain(): Promise<void> {
  chooseWay("client");
  // In by then, so this asks the client nothing more: it only settles who comes by itself from now on.
  if (await rejoinMiniApp()) await connectMiniApp();
}

let restoring: Promise<void> | undefined;

/** Runs `run` once the page is idle (or after a short while where the browser has no idle callback). */
function whenIdle(run: () => void): void {
  const w = globalThis as { requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number };
  if (w.requestIdleCallback) w.requestIdleCallback(run, { timeout: 4000 });
  else setTimeout(run, 1500);
}

/**
 * Lets a returning person back in without a window, once per page: at once when a social login
 * has just come back to this page (Privy finishes it as it loads), and once the page is idle when
 * this browser holds the mark of a Privy session (privy-mark.ts). Without either, nothing loads.
 */
export function restoreSession(since = wayPresses()): Promise<void> {
  restoring ??= (async () => {
    const left = wayStands("privy");
    const pressed = since;
    // Any way pressed meanwhile wins, a browser wallet's too.
    const stands = () => left() && nothingChosen() && pressed === wayPresses();
    const back = privyReturning();
    if (!back && !privyMarked()) return;
    if (!back) await new Promise<void>((resolve) => whenIdle(resolve));
    const config = await start();
    const connector = getConnectors(config).find((c) => c.type === PRIVY_TYPE);
    if (!connector || getConnection(config).status === "connected") return;
    const ask: PrivyAsk = { restore: true, stands };
    await connect(config, { connector, chainId: app.chain.id, privy: ask } as Parameters<typeof connect>[1]).then(
      // This page's own answer from here on, whatever another tab writes of its own.
      () => {
        if (!stands()) return;
        chooseWay("privy");
        // The last way in is Privy's, here as in the tab that logged in: a wallet's mark would no longer be the person's.
        markWallet(undefined);
      },
      () => {
        // The session is gone (Privy took its mark out): in Farcaster's web client the client's account must not stand in for it unasked.
        if (inWebClient() && stands() && !privyMarked()) leaveWays();
      },
    );
  })();
  return restoring;
}


/** How long the wallet layer waits for the marked wallet to announce itself as the page opens. */
export const WALLET_ANNOUNCE_MS = 1_500;
/** How long the marked wallet has to say, with no window, which account it still gives this site. */
export const WALLET_ACCOUNTS_MS = 5_000;

/** Settles with the value, or with undefined after `ms` of silence (a timer's, not the device's clock). */
function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const silent = setTimeout(() => resolve(undefined), ms);
    promise.then(
      (value) => {
        clearTimeout(silent);
        resolve(value);
      },
      () => {
        clearTimeout(silent);
        resolve(undefined);
      },
    );
  });
}

/** The connector with this id once the wallet has announced itself, or undefined after `WALLET_ANNOUNCE_MS`. */
function announced(config: Config, id: string): Promise<Connector | undefined> {
  const find = () => getConnectors(config).find((c) => c.id === id);
  const there = find();
  if (there) return Promise.resolve(there);
  return new Promise((resolve) => {
    let stop = () => undefined as void;
    const silent = setTimeout(() => {
      stop();
      resolve(undefined);
    }, WALLET_ANNOUNCE_MS);
    stop = watchConnectors(config, {
      onChange: () => {
        const found = find();
        if (!found) return;
        clearTimeout(silent);
        stop();
        resolve(found);
      },
    });
  });
}

/** The connectors `voidable` has wrapped. */
const voidable = new WeakSet<Connector>();

/**
 * Makes this connector's connect refuse, before wagmi takes it as the account, when it is asked with
 * `restoring` and that says no once the wallet has answered, or when the wallet gave no account:
 * wagmi writes whatever the connector returns as the current connection, so a check made after
 * `connect` resolves would let the account in for a moment (and the header, the store and the
 * signer with it). What the connector is asked without `restoring` passes as it is.
 */
function makeVoidable(connector: Connector): void {
  if (voidable.has(connector)) return;
  voidable.add(connector);
  const own = connector.connect.bind(connector);
  connector.connect = (async (parameters?: Parameters<Connector["connect"]>[0] & { restoring?: () => boolean }) => {
    const found = await own(parameters);
    const stands = parameters?.restoring;
    if (stands && (!stands() || found.accounts.length === 0)) throw new UserRejectedRequestError(new Error("the wallet came back after the person chose another way, or with no account"));
    return found;
  }) as Connector["connect"];
}

/**
 * Lets a person back in with the browser wallet they connected last on this browser (its mark,
 * wallet-mark.ts), with no window (main.tsx asks once per page): the wallet is only asked which
 * accounts it still gives this site (`eth_accounts`), and the person comes in with the first of
 * them, on the wallet's own network (an action asks for the build's, as it always does). Nobody
 * comes in when the wallet did not announce itself within `WALLET_ANNOUNCE_MS`, gives no account
 * (locked, or the site's permission taken back) or has not let them in within
 * `WALLET_ACCOUNTS_MS`, nor once the person pressed a way in or out since `since` (main.tsx reads
 * it as the page's first code runs, so a press made while the restore waited its turn counts), nor
 * while a press is still connecting: an answer that comes after
 * any of these is refused before it becomes the account. The mark stays for the next visit in
 * every case but a log out: a wallet locked now may be open then.
 */
export async function restoreWallet(since = wayPresses()): Promise<Address | undefined> {
  const id = walletMarked();
  if (!id || id === FARCASTER_ID) return undefined;
  let late = false;
  const stands = () => since === wayPresses() && !late;
  const config = await start();
  // Someone is in, or on their way in by a press: nothing comes back over them.
  const free = () => stands() && getConnection(config).status === "disconnected";
  if (!free()) return undefined;
  const connector = await announced(config, id);
  if (!connector || connector.type === PRIVY_TYPE || connector.type === "dev" || !free()) return undefined;
  makeVoidable(connector);
  const accounts = await within(connector.getAccounts(), WALLET_ACCOUNTS_MS);
  if (!accounts?.length || !free()) return undefined;
  // `isReconnecting`: wagmi's injected connector then reads `eth_accounts` again and asks nothing.
  const landed = connect(config, { connector, isReconnecting: true, restoring: stands } as Parameters<typeof connect>[1]).then(
    (found) => found.accounts[0] as Address,
    () => {
      // Refused: the wallet's own later events (another account chosen in it, an unlock) must not
      // let anyone in either, as they did not before it was asked. A press connects it anew.
      connector.emitter.off("connect", config._internal.events.connect);
      return undefined;
    },
  );
  const address = await within(landed, WALLET_ACCOUNTS_MS);
  // Not in by now: whatever comes later is refused, as if the person had pressed.
  if (!address) late = true;
  return address;
}

/**
 * Opens Privy's own passkey window for the account logged in now (a wallet Privy keeps), and
 * reports what became of it once the window closes; the state then carries the new count.
 * Never throws: an account that is not Privy's, or a window that did not open, is "failed".
 */
export async function addPasskey(): Promise<PasskeyOutcome> {
  const config = await start();
  const outcome = await privyAddPasskeyOf(getConnection(config).connector);
  if (outcome === "added") markPasskeyHere();
  emit(read(config));
  return outcome;
}

/** Ends a Privy session this page loaded and nobody is in by: left alone, it would stay on the device after a log out. */
async function endPrivySession(config: Config): Promise<void> {
  const connector = getConnectors(config).find((c) => c.type === PRIVY_TYPE);
  if (connector && !getConnections(config).some((c) => c.connector.uid === connector.uid)) await connector.disconnect().catch(() => undefined);
}

/** "Log out": the one way an account is ended by the person themselves. */
export async function disconnectWallet(): Promise<void> {
  loggedOut(whoNow());
  leaveWays();
  pressWay();
  markWallet(undefined);
  const config = await start();
  const { connector, address } = getConnection(config);
  const leaving = connector && disconnect(config, { connector });
  // Told before the way out is answered: this tab may be closed the next moment.
  if (address) tellTabs({ out: address.toLowerCase() });
  await leaving;
  // With two ways in, wagmi would go over to the account left behind the one that went.
  for (const other of getConnections(config)) await disconnect(config, { connector: other.connector });
  await endPrivySession(config);
}

/**
 * "Log out" was pressed in another tab: the account leaves this one too, or whoever sits down here
 * next would find it logged in and its conversations open. The wallet is not asked again, that tab
 * did it; this page's own copy of the Privy session goes, and whoever is still coming back by
 * themselves here does not come in. A tab that slept may hear of it once someone is in again by Privy
 * (the mark is back), whichever way the one who left was in: the session is theirs and neither it nor
 * its mark is to be ended, so the page starts anew and lets go of any copy of an older one.
 */
async function leftInAnotherTab(config: Config, out: string): Promise<void> {
  pressWay();
  const gone = getConnections(config).filter(({ accounts }) => accounts.some((account) => account.toLowerCase() === out));
  if (gone.length === 0) return;
  if (privyMarked()) {
    setWho(undefined);
    location.reload();
    return;
  }
  leaveWays();
  for (const { connector } of gone) connector.onDisconnect();
  await endPrivySession(config);
}

/** How Privy's funding window ended: paid ("submitted" or "confirmed"), closed by the person, or not opened. */
export type AddMoneyOutcome = "submitted" | "confirmed" | "closed" | "failed";

/**
 * Opens Privy's funding window for the account this device is in with, when it is a wallet Privy
 * keeps (`WalletState.email`); "failed" for any other account and when the window could not open.
 * `asset` is the token's symbol as Privy names it ("usdc"), on the build's chain.
 */
export async function addMoneyByCard(asset: string, amount = "20"): Promise<AddMoneyOutcome> {
  const config = await start();
  const open = privyAddMoneyOf(getConnection(config).connector);
  if (!open) return "failed";
  try {
    return await open({ asset, chainId: app.chain.id, amount });
  } catch (error) {
    return (error as { code?: unknown }).code === 4001 ? "closed" : "failed";
  }
}

/** How long a wallet has to move to the build's chain (its own window included) before the action stops on "wrong network". */
export const SWITCH_WAIT_MS = 30_000;

/**
 * Asks the connected wallet to move to the build's chain. A wallet that never answers (a Farcaster
 * phone app's, seen 2026-12-08) is taken as one that cannot, after `SWITCH_WAIT_MS`.
 */
export async function switchToAppChain(): Promise<boolean> {
  const config = await start();
  try {
    const silent = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("the wallet did not answer")), SWITCH_WAIT_MS));
    await Promise.race([switchChain(config, { chainId: app.chain.id }), silent]);
    return true;
  } catch {
    return false;
  }
}

/** A viem wallet client over the connected wallet's own provider, or undefined when none is. */
export async function connectedWallet(): Promise<SignedInWallet | undefined> {
  const config = await start();
  const connection = getConnection(config);
  if (connection.status !== "connected" || !connection.address || !connection.connector) return undefined;
  const provider = (await connection.connector.getProvider()) as EIP1193Provider;
  // The chain's pace is its real block time (200 ms on Base), so viem's default polling would be
  // 500 ms; the app's own polling interval is set instead, as on every other client.
  return walletOver(provider, connection.address, chainOf(app.chain), pollMsOf(app.chain), DATA_SUFFIX);
}

/** What a user operation needs of the connected account (gas in USDC, or paid by aHand): a wallet Privy keeps; undefined otherwise. */
export async function connectedGasOwner(): Promise<GasOwner | undefined> {
  const config = await start();
  const connection = getConnection(config);
  if (connection.status !== "connected") return undefined;
  return privyGasOwnerOf(connection.connector);
}

/** Whether the connected wallet is one Privy keeps, whatever the build pays gas with. */
export async function connectedKeptByPrivy(): Promise<boolean> {
  const config = await start();
  const connection = getConnection(config);
  return connection.status === "connected" && privyGasOwnerOf(connection.connector) !== undefined;
}

/** The address a dev account answers for (read from its own provider), or undefined for other wallets. */
export async function optionAddress(id: string): Promise<Address | undefined> {
  const config = await start();
  const connector = getConnectors(config).find((c) => c.id === id);
  if (!connector || connector.type !== "dev") return undefined;
  const provider = (await connector.getProvider()) as { address?: () => Promise<Address> };
  return provider.address?.();
}

/**
 * `said` with what the Farcaster client's wallet says of networks after it (wallet/client-networks.ts),
 * for the lens beside a request the wallet failed, when that wallet is the client's own; `said` as
 * it was outside a client and for any other wallet (an email one Privy keeps in the web client).
 */
export async function withClientNetworks(said: string | undefined): Promise<string | undefined> {
  if (!inMiniApp()) return said;
  const config = await start();
  return saidWithNetworks(said, getConnection(config).connector?.id, FARCASTER_ID, miniApp, app.chain.id);
}
