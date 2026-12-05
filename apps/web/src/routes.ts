import type { ComponentType, LazyExoticComponent } from "react";

import { config } from "./config";
import { matchPath, type Params, type Place } from "./router";
import { lazyScreen } from "./shell/lazyScreen";

/**
 * The one route table. Each screen is a lazy import of
 * screens/<name>/index.tsx and gets its params as a prop (or reads them with `usePlace`).
 * The fragment is never routed: a bare link stands under "/h/", which is the Hand view.
 *
 * A Hand's path leaves out what is the site's own, as its address does (chain/paths.ts
 * `handPath`): `/12` on the site's chain, `/42220/12` on another, a Core that is not the canonical
 * one before the number. A path that names the site's own chain is not a route, so each Hand has
 * one path; the screen gets `chain` filled in with the site's.
 */

/** What a screen receives from the router. */
export interface ScreenProps {
  params: Params;
}
export type Screen = ComponentType<ScreenProps>;

export interface Route {
  name: string;
  pattern: string;
  /** Each param's rule; a path that breaks one is not this route. */
  rules?: Record<string, RegExp>;
  screen: LazyExoticComponent<Screen>;
  /** Only in builds whose chain is local (the gallery, the dev wallet). */
  local?: boolean;
}

const CHAIN = /^[0-9]+$/;
const HAND = /^[0-9]+$/;
const CORE = /^0x[0-9a-fA-F]{40}$/;
const HAND_RULES = { chain: CHAIN, hand: HAND };
const CORE_RULES = { chain: CHAIN, core: CORE, hand: HAND };
const OWN_RULES = { hand: HAND };
const OWN_CORE_RULES = { core: CORE, hand: HAND };
/** A short link's open key: 22 characters of base64url, never digits only (the SDK's short.ts). */
const OPEN = /^(?![0-9]+$)[A-Za-z0-9_-]{22}$/;

/** The four paths of a Hand under `prefix` and before `suffix`: on the site's chain or another, on the canonical Core or another. */
function handRoutes(name: string, prefix: string, suffix: string, screen: LazyExoticComponent<Screen>): Route[] {
  return [
    { name, pattern: `${prefix}/:hand${suffix}`, rules: OWN_RULES, screen },
    { name, pattern: `${prefix}/:chain/:hand${suffix}`, rules: HAND_RULES, screen },
    { name, pattern: `${prefix}/:core/:hand${suffix}`, rules: OWN_CORE_RULES, screen },
    { name, pattern: `${prefix}/:chain/:core/:hand${suffix}`, rules: CORE_RULES, screen },
  ];
}

/** Each screen loads lazily; a chunk that cannot arrive draws the offline band, not a crash. */
const screen = (load: () => Promise<{ default: Screen }>) => lazyScreen(load);

const landing = screen(() => import("./screens/landing/index.tsx"));
const hand = screen(() => import("./screens/hand/index.tsx"));
const proof = screen(() => import("./screens/proof/index.tsx"));
const my = screen(() => import("./screens/my/index.tsx"));
const guarded = screen(() => import("./screens/guarded/index.tsx"));

/**
 * Set by the build when it knows the chain is local (a `define` in vite.shared.ts), so a public
 * build drops the local-only screens; absent, the configuration decides at run time.
 */
declare const __AHAND_LOCAL__: boolean | undefined;
const LOCAL = typeof __AHAND_LOCAL__ === "boolean" ? __AHAND_LOCAL__ : config.chain.local;

export const ROUTES: readonly Route[] = [
  { name: "landing", pattern: "/", screen: landing },
  // A bare link: the site learns that it is a Hand, not which.
  { name: "hand", pattern: "/h", screen: hand },
  ...handRoutes("hand", "", "", hand),
  // A short link with a card: the Hand view opens it into its long address (short.ts).
  { name: "hand", pattern: "/:open", rules: { open: OPEN }, screen: hand },
  ...handRoutes("proof", "", "/proof", proof),
  { name: "shake", pattern: "/shake", screen: screen(() => import("./screens/shake/index.tsx")) },
  { name: "give", pattern: "/give", screen: screen(() => import("./screens/give/index.tsx")) },
  { name: "raise", pattern: "/raise", screen: screen(() => import("./screens/raise/index.tsx")) },
  // A hand with a mod, raised from the site: only where the configuration pins the mod's records.
  ...(config.guard?.pinned ? [{ name: "raise-guarded", pattern: "/raise/guarded", screen: screen(() => import("./screens/raise-guarded/index.tsx")) }] : []),
  // The hands this device passed on, and the answers it sent: each list on a screen of its own,
  // named by the gesture's own word, as its tab is; a raised Hand's own page stands under its list.
  { name: "my", pattern: "/my/:list", rules: { list: /^(?:raised|shaken|given)$/ }, screen: my },
  ...handRoutes("my", "/my/raised", "", my).filter((route) => !route.pattern.includes(":core")),
  // One answer this device sent, by the outbox's own id for it (not secret, and not the message's).
  { name: "my", pattern: "/my/given/:given", rules: { given: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/ }, screen: my },
  { name: "thank", pattern: "/thank", screen: screen(() => import("./screens/thank/index.tsx")) },
  // A guarded Hand's asker's page (READER §8.2): its status, counters, cards and reveal. The key R
  // rides after `#`. A link printed with the site's own chain (`/g/84532/12`) is taken too, and
  // the screen moves it to its one path.
  // `/g` alone is the live demo Hand the mod's ENS name points to (`ahand.demo`).
  { name: "guarded", pattern: "/g", screen: guarded },
  ...handRoutes("guarded", "/g", "", guarded).filter((route) => !route.pattern.includes(":core")),
  { name: "guarded", pattern: "/g/:site/:hand", rules: { site: new RegExp(`^${config.chain.id}$`), hand: HAND }, screen: guarded },
  // A Down from either side of an ended Hand (AHandSignals): a giver's by its answer, an asker's by its Hand.
  { name: "down", pattern: "/down/given/:given", rules: { given: /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/ }, screen: screen(() => import("./screens/down/index.tsx")) },
  ...handRoutes("down", "/down/raised", "", screen(() => import("./screens/down/index.tsx"))).filter((route) => !route.pattern.includes(":core")),
  // A tip from one's own money (AHandTip): the thank screen with the tipper choosing the amount.
  { name: "tip", pattern: "/tip", screen: screen(() => import("./screens/thank/tip.tsx")) },
  { name: "waiting", pattern: "/waiting", screen: screen(() => import("./screens/waiting/index.tsx")) },
  // The person a guarded Hand's rule names by ENS name signs that an answer speaks for them (C5a).
  { name: "consent", pattern: "/consent", screen: screen(() => import("./screens/consent/index.tsx")) },
  ...handRoutes("care", "/care", "", screen(() => import("./screens/care/index.tsx"))).filter((route) => !route.pattern.includes(":core")),
  { name: "print", pattern: "/print", screen: screen(() => import("./screens/print/index.tsx")) },
  { name: "check", pattern: "/check", screen: screen(() => import("./screens/check/index.tsx")) },
  { name: "core", pattern: "/core", screen: screen(() => import("./screens/core/index.tsx")) },
  // The whitepaper: what aHand stands on, in the language the site speaks, with its PDF.
  { name: "paper", pattern: "/paper", screen: screen(() => import("./screens/paper/index.tsx")) },
  { name: "without-us", pattern: "/without-us", screen: screen(() => import("./screens/without-us/index.tsx")) },
  // Handy, the reference agent, at full size: where its corner's "Open in a window" leads.
  { name: "handy", pattern: "/handy", screen: screen(() => import("./screens/handy/index.tsx")) },
  ...(LOCAL
    ? [
        { name: "gallery", pattern: "/gallery", screen: screen(() => import("./shell/GalleryRedirect.tsx")), local: true },
        { name: "dev-wallet", pattern: "/dev/wallet", screen: screen(() => import("./screens/dev-wallet/index.tsx")), local: true },
      ]
    : []),
];

export interface Resolved {
  /** The route's name, or "not-found". */
  name: string;
  route?: Route;
  params: Params;
}

/**
 * Which screen a place shows. A path that names the site's own chain is no route (the Hand's path
 * leaves it out); a Hand's path that leaves its chain out gets the site's as `chain`.
 */
export function resolve(place: Place, routes: readonly Route[] = ROUTES, siteChain: number = config.chain.id): Resolved {
  for (const route of routes) {
    const params = matchPath(route.pattern, place.path, route.rules);
    if (!params) continue;
    const named = route.pattern.includes(":chain");
    if (named && params.chain === String(siteChain)) continue;
    if (!named && params.hand !== undefined) params.chain = String(siteChain);
    return { name: route.name, route, params };
  }
  return { name: "not-found", params: {} };
}
