/**
 * /sw.js, the worker every build carries (vite.keep.config.ts). A build whose configuration says
 * `keep` gets the keeper (keeper.ts): the server is asked first and the browser's own store
 * answers when the server does not, but for kept files named by their content, which need no
 * server. Any other build gets the remover: a browser that still has a
 * keeper from an earlier build fetches this file on its next visit, and the remover empties the
 * store and takes itself off. That is the way to switch keeping off for everyone: ship a build
 * without `keep`.
 */
import { answer, forgetAll, keepBuild, tidy, type KeepDeps } from "./keeper";
import { KEEP_NOW, KEEP_STOP, type SiteHeaders } from "./logic";

/** Set by the build from the configuration's `keep` (vite.keep.config.ts). */
declare const __AHAND_KEEP__: boolean;
/** The packs this build's files went into (packs.ts), one line: another build's worker is another file. */
declare const __AHAND_PACKS__: string;
/** The headers the site sends with its files. */
declare const __AHAND_HEADERS__: SiteHeaders;
/** The build's kept files, path to sha256 (`keptHashes`): the store answers with nothing else. */
declare const __AHAND_FILES__: Record<string, string>;

interface Waits {
  waitUntil(work: Promise<unknown>): void;
}
interface Asks extends Waits {
  request: Request;
  respondWith(answer: Promise<Response>): void;
}
interface Told extends Waits {
  data: unknown;
}
interface WorkerScope {
  addEventListener(type: "install" | "activate", listener: (event: Waits) => void): void;
  addEventListener(type: "fetch", listener: (event: Asks) => void): void;
  addEventListener(type: "message", listener: (event: Told) => void): void;
  skipWaiting(): Promise<void>;
  clients: { claim(): Promise<void> };
  registration: { unregister(): Promise<boolean> };
  location: { origin: string };
  caches: CacheStorage;
  fetch: typeof fetch;
  crypto: Crypto;
  navigator: { connection?: { saveData?: boolean } };
}

const scope = self as unknown as WorkerScope;

/** After a page was served or asked for keeping, how long the keeper waits before it fetches, so the page's own requests go first. */
const SETTLE_MS = 3_000;

if (__AHAND_KEEP__) {
  let stopped = false;
  const deps: KeepDeps = {
    caches: scope.caches,
    fetch: (input, init) => scope.fetch(input, init),
    digest: (bytes) => scope.crypto.subtle.digest("SHA-256", bytes),
    now: () => Date.now(),
    savingData: () => scope.navigator.connection?.saveData === true,
    stopped: () => stopped,
    packs: __AHAND_PACKS__,
    headers: __AHAND_HEADERS__,
    gone: { until: 0 },
    files: new Map(Object.entries(__AHAND_FILES__)),
    checked: new Set(),
  };
  /** Sets another build or a script left behind go once in the worker's life, before its first keep (never in activate, below). */
  let tidied: Promise<void> | undefined;
  let keeping: Promise<unknown> | undefined;
  /** One keep at a time: a page opened meanwhile waits for the same one. */
  const keepSoon = (): Promise<unknown> =>
    (keeping ??= new Promise((done) => setTimeout(done, SETTLE_MS))
      .then(() => (tidied ??= tidy(deps).catch(() => undefined)))
      .then(() => keepBuild(deps))
      .finally(() => (keeping = undefined)));

  scope.addEventListener("install", (event) => event.waitUntil(scope.skipWaiting()));
  // Activation waits for the claim alone. The worker stays "activating" while its activate work
  // lasts, and Safari holds every request of the pages it controls until it is "activated": with
  // the keeping in here, a first visit's page got none of its files until the whole build was
  // kept (a minute on the public test deployment), "Log in" included. The page asks for keeping
  // once the worker is active (src/keep.ts), and it runs under that message's own waitUntil,
  // which holds nothing back.
  scope.addEventListener("activate", (event) => event.waitUntil(scope.clients.claim()));
  scope.addEventListener("message", (event) => {
    if (event.data === KEEP_STOP) stopped = true;
    if (event.data !== KEEP_NOW) return;
    stopped = false;
    event.waitUntil(keepSoon());
  });
  scope.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET" || request.headers.has("range")) return;
    if (new URL(request.url).origin !== scope.location.origin) return;
    const page = request.mode === "navigate";
    // Whatever goes wrong in here, the request still goes to the server as it would with no worker.
    event.respondWith(answer(deps, request, { page }).catch(() => scope.fetch(request)));
    if (page) event.waitUntil(keepSoon());
  });
} else {
  scope.addEventListener("install", (event) => event.waitUntil(scope.skipWaiting()));
  scope.addEventListener("activate", (event) => event.waitUntil(forgetAll(scope.caches).then(() => scope.registration.unregister())));
}
