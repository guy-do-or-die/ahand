/**
 * The site keeps itself, the page's side. A build whose configuration says `keep` registers the
 * site's own worker (/sw.js, apps/web/keep): it stores the build's files in this browser, each
 * checked against /build.json, and answers from them when the server does not. The page
 * reads the same store to say what this device keeps (/core), and a person can ask this browser
 * not to keep the site: one line in localStorage under the literal key "ahand-keep" (no secret),
 * read before the worker is registered.
 *
 * A build without `keep` registers nothing. Its /sw.js is the remover, which a browser that still
 * has a keeper fetches on its own.
 */
import { forgetAll, forgetTries, newestKept } from "../keep/keeper";
import { KEEP_NOW, KEEP_STOP, type KeptMark } from "../keep/logic";

import { config } from "./config";
import { PUSH_SCOPE } from "./push-worker";

/** Set by the build from the configuration's `keep` (vite.config.ts). */
declare const __AHAND_KEEP__: boolean | undefined;

/** Whether this build keeps itself in the browser. */
export const KEEPS: boolean = typeof __AHAND_KEEP__ === "boolean" ? __AHAND_KEEP__ : config.keep === true;

/** A browser that can: a built page (a dev server has no build), with workers and a store open to it. */
function able(): boolean {
  return KEEPS && import.meta.env?.PROD === true && typeof navigator !== "undefined" && "serviceWorker" in navigator && typeof caches !== "undefined";
}

/** Whether the person asked this browser not to keep the site. */
export function keepingOff(): boolean {
  try {
    return localStorage.getItem("ahand-keep") === "off";
  } catch {
    return false; // storage is closed to this page: the build's own setting stands
  }
}

async function forget(): Promise<void> {
  navigator.serviceWorker.oncontrollerchange = null;
  navigator.serviceWorker.controller?.postMessage(KEEP_STOP);
  const registrations = await navigator.serviceWorker.getRegistrations();
  // The push worker is not the keeper: notifications stay on when the site is not kept (notify.ts).
  await Promise.all(registrations.filter((registration) => new URL(registration.scope).pathname !== PUSH_SCOPE).map((registration) => registration.unregister()));
  await forgetAll(caches);
}

/**
 * Registers the worker and, once it is active, asks it to keep the build. The worker never keeps
 * while it activates: Safari would hold this page's requests until it was done (keep/worker.ts).
 * A later build brings its own worker, which takes over while the page is open and is asked too.
 */
async function register(): Promise<void> {
  navigator.serviceWorker.oncontrollerchange = () => navigator.serviceWorker.controller?.postMessage(KEEP_NOW);
  await navigator.serviceWorker.register("/sw.js");
  (await navigator.serviceWorker.ready).active?.postMessage(KEEP_NOW);
}

/** On every load: registers the worker, or, where the person said no, makes sure nothing is left. */
export function startKeeping(): void {
  if (!able()) return;
  const work = keepingOff() ? forget() : register();
  work.catch(() => undefined); // a browser that refuses keeps nothing, and the site works as before
}

export type Kept = { state: "kept"; mark: KeptMark } | { state: "none" } | { state: "off" };

/** What this browser keeps of the site now. */
export async function readKept(): Promise<Kept> {
  if (!able()) return { state: "none" };
  if (keepingOff()) return { state: "off" };
  const mark = await newestKept(caches).catch(() => undefined);
  return mark ? { state: "kept", mark } : { state: "none" };
}

/** Stops keeping on this device and removes what was kept. */
export async function stopKeeping(): Promise<void> {
  if (!able()) return;
  try {
    localStorage.setItem("ahand-keep", "off");
  } catch {
    // nothing is remembered: the next load keeps again
  }
  await forget().catch(() => undefined);
}

/** Keeps again on this device. */
export async function resumeKeeping(): Promise<void> {
  if (!able()) return;
  try {
    localStorage.removeItem("ahand-keep");
  } catch {
    // storage is closed: nothing said no in the first place
  }
  // A person who asks is not made to wait out an earlier try that did not end well.
  await forgetTries(caches).catch(() => undefined);
  await register().catch(() => undefined);
}
