import { BPS, LinkError, UntrustedCore, cardKeyIn, carryFor, encodeLive, fromText, isCoreRefusal, isDataOf, openAddress, openKeyIn, openLink, packAttachments, shake, peekLink, seenIn, shakeAs, toAddress, type AddressShape, type Hand, type LinkHead, type LinkOptions, type OpenedAddress, type ShakerSigner, type Statement } from "@ahand/sdk";
import { messageIdOf } from "@ahand/sdk/app";
import { chainName } from "../../i18n/common/chain";
import { BaseError, ContractFunctionRevertedError, isAddressEqual, zeroAddress, type Address } from "viem";

import { routeHandsOf, type RouteHand } from "../../ui/route-hands";

/**
 * The logic of the Hand view and the Shake, kept free of React, of the configuration and of the
 * network, so it is tested offline (held.test.ts). Both screens of this package import it; /give
 * and /print take only the refusal of a Hand the site does not show (`notShownFailure`), which they
 * draw with the Hand view's own `Refused`.
 *
 * Nothing here writes a link anywhere: the caller holds what these functions return in memory.
 */

/** What this tab holds (store/memory.ts), as far as this module needs it. */
export interface Held {
  /** What stood before `#`: the site, the path and any `?d=`; empty for a bare link pasted alone. */
  before: string;
  fragment: string;
}

/** What the router matched: the path and its params (`chain`, `core`, `hand`), and the query. */
export interface PlaceOf {
  path: string;
  search: string;
  params: Record<string, string>;
}

/** Which of the three arrivals a place is. */
export type Arrival =
  /** A link this tab holds belongs to this place. */
  | { kind: "link"; held: Held }
  /** A numbered or described address with no link: the public view. */
  | { kind: "public"; chainId: number; core?: Address; handId: bigint; search: string }
  /** An open short link (`/<open key>`, nothing after `#`): its long address is read from the relays and opened. */
  | { kind: "short"; openKey: Uint8Array }
  /** Nothing to show: no link held, no Hand in the path. */
  | { kind: "nothing" };

/** The path of what stood before `#`, or undefined when it is not a web address. */
export function pathOf(before: string): string | undefined {
  if (before === "") return undefined;
  try {
    return new URL(before).pathname;
  } catch {
    return undefined;
  }
}

/**
 * Whether the held link is the one this place shows. A link that arrived with an address belongs
 * to the path it arrived on; a bare link (under "/h/", or pasted alone) belongs to "/h/" and to the Hand it names.
 * Anything else (a newer Hand's public view opened from a closed one, say) is the public view:
 * the link held for another Hand is never shown under this one's number.
 */
export function arrivalOf(place: PlaceOf, held: Held | undefined, peek?: (fragment: string) => LinkHead | undefined): Arrival {
  const { chain, core, hand } = place.params;
  const numbered = chain !== undefined && hand !== undefined;
  // An open short link holds nothing after `#`: its whole address is read from the relays, whatever this tab held before.
  const openKey = numbered ? undefined : openKeyIn(place.path);
  if (openKey) return { kind: "short", openKey };
  if (held && held.fragment !== "") {
    const path = pathOf(held.before);
    if (!numbered && (held.before === "" || path === "/h/")) return { kind: "link", held };
    // A short link with a card (/<card key>) belongs to the path it arrived on, until it is opened into its long address.
    if (!numbered && path !== undefined && path === place.path && cardKeyIn(path)) return { kind: "link", held };
    if (numbered && path === place.path) return { kind: "link", held };
    if (numbered && held.before === "" && peek) {
      const head = peek(held.fragment);
      if (head && String(head.chainId) === chain && head.handId.toString() === hand && (core === undefined || isAddressEqual(head.core, core as Address))) {
        return { kind: "link", held };
      }
    }
  }
  if (numbered) {
    return { kind: "public", chainId: Number(chain), ...(core ? { core: core as Address } : {}), handId: BigInt(hand), search: place.search };
  }
  return { kind: "nothing" };
}

/** Whether this build reads a chain and a Core (its trusted list, and a client for the chain). */
export type Trusts = (chainId: number, core: Address) => boolean;

/**
 * Opens a held link against the Hand it names: as a whole address when it came with one (what
 * stands before `#` must agree with the link), as a bare link otherwise. `getHand` is the SDK's
 * `getHandFor`, which fails closed on any chain or Core outside the build's list.
 *
 * Whether the address and its link name one Hand is judged first, from their first bytes alone,
 * before the public part is weighed and before the network is asked. The SDK's `openAddress`
 * weighs the public part first, so a link under another Hand's address used to read "part of this
 * address doesn't match", and a path naming a chain this build does not read used to read
 * "another hand". Here:
 *
 * - a path (or a link) naming a chain or a Core this build does not read is said as that
 *   (`UntrustedCore`, the "doesn't read" sentence), when `trusts` is given;
 * - a path naming another Hand than the link (another number, or another Core this build reads)
 *   is `another-hand`;
 * - the right Hand with a public part that is not its own stays `unmatched-data`, from the SDK.
 */
export async function openHeld(held: Held, getHand: (head: LinkHead) => Promise<Hand>, options: LinkOptions, trusts?: Trusts): Promise<OpenedAddress> {
  if (held.before === "") {
    const opened = await openLink(fromText(held.fragment), getHand, options);
    return { ...opened, seen: { shape: "bare" } };
  }
  const seen = seenIn(held.before, options);
  if (seen.shape !== "bare") {
    const head = peekLink(fromText(held.fragment), options);
    if (trusts && !trusts(seen.chainId!, seen.core!)) throw new UntrustedCore(seen.chainId!, seen.core!);
    if (trusts && !trusts(head.chainId, head.core)) throw new UntrustedCore(head.chainId, head.core);
    if (seen.chainId !== head.chainId || seen.handId !== head.handId || !isAddressEqual(seen.core!, head.core)) {
      throw new LinkError("another-hand", "the address shows one Hand and the link is for another");
    }
  }
  return openAddress(`${held.before}#${held.fragment}`, getHand, options);
}

/**
 * A failure as the screen says it: a message id, the label over it, and, for the
 * lens only, the error's own class name.
 */
export interface Failure {
  id: string;
  /** What the sentence under `id` fills in: the networks' names, for a link to another network. */
  values?: Record<string, string>;
  /**
   * The label in mono, as written in English: Core's own names (`CORE · NotRaised`) or the app's
   * (`LINK · NOT-THIS-HAND`, `NETWORK`). Tests and the lens read it.
   */
  code: string;
  /** The app-made label in the reader's language (hand/en.ts, ru.ts); absent when the label is Core's own. */
  label?: { id: string; values?: Record<string, string> };
  /** The error's own class name (viem's, say), and for a short link not found the relays asked: shown in the lens only, never as the label. */
  detail?: string;
  /**
   * The network could not be reached, or did not answer: no verdict on the link. The screen
   * keeps the link, says so, and tries again (never set for anything the link itself got wrong).
   */
  network?: true;
  /**
   * The Hand this site does not show (`notShownFailure`): the lens names it, and the refusal leads
   * to its page under /my/raised, where what moves its money is, its words left out.
   */
  hand?: { chainId: number; core: Address; handId: bigint };
  /** The same address at the other site, for a Hand that site reads (src/elsewhere.ts). It may hold a live link: for a press, never for the page. */
  there?: string;
  /** The refused link is an answer (a give link): the refusal leads on to /thank, which thanks with it. */
  answer?: true;
}

/** The sentence of a Hand the site does not show (not-shown.ts); `{site}` is the site's host. */
export const NOT_SHOWN = "hand.notShown";

/**
 * The refusal of a Hand the configuration lists as not shown: one line that this site does not
 * show it, nothing to try again, and nothing of the Hand read. The Hand is known from its path or
 * its link's first bytes alone, and so is whether the link is an answer (`kind` "give").
 */
export function notShownFailure(hand: { chainId: number; core: Address; handId: bigint }, site: string, kind?: LinkHead["kind"]): Failure {
  return { id: NOT_SHOWN, values: { site }, code: "NOT SHOWN", label: { id: "hand.code.notShown" }, hand, ...(kind === "give" ? { answer: true as const } : {}) };
}

/** The label of a failure that the network caused: the reader can try again. */
export const NETWORK = "NETWORK";

/** The LinkError codes the SDK has; each one has its label in hand/en.ts and ru.ts. */
export const LINK_CODES = ["malformed", "unsupported", "no-canonical-core", "non-canonical", "too-long", "another-hand", "not-this-hand", "invalid", "unmatched-data"] as const;

/**
 * Whether a reverted call is somewhere in the error's chain: that is an answer, not the network.
 * viem also files a node's own JSON-RPC -32603 under a revert when the answer carries a message
 * (`getContractError`); with no revert data and no "revert" in that message it is the node failing,
 * not the contract answering, and it is the network's (the offline band and its retry).
 */
function reverted(error: BaseError): boolean {
  const revert = error.walk((cause) => cause instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null;
  if (!revert) return false;
  if (revert.raw !== undefined && revert.raw !== "0x") return true;
  const internal = error.walk((cause) => (cause as { code?: unknown }).code === INTERNAL_RPC_CODE) !== null;
  return !internal || /revert/i.test(revert.reason ?? "");
}

/** JSON-RPC's "internal error", which viem's getContractError reads as a revert when it has a message. */
const INTERNAL_RPC_CODE = -32603;

/**
 * The sentence for anything that stopped a link from opening or a call from going through.
 * "names a contract this site doesn't read", "made by a newer app" and "doesn't know a main
 * contract" are three ids (the SDK's messageIdOf). A route that leaves the giver less than the
 * raiser's minimum has its own sentence, Core's `BelowMinClaim`. A failure of the transport or of
 * the RPC (any viem error that is none of the above and no revert) is the network's: labelled
 * NETWORK, flagged `network`, said with "nothing was sent" when the tab holds a link (`held`),
 * with viem's class name kept for the lens only. Anything else is said as
 * unknown, never as a verdict on the link.
 */
/**
 * `site`: this site's own network. A link to a trusted Core on another network is then said as that:
 * the hand is on another network, which is what an old test link is once the site moved. `there`
 * says where that network's site opens it, when there is one.
 */
export function failureOf(error: unknown, { held = true, site, there }: { held?: boolean; site?: { id: number; name: string }; there?: (chainId: number) => string | undefined } = {}): Failure {
  if (error instanceof Error && error.name === "ShortNotFound") {
    // Not found is all that is known: a link carries no date, so it is never said to have ended. Which relays were asked is the lens's.
    const asked = relayHosts((error as { relays?: unknown }).relays);
    // No relay answered at all: the network's failure, which the screen asks about again by itself.
    if ((error as { answered?: unknown }).answered === false) return { id: held ? "hand.offline.opening" : "common.time.offline", code: NETWORK, label: { id: "hand.code.network" }, network: true, ...(asked ? { detail: `${error.name} · ${asked}` } : {}) };
    return { id: "hand.short.lost", code: "LINK · SHORT-LOST", label: { id: "hand.code.link.short-lost" }, ...(asked ? { detail: `${error.name} · ${asked}` } : {}) };
  }
  if (error instanceof ShakeNotConfirmed) {
    return { id: error.refused ? "shake.error.refused" : "shake.error.unconfirmed", code: "ACCOUNT · NOT-CONFIRMED", label: { id: "hand.code.unconfirmed" } };
  }
  if (error instanceof UntrustedCore) {
    const values = { chain: String(error.chainId), core: error.core };
    const code = `UNTRUSTED · CHAIN ${values.chain} · CORE ${values.core}`;
    if (site && error.chainId !== site.id) {
      const sentence = { chain: chainName({ id: error.chainId, name: `chain ${error.chainId}` }), network: chainName(site) };
      const address = there?.(error.chainId);
      return { id: "link.otherChain", values: sentence, code, label: { id: "hand.code.untrusted", values }, ...(address ? { there: address } : {}) };
    }
    return { id: messageIdOf(error), code, label: { id: "hand.code.untrusted", values } };
  }
  if (error instanceof LinkError) {
    if (error.code === "invalid" && /less than the Hand's minimum/.test(error.message)) {
      return { id: "core.BelowMinClaim", code: "LINK · INVALID · BELOWMINCLAIM", label: { id: "hand.code.belowMinClaim" } };
    }
    return { id: messageIdOf(error), code: `LINK · ${error.code.toUpperCase()}`, label: { id: `hand.code.link.${error.code}` } };
  }
  if (isCoreRefusal(error)) return { id: messageIdOf(error), code: `CORE · ${error.name}` };
  if (error instanceof BaseError && !reverted(error)) {
    return { id: held ? "hand.offline.opening" : "common.time.offline", code: NETWORK, label: { id: "hand.code.network" }, detail: error.name, network: true };
  }
  return { id: "common.error.unknown", code: "ERROR", label: { id: "hand.code.error" }, ...(error instanceof Error ? { detail: error.name } : {}) };
}

/** The hosts of the relays a short link was asked of, as one line, or nothing when none are named. */
function relayHosts(relays: unknown): string | undefined {
  if (!Array.isArray(relays)) return undefined;
  const hosts = relays.filter((relay): relay is string => typeof relay === "string").map((relay) => {
    try {
      return new URL(relay).host;
    } catch {
      return relay;
    }
  });
  return hosts.length > 0 ? hosts.join(" · ") : undefined;
}

/** Whether trying again could change the answer: the network's failures and unknown ones, never a verdict on the link. */
export function canRetry(failure: Failure): boolean {
  // A short link not found may be the network too: the relays are asked again.
  return failure.code === NETWORK || failure.id === "common.error.unknown" || failure.id === "hand.short.lost";
}

/** How long the screen waits before it asks the network again on its own. */
export const RETRY_MS = 4_000;

/** As much of `document` as the retry needs. */
export interface VisiblePage {
  visibilityState: string;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

/** Timers, replaceable in a test. */
export interface RetryClock {
  set(run: () => void, ms: number): number;
  clear(id: number | undefined): void;
}

const TIMEOUTS: RetryClock = {
  set: (run, ms) => setTimeout(run, ms) as unknown as number,
  clear: (id) => clearTimeout(id),
};

/**
 * Calls `retry` every `ms` while the page is visible, and at once when it becomes visible again;
 * a hidden tab asks nothing. Returns the stop. The interval is a wait, not a time shown or
 * compared with anything: the one clock of the screens stays the chain's.
 */
export function retryWhileVisible(retry: () => void, page: VisiblePage, ms: number = RETRY_MS, clock: RetryClock = TIMEOUTS): () => void {
  let timer: number | undefined;
  const visible = () => page.visibilityState === "visible";
  const arm = () => {
    timer = clock.set(() => {
      timer = undefined;
      if (!visible()) return;
      retry();
      arm();
    }, ms);
  };
  const changed = () => {
    clock.clear(timer);
    timer = undefined;
    if (!visible()) return;
    retry();
    arm();
  };
  if (visible()) arm();
  page.addEventListener("visibilitychange", changed);
  return () => {
    clock.clear(timer);
    timer = undefined;
    page.removeEventListener("visibilitychange", changed);
  };
}

/**
 * The route as people: the raiser, each Shake, and the giver of a give link, from the kit's
 * `routeHandsOf`. A pass that named where its share lands shows that address; one that kept
 * nothing is "someone"; one that named the raiser's own address carries the "raiser" flag.
 * Positions and facts, never relationships.
 */
export function routeHands(opened: Pick<OpenedAddress, "hand" | "signedShakes" | "signedGive">): RouteHand[] {
  return routeHandsOf(opened);
}

/** One list of statements a shaker hung on its own Shake (or a giver on its Give), for the lens only. */
export interface ShakerStatements {
  /** The Shake's position on the route, or "give". */
  at: number | "give";
  statements: Statement[];
}

/**
 * Lists that hang on a Shake's or the Give's own dataHash: shakers' words, not the raiser's. They
 * are shown only in the lens, under "added by a shaker, not the raiser".
 */
export function shakerStatements(opened: Pick<OpenedAddress, "signedShakes" | "signedGive" | "statements">): ShakerStatements[] {
  const found: ShakerStatements[] = [];
  const zero = /^0x0+$/;
  opened.signedShakes.forEach(({ shake }, at) => {
    if (zero.test(shake.dataHash)) return;
    const list = opened.statements.find((candidate) => isDataOf(shake.dataHash, candidate));
    if (list) found.push({ at, statements: list });
  });
  const give = opened.signedGive?.give;
  if (give && !zero.test(give.dataHash)) {
    const list = opened.statements.find((candidate) => isDataOf(give.dataHash, candidate));
    if (list) found.push({ at: "give", statements: list });
  }
  return found;
}

/** The step of the share slider, in basis points: a whole percent, so the share is read as "6%", never "6.5%". */
export const KEEP_STEP = 100;

/**
 * The most a shaker can keep: the claim that reached it, less the raiser's minimum for the
 * giver (Core refuses a route that leaves less). Rounded down to the slider's step, so the
 * slider's last stop is a share Core takes.
 */
export function marginMax(claimBps: number, minClaimBps: number): number {
  const room = Math.max(0, claimBps - minClaimBps);
  return room - (room % KEEP_STEP);
}

/** The share of the reward a keep of `marginBps` would be if the route is thanked: reward × keep / 10 000. */
export function shareOf(reward: bigint, marginBps: number): bigint {
  return (reward * BigInt(marginBps)) / BigInt(BPS);
}

/** What the written link says about the Shake just made, read back from its own bytes. */
export interface ReadBack {
  /** Where the share lands; undefined when the Shake keeps nothing. */
  payee?: Address;
  marginBps: number;
  /** The claim the new link passes on. */
  nextClaimBps: number;
  /** How many passes the new link carries. */
  shakes: number;
}

/** Reads the last Shake back out of an opened link. */
export function readBackOf(opened: Pick<OpenedAddress, "signedShakes">): ReadBack {
  const last = opened.signedShakes.at(-1);
  if (!last) throw new Error("the link carries no pass to read back");
  const { payee, claimBps, nextClaimBps } = last.shake;
  return {
    ...(isAddressEqual(payee, zeroAddress) ? {} : { payee }),
    marginBps: claimBps - nextClaimBps,
    nextClaimBps,
    shakes: opened.signedShakes.length,
  };
}

/** A Shake made: the new address in its shape, the bare digits for a QR, and what it says. */
export interface Made {
  address: string;
  /** The bare address with everything inside, as digits: what a QR carries. */
  qr: string;
  shape: AddressShape;
  readBack: ReadBack;
  /** The key the Hand was passed on to, as an address, lower case: what the device knows its own link by (screens/shake/own.ts). */
  key: string;
}

/** The account asked to stand behind a Shake did not confirm it: no link was made. */
export class ShakeNotConfirmed extends Error {
  override readonly name = "ShakeNotConfirmed";
  constructor(readonly refused: boolean) {
    super(refused ? "the account refused to confirm the pass" : "the account gave no confirmation of the pass");
  }
}

/**
 * Passes the opened link on: a new Shake signed by the link key, in
 * this page, with no account, or with `account` standing behind it (the SDK's `shakeAs`): then
 * whoever the link reaches next can check that this account passed it on. The address keeps the shape it came in, with its public part as it
 * came: who can see the words is the raiser's choice, not a shaker's. The written address is then
 * opened again from its own bytes, against the same Hand, and what it says is returned: the
 * screen shows that, not what was asked for.
 */
export async function makeShake(
  opened: OpenedAddress,
  terms: { marginBps: number; payee?: Address },
  site: string,
  options: LinkOptions,
  account?: ShakerSigner,
): Promise<Made> {
  const { marginBps, payee } = terms;
  if (!Number.isInteger(marginBps) || marginBps < 0) throw new RangeError("a share is a whole number of basis points");
  if (marginBps > 0 && !payee) throw new Error("a share needs an address to land at");
  // A pass that keeps nothing may still name its shaker: Core records the address with a margin of zero.
  const claim = opened.end.claimBps;
  if (claim - marginBps < opened.hand.minClaimBps) throw new LinkError("invalid", "the route leaves the giver less than the Hand's minimum");

  const shape = opened.seen.shape;
  const carry = carryFor(opened, shape);
  const publicPart = carry.publicPart && packAttachments(carry.publicPart);
  const shakeTerms = { payee: payee ?? zeroAddress, nextClaimBps: claim - marginBps };
  const linkOptions = { ...options, ...(publicPart ? { publicPart } : {}) };
  const { link } = account ? await shakeAs(opened, shakeTerms, account, linkOptions, carry.linkPart) : await shake(opened, shakeTerms, linkOptions, carry.linkPart);
  const address = toAddress({ site, link, shape, ...(carry.publicPart ? { publicPart: carry.publicPart } : {}) }, options);

  // Read back from what was written, with no network: the Hand is the one just proven.
  const written = await openAddress(address, async () => opened.hand, options);
  const bare = shape === "bare" ? link : await encodeLive({ domain: written.domain, hand: written.hand, signedShakes: written.signedShakes, seed: written.seed!, attachments: carryFor(written, "bare").linkPart }, options);
  const qr = toAddress({ site, link: bare, shape: "bare", form: "digits" }, options);
  return { address, qr, shape, readBack: readBackOf(written), key: written.signedShakes.at(-1)!.shake.nextKey.toLowerCase() };
}
