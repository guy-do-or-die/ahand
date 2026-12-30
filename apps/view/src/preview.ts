import { createPublicClient, fallback, http, isAddressEqual, type Address, type PublicClient } from "viem";

import { LinkError, addressFromRest, cardKeyIn, cardReader, chainNow, openKeyIn, openPartInCard, openPartOf, openReader, readDescriptionOf, readHand, restInOpenRecord, viewOf, type Hand, type MatchedData } from "@ahand/sdk";

import { notShownKey, type ViewConfig, type ListedToken } from "./config.ts";
import { Lru } from "./lru.ts";
import { amountText, inkIn, type CardState, type HandFacts, type Lang, type Terms } from "@ahand/card";

/**
 * What the view server may say about the address a preview robot fetched: the part before `#`, nothing else.
 *
 *   generic   a bare path, a mismatched `d`, an unknown chain, Core or Hand, a Hand the site does
 *             not show (VIEW_NOT_SHOWN), any error; marked
 *             `transient` when it stands for a reading that failed or ran out of time rather than
 *             an answer about the address, so nobody keeps it for longer than this request
 *   hand      a Hand on a trusted Core: its terms from `hands()`, and its title only when `d`
 *             matched the dataHash Core keeps
 *
 * Every state is judged by the latest block's timestamp (the chain's clock), never this server's.
 */
export type Preview =
  /** The site's own pages: its start page and every page that is not a Hand's. */
  | { kind: "site" }
  | { kind: "generic"; transient?: true }
  | {
      kind: "hand";
      chainId: number;
      core: Address;
      handId: bigint;
      /** The address's own path, e.g. `/12`, `/8453/12` or `/0x…/12`. */
      path: string;
      /** `d` exactly as the address carried it, only when it matched. */
      d?: string;
      title?: string;
      /** The details, when the raiser made them public too. */
      content?: string;
      state: CardState;
      /** The expiry, or the closing time of a closed Hand: a block's timestamp. */
      date: number;
      /**
       * `hands(id).reward`, absent for a Hand with no reward, and its token when the app lists it
       * (VIEW_TOKENS); an amount in any other token is never written.
       */
      reward?: { amount: bigint; token?: ListedToken };
      /** The latest block, as the evidence for the state. */
      block: bigint;
      /**
       * A short link whose stored address asks for the ink card (`th=d`): a short link takes
       * nothing in its own query, so its sender's choice is read from the address it stands for.
       */
      ink?: true;
    };

export const GENERIC: Preview = { kind: "generic" };

/** Whether a page's card is drawn on ink: its own address asks for it, or the address its short link stands for does. */
export function inkOf(preview: Preview, asked: boolean): boolean {
  return asked || (preview.kind === "hand" && preview.ink === true);
}

/** The site's own card. */
export const SITE: Preview = { kind: "site" };

/** The generic card standing in for a reading that failed or ran out of time. */
export const UNREAD: Preview = { kind: "generic", transient: true };

/** True for a generic card that is not an answer about the address, which no cache may keep. */
export function isTransient(preview: Preview): boolean {
  return preview.kind === "generic" && preview.transient === true;
}

/**
 * A path the view server reads as a Hand's address (packages/sdk address.ts): the Hand's number,
 * after its chain when that is not the site's (VIEW_CHAIN) and after its Core when that is not the
 * canonical one: `/12`, `/8453/12`, `/0x…/12`, `/8453/0x…/12`.
 */
export const HAND_PATH = /^\/(?:([0-9]+)\/)?(?:(0x[0-9a-fA-F]{40})\/)?([0-9]+)$/;

/**
 * A short link's path (`@ahand/sdk` short.ts): `/<card key>`, 16 characters of base64url, or an
 * open short link's `/<open key>`, 12, never digits only. The open part it names (what stood
 * before `#` in the long address: the Hand's path and `d`) is read from the relays (VIEW_RELAYS)
 * and checked against the key, and the card is that address's, under this path.
 */
export const SHORT_PATH = /^\/(?![0-9]+$)(?:[A-Za-z0-9_-]{12}|[A-Za-z0-9_-]{16})$/;

/** A bare link's path, `/h/`: an address that says it is a Hand and not which. Its card is the generic one. */
export const BARE_PATH = /^\/h\/?$/;

/** Whether a page at this path gets a Hand's card: a Hand's address, or a short link's. */
export function isCardPath(pathname: string): boolean {
  return HAND_PATH.test(pathname) || SHORT_PATH.test(pathname);
}

/** Whether a page at this path gets a card other than the site's: a Hand's, a short link's or a bare link's. */
export function isHandPath(pathname: string): boolean {
  return isCardPath(pathname) || BARE_PATH.test(pathname);
}

/** Punctuation a sentence puts right after an address (the app's own list, apps/web/src/link-intake.ts). */
const TRAILING = /[.,;:!?)\]»"'”’]+$/u;

/** `text` without the marks at its end, plain or escaped; as it came when there are none. */
function unmarked(text: string): string {
  const tail = /(?:[.,;:!?)\]»"'”’]|%[0-9A-Fa-f]{2})+$/u.exec(text)?.[0];
  if (!tail) return text;
  try {
    return decodeURIComponent(tail).replace(TRAILING, "") === "" ? text.slice(0, -tail.length) : text;
  } catch {
    return text;
  }
}

/** A Hand's address without the marks a sentence left at its end, after the path or after `d`; any other address as it came. */
export function withoutMark(pathname: string, rawQuery = ""): { pathname: string; rawQuery: string } {
  const plain = unmarked(pathname);
  return isHandPath(plain) ? { pathname: plain, rawQuery: unmarked(rawQuery) } : { pathname, rawQuery };
}

/** How long a short link's open part may take to arrive from the relays. */
export const SHORT_DEADLINE_MS = 2_000;

export interface Reader {
  preview(pathname: string, rawQuery: string): Promise<Preview>;
}

/** The raw value of `d` as written, or undefined; the SDK refuses `d` given twice. */
function rawD(rawQuery: string): string | undefined {
  return rawQuery
    .split("&")
    .find((part) => part.startsWith("d="))
    ?.slice(2);
}

/**
 * The part of a query a preview depends on: every `d=` written, in order, joined with `&` (the
 * SDK reads `d` only when it is written `d=`, refuses it given twice, and skips every other
 * parameter). It is all the reader reads: the address it checks is built from this, never from the
 * whole query, so a parameter the SDK would refuse (a backslash, white space) cannot turn the
 * reading of an address into the generic card.
 */
export function previewQuery(rawQuery: string): string {
  return rawQuery
    .split("&")
    .filter((part) => part.startsWith("d="))
    .join("&");
}

/**
 * The address a preview depends on: the path and `previewQuery`. Two requests that differ in
 * anything else, the server's own `l` and `th` or a parameter added to dodge the memory, read the
 * chain once, and read exactly the same address.
 */
export function previewKey(pathname: string, rawQuery: string): string {
  const query = previewQuery(rawQuery);
  return query ? `${pathname}?${query}` : pathname;
}

/** How long one preview may spend on the chain before it gives up and is the generic card. */
export const PREVIEW_DEADLINE_MS = 2_500;

export interface ReaderOptions {
  /**
   * How long one reading of a Hand answers for the same address, in milliseconds (default 5 000).
   * A page and its card, and a burst of robots fetching one link, then cost one set of chain
   * reads instead of three per request. A card already says "max-age=300", so five seconds more
   * changes nothing a reader can see.
   */
  ttlMs?: number;
  /** How many addresses are remembered at most (default 1 024); least recently used out first. */
  entries?: number;
  /** The clock of the memory, for tests. */
  now?: () => number;
  /** How long one reading may take before it is the generic card (default PREVIEW_DEADLINE_MS). */
  deadlineMs?: number;
  /** Reads a short link's record from the relays, the first that `accept` takes; `@ahand/deliver`'s `fetchBlob` by default (tests give their own). */
  fetchOpen?: (relays: readonly string[], reader: { rcpt: `0x${string}`; conversation: `0x${string}` }, timeoutMs: number, accept: (text: string) => boolean) => Promise<string | undefined>;
}

/**
 * The Hand's address a short link's path names: its path and query, read from the relays, checked
 * against the card key or the open key, and checked to be a Hand's address. Undefined when no
 * relay gave it, or it is not one. Of an open short link's record only what stood before `#` is
 * used: the link in it is never in a card.
 */
async function shortPartsOf(config: ViewConfig, pathname: string, fetchOpen: NonNullable<ReaderOptions["fetchOpen"]>): Promise<{ pathname: string; query: string } | undefined> {
  if (config.relays.length === 0) return undefined;
  const cardKey = cardKeyIn(pathname);
  const openKey = openKeyIn(pathname);
  let open: string | undefined;
  if (cardKey) {
    const accept = (text: string) => openPartInCard(cardKey, text) !== undefined;
    const text = await fetchOpen(config.relays, cardReader(cardKey), SHORT_DEADLINE_MS, accept);
    open = text === undefined ? undefined : openPartInCard(cardKey, text);
  } else if (openKey) {
    const accept = (text: string) => restInOpenRecord(openKey, text) !== undefined;
    const text = await fetchOpen(config.relays, openReader(openKey), SHORT_DEADLINE_MS, accept);
    const rest = text === undefined ? undefined : restInOpenRecord(openKey, text);
    open = rest === undefined ? undefined : openPartOf(rest);
  }
  if (open === undefined) return undefined;
  const url = new URL(addressFromRest(config.site, open, { withLink: false }));
  if (!HAND_PATH.test(url.pathname)) return undefined;
  return { pathname: url.pathname, query: url.search.slice(1) };
}

const fetchWithDeliver: NonNullable<ReaderOptions["fetchOpen"]> = async (relays, reader, timeoutMs, accept) => (await import("@ahand/deliver")).fetchBlob(relays, reader, { timeoutMs, accept });

export function readerFor(config: ViewConfig, client?: PublicClient, options: ReaderOptions = {}): Reader {
  const hands = handReaderFor(config, client, options);
  const fetchOpen = options.fetchOpen ?? fetchWithDeliver;
  const now = options.now ?? Date.now;
  // A short link's open part never changes while it lives: a page and its card read it once.
  const opens = new Lru<{ until: number; parts: Promise<{ pathname: string; query: string } | undefined> }>(options.entries ?? 1_024);
  async function shortPreview(pathname: string): Promise<Preview> {
    let found = opens.get(pathname);
    if (!found || found.until <= now()) {
      found = { until: now() + 60_000, parts: shortPartsOf(config, pathname, fetchOpen).catch(() => undefined) };
      opens.set(pathname, found);
    }
    const parts = await found.parts;
    // Not found may be the relays, not the link: nobody keeps the generic card that stands for it.
    if (!parts) return UNREAD;
    const preview = await hands.preview(parts.pathname, parts.query);
    if (preview.kind !== "hand") return preview;
    // The card and the page are this path's: `d` is not in it, the image is drawn from it again.
    const { d: _d, ...rest } = preview;
    return { ...rest, path: pathname, ...(inkIn(parts.query) ? { ink: true as const } : {}) };
  }
  return {
    // The site's own pages get the site's card, a bare link's the generic one, a Hand's its own.
    preview: (pathname, rawQuery) =>
      SHORT_PATH.test(pathname) ? shortPreview(pathname) : HAND_PATH.test(pathname) ? hands.preview(pathname, rawQuery) : Promise.resolve(BARE_PATH.test(pathname) ? GENERIC : SITE),
  };
}

function handReaderFor(config: ViewConfig, client: PublicClient | undefined, options: ReaderOptions): Reader {
  const read = chainReaderFor(config, client, options.deadlineMs ?? PREVIEW_DEADLINE_MS);
  const ttl = options.ttlMs ?? 5_000;
  if (ttl <= 0) return read;
  const now = options.now ?? Date.now;
  const memory = new Lru<{ until: number; preview: Promise<Preview> }>(options.entries ?? 1_024);
  return {
    preview(pathname, rawQuery) {
      if (!HAND_PATH.test(pathname)) return Promise.resolve(GENERIC);
      const key = previewKey(pathname, rawQuery);
      const found = memory.get(key);
      if (found && found.until > now()) return found.preview;
      // The reader never throws (anything wrong is the generic card), so a reading is kept as is.
      // It reads the very query the key holds, so what is kept for the key is what the key names.
      // A transient one is kept too: the card it gives is sent no-store, and the memory still
      // spares a failing node a burst of reads.
      const entry = { until: now() + ttl, preview: read.preview(pathname, previewQuery(rawQuery)) };
      memory.set(key, entry);
      return entry.preview;
    },
  };
}

/** The reader's own refusal of an address: an answer about it, not a failure to read. */
class Refused extends Error {}

/**
 * The reader with no memory: every call reads the chain.
 *
 * One reading is `hands(id)` and the latest block, sent together as one JSON-RPC batch (a closed
 * Hand adds `thanks(id)`), and nothing else: the token's facts come from VIEW_TOKENS, never from
 * the token. CCIP-Read is off, so no contract can send the server to a URL of its own (`OffchainLookup`),
 * and the whole reading has one deadline, after which the answer is the generic card.
 */
function chainReaderFor(config: ViewConfig, client: PublicClient | undefined, deadlineMs: number): Reader {
  const chainClient =
    client ??
    (createPublicClient({
      transport: config.rpcs
        ? fallback(config.rpcs.map((rpc) => http(rpc, { timeout: deadlineMs, retryCount: 0, batch: true })), { retryCount: 0 })
        : http(config.rpc, { timeout: deadlineMs, retryCount: 0, batch: true }),
      ccipRead: false,
    }) as PublicClient);
  // No VIEW_CANONICAL means no canonical Core: an address that leaves Core's address out is then
  // the generic card. The SDK's own default (its CANONICAL_CORE) is never assumed here.
  // The site's chain is VIEW_CHAIN: an address leaves it out of its path.
  const options = { canonicalCore: config.canonical ?? null, siteChain: config.chainId };
  const listed = (token: Address) => config.tokens.find((t) => isAddressEqual(t.address, token));
  // The Hands the site does not show (VIEW_NOT_SHOWN): refused by their number, before the chain is read.
  const notShown = new Set(config.notShown ?? []);

  async function read(pathname: string, query: string): Promise<Preview> {
    const address = `${config.site}${pathname}${query ? `?${query}` : ""}`;
    // The Hand and the clock, read once and together, for viewOf and for the terms alike.
    let reading: ReturnType<typeof readWithClock> | undefined;
    const readWithClock = (core: Address, handId: bigint) =>
      Promise.all([readHand(chainClient, core, handId), chainNow(chainClient)]);
    // viewOf reads the address as written and checks `d` against the Hand's dataHash; any chain
    // or Core outside VIEW_CHAIN and VIEW_CORES, and a Hand never raised, is refused here.
    const getHand = async ({ chainId, core, handId }: { chainId?: number; core?: Address; handId?: bigint }): Promise<Hand> => {
      if (chainId !== config.chainId || !core || handId === undefined) throw new Refused("not a Hand this server reads");
      if (!config.trusted.some((trusted) => isAddressEqual(trusted, core))) throw new Refused("not a Core this server trusts");
      if (notShown.has(notShownKey(chainId, core, handId))) throw new Refused("a Hand the site does not show");
      reading = readWithClock(core, handId);
      const [{ coreHand, hand }] = await reading;
      if (coreHand.openedAt === 0) throw new Refused("no such Hand");
      return hand;
    };
    const { seen, hand, publicPart } = await viewOf(address, getHand, options);
    if (!hand || !reading || seen.chainId === undefined || !seen.core || seen.handId === undefined) return GENERIC;

    const [{ coreHand, stateAt }, now] = await reading;
    const state = stateAt(now.timestamp);
    if (state === "missing") return GENERIC;
    const token = listed(coreHand.token);
    const reward = coreHand.reward > 0n ? { amount: coreHand.reward, ...(token ? { token } : {}) } : undefined;
    const words = publicPart ? describedBy(hand, publicPart) : {};
    return {
      kind: "hand",
      chainId: seen.chainId,
      core: seen.core,
      handId: seen.handId,
      path: pathname,
      ...(publicPart ? { d: rawD(query) } : {}),
      ...words,
      state,
      date: state === "thanked" || state === "refunded" ? coreHand.closedAt : coreHand.expiry,
      ...(reward ? { reward } : {}),
      block: now.number,
    };
  }

  return {
    async preview(pathname, rawQuery) {
      if (!HAND_PATH.test(pathname)) return GENERIC;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<Preview>((done) => {
        timer = setTimeout(() => done(UNREAD), deadlineMs);
      });
      try {
        return await Promise.race([read(pathname, previewQuery(rawQuery)), late]);
      } catch (error) {
        // A mismatch, an unknown Core or Hand, a refused address or an unreachable chain: the
        // generic card, never an error page and never a word that was not checked. A refusal is
        // an answer about the address; anything else (the node, the network) is transient.
        return error instanceof LinkError || error instanceof Refused ? GENERIC : UNREAD;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/**
 * The title (and public details) that hang on the Hand's dataHash, read with the SDK's own reader
 * of a description. An unlisted Hand's details stay hidden inside the link, so only its title is
 * here. Lists a shaker hung on a Shake never travel in `d` and are never read.
 */
function describedBy(hand: Hand, publicPart: MatchedData): { title?: string; content?: string } {
  const read = readDescriptionOf(hand, publicPart);
  const out: { title?: string; content?: string } = {};
  if (read.title !== undefined && read.title.trim() !== "") out.title = read.title;
  if (read.content !== undefined && read.content.trim() !== "") out.content = read.content;
  return out;
}

/**
 * A Hand's terms in the reader's words: no amount at all for a Hand with no reward, and for a
 * reward in a token the app does not list only that it is one (no amount, no "$").
 */
export function termsOf(preview: Extract<Preview, { kind: "hand" }>, lang: Lang): Terms {
  const { state, date, reward } = preview;
  if (!reward) return { state, date };
  if (!reward.token) return { state, date, unknownToken: true };
  return { state, date, amount: amountText(reward.amount, reward.token, lang) };
}

/** What the preview may say of an address, as the shared card reads it. */
export function factsOf(preview: Preview, lang: Lang): HandFacts {
  if (preview.kind === "site") return { kind: "site" };
  if (preview.kind === "generic") return { kind: "generic" };
  return {
    kind: "hand",
    ...(preview.title !== undefined ? { title: preview.title } : {}),
    ...(preview.content ? { details: preview.content } : {}),
    terms: termsOf(preview, lang),
  };
}
