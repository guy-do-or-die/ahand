import { useSyncExternalStore } from "react";
import type { EIP1193Provider } from "viem";

import { placeNow } from "./router";
import { keepingClientWords } from "./wallet/client-provider";

/**
 * aHand as a Farcaster mini app (miniapps.farcaster.xyz). A Farcaster client opens the app's page
 * in its frame (the web client, farcaster.xyz) or its webview (the phone apps) and speaks to it
 * through the mini app SDK. This module is all the app knows of that:
 *
 *   - whether this page runs inside a client (`miniApp`, `useInMiniApp`), asked until one answers (`miniAppAtLast`);
 *   - telling the client the page is drawn (`miniAppReady`): until then the client keeps its splash;
 *   - the client's own account as an EIP-1193 provider (`miniAppProvider`), which the wallet layer
 *     connects in place of Privy's window, or beside it in the web client (wallet/config.ts). It
 *     pays gas in ETH: the client's account has no paymaster, and its batches run one call after another;
 *   - the link the page was opened for, when a cast's card opened it (`launchedLink`);
 *   - sending a link from the client: its composer (`castLink`, "Post") and its messages (`openMessages`,
 *     "Message"), each only where the client can (`useClientSends`);
 *   - a phone's own Back (`miniAppBack`), which a phone app hands over when asked.
 *
 * Nothing of the SDK loads on a page that is neither framed nor in a phone app's webview: `framed`
 * says no at once, and the SDK, which adds its own listeners to the window, is imported only behind it.
 */

type Sdk = (typeof import("@farcaster/miniapp-sdk"))["sdk"];

/** Whether this page could be inside a client: shown in another page's frame, or in a React Native webview. */
export function framed(w: { parent?: unknown; ReactNativeWebView?: unknown } = globalThis as never): boolean {
  if (typeof window === "undefined") return false;
  return w.ReactNativeWebView !== undefined || (w.parent !== undefined && w.parent !== w);
}

/** Whether the page is in another page's frame: Farcaster's web client's, since the site's headers let no other page frame it. */
const inFrame = () => framed() && !(window as { ReactNativeWebView?: unknown }).ReactNativeWebView;

/** How long after the first request the next one goes; each wait after it is twice the last. */
const ASK_AGAIN_MS = 250;
/** The longest wait between requests in a frame. In a webview they only thin out: most such apps are not a client. */
const ASK_AGAIN_MAX_MS = 1_000;
/** How long a webview has to answer before the page goes on as outside a client. */
const WEBVIEW_ANSWER_MS = 1_000;

/** Farcaster's own client, the web one and the phone apps, by the number it gives of itself (miniapps.farcaster.xyz, `context.client.clientFid`). */
const FARCASTER_FID = 9152;
/** Where Farcaster's own client keeps a person's messages. It has no address for a message to nobody yet: the person picks the chat. */
const MESSAGES = "https://farcaster.xyz/~/inbox";

/** Where the client around the page can send a link: its public composer, its own messages. */
export interface ClientSends {
  post: boolean;
  message: boolean;
}

let client: Sdk | undefined;
/** The client's own account as the client says it (`context.user`): what it calls the person, not a proof. */
let clientUser: { fid: number; username?: string } | undefined;
let sends: ClientSends | undefined;
/** What the client said it can do (`getCapabilities`), once it said so. */
let capabilities: readonly string[] = [];
let asking: Promise<Sdk> | undefined;
let outside: Promise<undefined> | undefined;
const listeners = new Set<() => void>();

const tell = () => {
  for (const listener of [...listeners]) listener();
};

const load = async () => (await import("@farcaster/miniapp-sdk")).sdk;

/**
 * The SDK once a client answers, however late: the splash lifts only by `ready()`, so no silence is
 * taken for a "no" here. A request sent before the client listens is lost, and a busy client answers
 * late, so a new one goes until any of them is answered (the SDK's own `isInMiniApp` sends one and
 * waits a second). Never settles in a frame or a webview where no client answers; undefined at once elsewhere.
 */
export function miniAppAtLast(): Promise<Sdk | undefined> {
  if (!framed()) return Promise.resolve(undefined);
  asking ??= new Promise<Sdk>((resolve) => {
    const ask = async (wait: number): Promise<void> => {
      if (client) return;
      setTimeout(() => void ask(inFrame() ? Math.min(wait * 2, ASK_AGAIN_MAX_MS) : wait * 2), wait);
      try {
        const sdk = await load();
        // Each read of `context` is a request of its own.
        const context = await sdk.context;
        if (!context || client) return;
        client = sdk;
        const user = context.user;
        clientUser = user && typeof user.fid === "number" ? { fid: user.fid, ...(typeof user.username === "string" ? { username: user.username } : {}) } : undefined;
        // Every client casts, so "Post" stands until the client's own list leaves it out. Messages wait for that list.
        sends = { post: true, message: false };
        // No style of the page depends on the client: a screen inside it is the screen any phone shows (docs/phone.md).
        tell();
        resolve(sdk);
        const can = await sdk.getCapabilities();
        capabilities = can;
        sends = { post: can.includes("actions.composeCast"), message: context.client?.clientFid === FARCASTER_FID && can.includes("actions.openUrl") };
        tell();
      } catch {
        // The code did not load, or the client could not say: the next request may do better.
      }
    };
    void ask(ASK_AGAIN_MS);
  });
  return asking;
}

/**
 * The SDK, once the client answered; undefined outside a client (at once when the page is not framed).
 * A frame is waited for as long as it takes. A webview may be a messenger's, where logging in and the
 * rest wait for this: one silent for `WEBVIEW_ANSWER_MS` is outside, until a client answers after all.
 */
export function miniApp(): Promise<Sdk | undefined> {
  if (client) return Promise.resolve(client);
  const answer = miniAppAtLast();
  if (!framed() || inFrame()) return answer;
  outside ??= load().then(
    () => new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), WEBVIEW_ANSWER_MS)),
    () => undefined,
  );
  return Promise.race([answer, outside]);
}

/** Whether a client has answered: false until then, and always outside one. */
export function inMiniApp(): boolean {
  return client !== undefined;
}

/**
 * Whether the client that answered is Farcaster's web one: the page stands in its frame, on a computer,
 * where logging in by email works beside the client's own account (wallet/last-way.ts). Never a phone app's webview.
 */
export function inWebClient(): boolean {
  return client !== undefined && inFrame();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether this page runs inside a Farcaster client; re-renders once the client answers. */
export function useInMiniApp(): boolean {
  return useSyncExternalStore(subscribe, inMiniApp, () => false);
}

/**
 * The client's own account, as the client says it, undefined outside one. It is the client's word, so
 * it names only the account the client itself logged in (wallet/who.ts `whoByClient`), never another.
 */
export function useClientUser(): { fid: number; username?: string } | undefined {
  return useSyncExternalStore(subscribe, () => clientUser, () => undefined);
}

/** Where the client can send a link, undefined outside one; re-renders once the client answers and once it says what it can do. */
export function useClientSends(): ClientSends | undefined {
  return useSyncExternalStore(subscribe, () => sends, () => undefined);
}

let readied = false;

/** Tells the client the page is drawn, once: the client's splash lifts. Without it the splash never does. */
export async function miniAppReady(): Promise<void> {
  const sdk = await miniAppAtLast();
  if (!sdk || readied) return;
  readied = true;
  await sdk.actions.ready().catch(() => undefined);
}

/** How long a page that asked for Back has to live to show that the client does not load it again for that. */
const BACK_SETTLED_MS = 6_000;
/** How many loads in a row may ask without living that long: a client's one reload, not its loop. */
const BACK_LOADS = 2;
/** How many openings of the app a client that loops is left alone for. */
const BACK_REST = 20;

/**
 * Whether the client may be asked for its Back on this load. "ahand-client-back" counts the loads in
 * a row that asked and did not live long; below zero it counts the openings left alone after a loop.
 * No storage to count in: no.
 */
function mayAskBack(): boolean {
  try {
    const loads = Number(localStorage.getItem("ahand-client-back") ?? 0);
    const may = loads >= 0 && loads < BACK_LOADS;
    localStorage.setItem("ahand-client-back", String(loads >= BACK_LOADS ? -BACK_REST : loads + 1));
    if (may) setTimeout(() => localStorage.removeItem("ahand-client-back"), BACK_SETTLED_MS);
    return may;
  } catch {
    return false;
  }
}

/**
 * One step back, as a phone's Back goes: the sheet on top closes, else the tab goes one entry back
 * (every screen's history is the app's own: router.ts, tab-kept.ts), else there is nothing behind
 * the screen and `leave` runs.
 */
export function stepBack(canGoBack: boolean, leave: () => void): void {
  const sheet = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")].at(-1);
  // The sheet hears what Escape says to it (ui/Sheet.tsx).
  if (sheet) sheet.dispatchEvent(new Event("cancel", { cancelable: true }));
  else if (canGoBack) window.history.back();
  else leave();
}

/**
 * A phone's own Back, its button or its swipe, inside a Farcaster phone app: without this it closes
 * the whole mini app from any screen. The client hands it over only while the app has asked for it
 * (`sdk.back.show`). Farcaster's Android app was seen to load the mini app anew, splash and all, the
 * first time that was asked in the middle of use (2026-12-09), so it is asked once, before the splash
 * lifts, and never taken back: from the first screen Android's Back closes the app, as it does
 * without us. A client that loads the app over and over for it is left alone for its next openings. In the web
 * client's frame the browser's own Back walks the app's history, and nothing is asked.
 */
export async function miniAppBack(): Promise<void> {
  const sdk = await miniAppAtLast();
  if (!sdk || inFrame()) return;
  try {
    if (!(await sdk.getCapabilities()).includes("back") || !mayAskBack()) return;
    const at = (p = placeNow()) => p.path + p.search;
    const start = at();
    const navigation = (window as { navigation?: { canGoBack?: unknown } }).navigation;
    // Whether there is a step back: the Navigation API's answer where the webview has it, else
    // whether the tab has left the address it opened at.
    const canGoBack = () => (typeof navigation?.canGoBack === "boolean" ? navigation.canGoBack : at() !== start);
    const android = /Android/i.test(navigator.userAgent);
    sdk.back.onback = () => stepBack(canGoBack(), () => void (android ? sdk.actions.close().catch(() => undefined) : undefined));
    await sdk.back.show();
  } catch {
    // The client has no Back to give: its own closes the app, as before.
  }
}

let provider: EIP1193Provider | undefined;

/**
 * The client's own account as an EIP-1193 provider, or undefined outside a client or where it
 * offers none. Its requests go over the client's bridge so that a failure keeps the wallet's own
 * words, which the SDK's provider drops (wallet/client-provider.ts).
 */
export async function miniAppProvider(): Promise<EIP1193Provider | undefined> {
  if (provider) return provider;
  const sdk = await miniApp();
  if (!sdk) return undefined;
  try {
    const own = (await sdk.wallet.getEthereumProvider()) as EIP1193Provider | undefined;
    if (!own) return undefined;
    const { miniAppHost } = await import("@farcaster/miniapp-sdk");
    provider ??= keepingClientWords(own, (request) => miniAppHost.ethProviderRequestV2(request as never));
    return provider;
  } catch {
    return undefined;
  }
}

/**
 * The address a cast carried, when its card opened this page: the whole link, the part after `#`
 * included. A client may open the page at the address without that part (it is never sent to a
 * server, and the embed's card is read from one); the app then takes the link from here.
 */
export async function launchedLink(): Promise<string | undefined> {
  const sdk = await miniApp();
  if (!sdk) return undefined;
  try {
    const opened = (await sdk.context).location;
    return opened?.type === "cast_embed" ? opened.embed : undefined;
  } catch {
    return undefined;
  }
}

/** The longest address a cast carries as an embed, in bytes (Farcaster's protocol limit). */
export const EMBED_MAX_BYTES = 256;

/**
 * What a cast of this link says and carries: the link as the cast's card when it fits, the words
 * without it; a link too long for a card stays in the words, whole.
 */
export function castOf(text: string, link: string): { text: string; embeds?: [string] } {
  if (new TextEncoder().encode(link).byteLength > EMBED_MAX_BYTES) return { text: text.includes(link) ? text : `${text}\n${link}`.trim() };
  return { text: text.replace(link, "").trim(), embeds: [link] };
}

/**
 * Opens the client's composer with the link in it: the person writes, picks a channel and casts,
 * or closes it. True when the composer opened; false outside a client or when it could not.
 */
export async function castLink(text: string, link: string): Promise<boolean> {
  const sdk = await miniApp();
  if (!sdk) return false;
  try {
    await sdk.actions.composeCast(castOf(text, link));
    return true;
  } catch {
    return false;
  }
}

/** Opens the messages of Farcaster's own client, over the app. True when the client took the request. */
export async function openMessages(): Promise<boolean> {
  const sdk = await miniApp();
  if (!sdk) return false;
  try {
    await sdk.actions.openUrl(MESSAGES);
    return true;
  } catch {
    return false;
  }
}

/**
 * Opens a Farcaster account's profile in the client, by its number: the client's own way where it
 * has one (`viewProfile`), else Farcaster's address for a profile (docs.farcaster.xyz, intent URLs).
 * False outside a client, or when the client could not.
 */
export async function openProfile(fid: number): Promise<boolean> {
  if (!client || !Number.isSafeInteger(fid) || fid <= 0) return false;
  try {
    if (capabilities.includes("actions.viewProfile")) {
      await client.actions.viewProfile({ fid });
      return true;
    }
  } catch {
    // The client's own way failed: its address for a profile below.
  }
  try {
    await client.actions.openUrl(`https://farcaster.xyz/~/profiles/${fid}`);
    return true;
  } catch {
    return false;
  }
}
