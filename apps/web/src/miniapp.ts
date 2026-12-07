import { useSyncExternalStore } from "react";
import type { EIP1193Provider } from "viem";

import { placeNow, watchPlace } from "./router";

/**
 * aHand as a Farcaster mini app (miniapps.farcaster.xyz). A Farcaster client opens the app's page
 * in its frame (the web client, farcaster.xyz) or its webview (the phone apps) and speaks to it
 * through the mini app SDK. This module is all the app knows of that:
 *
 *   - whether this page runs inside a client (`miniApp`, `useInMiniApp`);
 *   - telling the client the page is drawn (`miniAppReady`): until then the client keeps its splash;
 *   - the client's own account as an EIP-1193 provider (`miniAppProvider`), which the wallet layer
 *     connects in place of Privy's window (wallet/config.ts). It pays gas in ETH: the client's
 *     account has no paymaster, and its batches run one call after another;
 *   - the link the page was opened for, when a cast's card opened it (`launchedLink`);
 *   - casting a link from the client's own composer (`castLink`), which "Share" does inside a client;
 *   - the client's own back button (`miniAppBack`), which a client's frame has in place of a browser's.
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

let found: Promise<Sdk | undefined> | undefined;
let inside = false;
const listeners = new Set<() => void>();

/** The SDK, once the client answered; undefined outside a client (at once when the page is not framed). */
export function miniApp(): Promise<Sdk | undefined> {
  found ??= (async () => {
    if (!framed()) return undefined;
    try {
      const { sdk } = await import("@farcaster/miniapp-sdk");
      if (!(await sdk.isInMiniApp())) return undefined;
      inside = true;
      // The page's styles keep Handy off the page inside a client (design/components.css, `data-miniapp`).
      document.documentElement.dataset.miniapp = "";
      for (const listener of [...listeners]) listener();
      return sdk;
    } catch {
      return undefined;
    }
  })();
  return found;
}

/** Whether a client has answered: false until then, and always outside one. */
export function inMiniApp(): boolean {
  return inside;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether this page runs inside a Farcaster client; re-renders once the client answers. */
export function useInMiniApp(): boolean {
  return useSyncExternalStore(subscribe, inMiniApp, () => false);
}

let readied = false;

/** Tells the client the page is drawn, once: the client's splash lifts. Without it the splash never does. */
export async function miniAppReady(): Promise<void> {
  const sdk = await miniApp();
  if (!sdk || readied) return;
  readied = true;
  await sdk.actions.ready().catch(() => undefined);
}

/**
 * Inside a client there is no browser's Back: the client draws its own button over the frame when
 * the app asks for it. It stands while there is a step to go back to in this app and takes the tab
 * one entry back, as a browser's Back does; every screen's history is the app's own (router.ts,
 * tab-kept.ts), so Back from a form finds the Hand, and from what a form made finds that again.
 * Whether there is a step back: the Navigation API's own answer where the webview has it, else
 * whether the tab has left the address it stood on once the cast's link was taken in.
 */
export async function miniAppBack(): Promise<void> {
  const sdk = await miniApp();
  if (!sdk) return;
  try {
    const can = await sdk.getCapabilities();
    if (!can.includes("back")) return;
  } catch {
    return;
  }
  const at = (p = placeNow()) => p.path + p.search;
  const start = at();
  const navigation = (window as { navigation?: { canGoBack?: unknown } }).navigation;
  const canGoBack = () => (typeof navigation?.canGoBack === "boolean" ? navigation.canGoBack : at() !== start);
  sdk.back.onback = () => window.history.back();
  let shown: boolean | undefined;
  const sync = () => {
    const show = canGoBack();
    if (show === shown) return;
    shown = show;
    void (show ? sdk.back.show() : sdk.back.hide()).catch(() => undefined);
  };
  watchPlace(sync);
  sync();
}

/** The client's own account as an EIP-1193 provider, or undefined outside a client or where it offers none. */
export async function miniAppProvider(): Promise<EIP1193Provider | undefined> {
  const sdk = await miniApp();
  if (!sdk) return undefined;
  try {
    return ((await sdk.wallet.getEthereumProvider()) ?? undefined) as EIP1193Provider | undefined;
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
