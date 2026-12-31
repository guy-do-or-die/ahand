import {
  askSigner,
  checkGiveOnChain,
  fromText,
  getHandFor,
  isCoreRefusal,
  isErc6492,
  peekLink,
  readDescription,
  readShaker,
  unwrapErc6492,
  type AccountSetup,
  type CoreRefusal,
  type LinkHead,
  type LinkOptions,
  type OpenedAddress,
} from "@ahand/sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { erc20Abi, isAddressEqual, type Address } from "viem";

import { CLIENTS, clientOf, trusts, useBlockRead, watcherOf } from "../../chain";
import { config, LIST_SHAKERS } from "../../config";
import { linkThere } from "../../elsewhere";
import { LINK_OPTIONS } from "../../chain/paths";
import { useNames, useQuietIndex, type AccountName } from "../../names";
import { notShown, SITE_NAME } from "../../not-shown";
import { navigate } from "../../router";
import { openShort, shortHeld } from "../../short";
import { noteUnread } from "../../store/by-list";
import { openedLink, remember } from "../../store/memory";
import { handDescriptionOf, type HandDescription } from "../../ui";
import { routeHandsOf, withPeople, type RouteHand } from "../../ui/route-hands";
import { forHand, handKey, type Mode } from "../../store/db";
import { onCopies } from "../../store/copies";
import { ownPasses } from "../shake/own";
import { seenAs } from "../shake/seen";
import { failureOf, notShownFailure, openHeld, type Failure, type Held } from "./held";

/**
 * The build's side of opening a link, shared by the Hand view and the Shake (both of this
 * package): the SDK's options for this build, `getHandFor` over the build's own trusted list (it
 * fails closed on any other chain or Core), and a hook that opens the link this tab holds.
 */

/** The link format's options for this build (chain/paths.ts): the main contract and the site's chain. */
export { LINK_OPTIONS };

/** `hands(id)` of a trusted Core only; anything else throws `UntrustedCore`. */
export const getHand = getHandFor(CLIENTS, config.cores.trusted);

/** What a link names, read from its first bytes with no network; undefined for a link that can't be read. */
export function peekHeld(fragment: string): LinkHead | undefined {
  try {
    return peekLink(fromText(fragment), LINK_OPTIONS);
  } catch {
    return undefined;
  }
}

/** The refusal of a held link to a Hand on another network, with the way to the site that reads it; undefined for any other error. */
export function otherNetwork(error: unknown, held: Held): Failure | undefined {
  const failure = failureOf(error, { site: config.chain, there: (chainId) => linkThere(config.elsewhere, chainId, held) });
  return failure.id === "link.otherChain" ? failure : undefined;
}

export type Opening =
  | { status: "checking" }
  | { status: "open"; opened: OpenedAddress }
  /**
   * The network did not answer. Nothing is judged and nothing is lost: the link stays in this
   * tab's memory, and `retry` reads again without asking for it. A try already under way is not
   * started twice.
   */
  | { status: "unreachable"; failure: Failure; retry: () => void }
  /** A verdict on the link, or a failure of unknown cause; `retry` opens it once more (the screen offers it only when `canRetry`). */
  | { status: "failed"; failure: Failure; retry: () => void };

type Settled = { status: "checking" } | { status: "open"; opened: OpenedAddress } | { status: "unreachable"; failure: Failure } | { status: "failed"; failure: Failure };

/**
 * Opens the held link and proves it against the Hand Core keeps (openAddress, or openLink for a
 * bare link pasted alone). The link's text is only ever a dependency here: it is not logged,
 * stored or sent anywhere but into the SDK in this tab. `held` undefined: nothing to open.
 *
 * A failure of the network is not a verdict: the status is "unreachable", the held
 * link is untouched, and each `retry` opens it again. While a later try runs, the status stays
 * "unreachable", so the screen does not flicker between the band and the skeleton. A failure
 * whose cause is unknown carries the same `retry`, for the reader's "Try again".
 */
export function useOpening(held: Held | undefined): Opening | undefined {
  const key = held ? `${held.before}#${held.fragment}` : undefined;
  const [state, setState] = useState<{ key?: string; opening: Settled }>({ opening: { status: "checking" } });
  const [attempt, setAttempt] = useState(0);
  const busy = useRef(false);
  useEffect(() => {
    if (!held) return;
    let live = true;
    busy.current = true;
    setState((before) => (before.key === key && before.opening.status === "unreachable" ? before : { key, opening: { status: "checking" } }));
    const settle = (opening: Settled) => {
      if (!live) return;
      busy.current = false;
      setState({ key, opening });
    };
    const open = async (): Promise<OpenedAddress | { refused: Failure } | undefined> => {
      const short = shortHeld(held.before, held.fragment);
      if (!short) {
        // A Hand the site does not show is refused by the number its link names, before the link
        // is opened and before the network is asked: its words are never read here.
        const head = peekHeld(held.fragment);
        if (head && notShown(head)) return { refused: notShownFailure({ chainId: head.chainId, core: head.core, handId: head.handId }, SITE_NAME, head.kind) };
        return openHeld(held, getHand, LINK_OPTIONS, trusts);
      }
      // A short link: fetch the long address it points at and hold that instead. The screen then
      // opens the long one as always (this effect runs again with it), at the long address's own path.
      // A short link carries no number, so the relays are asked for its record by its own key
      // before a Hand the site does not show can be known; that Hand's `d` is then kept out of the
      // address bar, and the long address is refused as above, before it is opened.
      const long = await openShort(short, held.before, config.site, config.relays, config.firstRelays ? { first: config.firstRelays } : {}).catch((error: unknown) => {
        noteUnread();
        throw error;
      });
      if (!live) return undefined;
      remember({ ...long, via: openedLink()?.via ?? "address" });
      const url = new URL(long.before);
      const head = peekHeld(long.fragment);
      const search = head && notShown(head) ? "" : url.search;
      if (url.pathname !== "/") navigate(url.pathname + search, { replace: true });
      return undefined;
    };
    open().then(
      (opened) => {
        if (opened && "refused" in opened) settle({ status: "failed", failure: opened.refused });
        else if (opened) settle({ status: "open", opened });
      },
      (error: unknown) => {
        const failure = failureOf(error, { site: config.chain, there: (chainId) => linkThere(config.elsewhere, chainId, held) });
        settle(failure.network ? { status: "unreachable", failure } : { status: "failed", failure });
      },
    );
    return () => {
      live = false;
      busy.current = false;
    };
  }, [key, attempt]); // `key` carries the held link
  const retry = useCallback(() => {
    if (!busy.current) setAttempt((n) => n + 1);
  }, []);
  if (!held) return undefined;
  const opening = state.key === key ? state.opening : { status: "checking" as const };
  return opening.status === "unreachable" || opening.status === "failed" ? { ...opening, retry } : opening;
}

/** Asks the block watcher for the latest block now, without waiting for its next poll. */
export function pollNow(): void {
  void watcherOf().refresh();
}

/**
 * Reading a Hand again after the network failed under a link that had already opened. Every new
 * block reads `hands(id)` again by itself (`useHand`), so on its own the screen only asks for
 * the latest block (`pollNow`); "Try again" also starts the Hand's read afresh, for a chain
 * whose blocks have stopped: the number returned is a `key` for the component that reads.
 */
export function useReread(): [number, () => void] {
  const [again, setAgain] = useState(0);
  const reread = useCallback(() => {
    pollNow();
    setAgain((n) => n + 1);
  }, []);
  return [again, reread];
}

/**
 * Whether the build lists a token: only a listed token's amounts are dollars (`money`'s `listed`).
 * A token that calls itself "USDC" at any other address is not listed.
 */
export function isListed(address: Address | undefined): boolean {
  return knownToken(address) !== undefined;
}

/** A token this build knows: its decimals and the label people read. */
export function knownToken(address: Address | undefined) {
  return address ? config.tokens.find((token) => isAddressEqual(token.address, address)) : undefined;
}

/**
 * The token's decimals: from the build's list, or read once from the token itself for one the
 * list does not name. Undefined until known; nothing is shown as money before then.
 */
export function useDecimals(token: Address | undefined, chainId: number = config.chain.id): number | undefined {
  const known = knownToken(token)?.decimals;
  const [read, setRead] = useState<{ token?: Address; decimals?: number }>({});
  useEffect(() => {
    if (!token || known !== undefined) return;
    let live = true;
    clientOf(chainId)
      .readContract({ address: token, abi: erc20Abi, functionName: "decimals" })
      .then((decimals) => live && setRead({ token, decimals }), () => undefined);
    return () => {
      live = false;
    };
  }, [token, known, chainId]);
  return known ?? (read.token === token ? read.decimals : undefined);
}

/**
 * The Hand card's description of an opened link: the raiser's own words once they matched the
 * dataHash Core keeps (`readDescription`, which reads `ofHand` only), "none" for a Hand that
 * states nothing, and "lost" for one whose words did not all arrive.
 */
export function cardDescription(opened: OpenedAddress): HandDescription {
  return handDescriptionOf(readDescription(opened));
}

/** The forwarder's setup for an account not deployed yet, as the thank screen and the flip ask Core. */
export function setupOf(giverSig: `0x${string}`): AccountSetup | undefined {
  if (!isErc6492(giverSig) || !config.forwarder) return undefined;
  const wrapped = unwrapErc6492(giverSig);
  return wrapped ? { forwarder: config.forwarder, factory: wrapped.factory, factoryData: wrapped.factoryData } : undefined;
}

/**
 * The hands of an opened link's route with the people on it: the raiser, each account that signed
 * its own Shake, and the name each is known by. An account's key proves its Shake here with no network; a
 * contract's is asked of its code, and one that cannot be asked now stays "someone". Names are
 * read only for those accounts. On a hidden Hand nobody outside is told which route is being read,
 * so there everyone goes by the default name of their address (names.ts). A give link does not say
 * how its Hand is seen: `seen` is what the raiser's own device keeps of the Hand it raised.
 */
export function useRouteHands(opened: OpenedAddress | undefined, seen?: Mode): RouteHand[] {
  const [signed, setSigned] = useState<{ of: OpenedAddress; accounts: (Address | undefined)[] }>();
  useEffect(() => {
    if (!opened || opened.signedShakes.length === 0) return;
    let live = true;
    const ask = askSigner(clientOf(opened.head.chainId));
    void Promise.all(
      opened.signedShakes.map((_, position) =>
        readShaker(opened.domain, opened.hand, opened.signedShakes, position, opened, ask).then(
          (reading) => (reading.status === "proved" ? reading.account : undefined),
          () => undefined,
        ),
      ),
    ).then((accounts) => live && setSigned({ of: opened, accounts }));
    return () => {
      live = false;
    };
  }, [opened]);
  const checked = opened !== undefined && (opened.signedShakes.length === 0 || signed?.of === opened);
  const accounts = checked && signed?.of === opened ? signed.accounts : NOBODY;
  // Everyone in one request, so the raiser waits for the signatures too.
  const asked = useMemo(() => (checked ? [opened.hand.raiser, ...accounts.filter((account): account is Address => account !== undefined)] : []), [checked, opened, accounts]);
  const hidden = opened !== undefined && (seen ?? seenAs(opened)) === "hidden";
  // A hidden Hand's screen asks the index nothing, and neither does a sheet opened over it.
  useQuietIndex(hidden);
  const names = useNames(asked, opened !== undefined && !hidden);
  const ours = useOurKeys(opened);
  return opened ? withPeople(routeHandsOf(opened, { lists: LIST_SHAKERS, ours }), accounts, names) : [];
}

/** The keys the person's own passes on the Hand handed it to; none until read, and read again when passes of their other devices open. */
function useOurKeys(opened: OpenedAddress | undefined): ReadonlySet<string> {
  const [read, setRead] = useState<{ of: OpenedAddress; keys: ReadonlySet<string> }>();
  useEffect(() => {
    if (!opened || opened.signedShakes.length === 0) return;
    let live = true;
    const read = () => void ownPasses({ chainId: opened.head.chainId, core: opened.head.core, handId: opened.hand.handId }).then((passes) => live && setRead({ of: opened, keys: new Set(passes.map((pass) => pass.key)) }));
    read();
    const off = onCopies(read);
    return () => {
      live = false;
      off();
    };
  }, [opened]);
  return opened && read?.of === opened ? read.keys : NONE;
}
const NONE: ReadonlySet<string> = new Set();

/** How a Hand raised on this device is seen, as its record here says; undefined on any other device. */
export function useRaisedMode({ chainId, core, handId }: { chainId: number; core: Address; handId: bigint }): Mode | undefined {
  const [mode, setMode] = useState<Mode>();
  const key = handKey(chainId, core, handId);
  useEffect(() => {
    let live = true;
    setMode(undefined);
    forHand("hands", key).then(
      (records) => live && setMode(records[0]?.mode),
      () => undefined, // storage refused: as on a device that did not raise it
    );
    return () => {
      live = false;
    };
  }, [key]);
  return mode;
}

const NOBODY: (Address | undefined)[] = [];

/** The name of one account a screen knows by itself: `ask` as for `useNames`. */
export function useNameOf(account: Address | undefined, ask: boolean): AccountName | undefined {
  const one = useMemo(() => (account ? [account] : []), [account]);
  return useNames(one, ask).get(account?.toLowerCase() ?? "");
}

/** The raiser's name on a route, for the card's line over the words. */
export function raiserOf(hands: readonly RouteHand[]): AccountName | undefined {
  const raiser = hands[0];
  return raiser?.role === "raiser" && raiser.name ? { name: raiser.name, source: raiser.nameFrom! } : undefined;
}

export type GiveCheck = { status: "none" | "checking" | "ok" | "unknown" } | { status: "refused"; refusal: CoreRefusal };

/**
 * Core's own `checkGive` on a give link this tab holds, asked again on every block, as the
 * giver's flip asks it (ui/GiveBack). "refused" carries Core's name; a network failure is
 * "unknown" and changes nothing on the front (the offline line says it). The front
 * must not tell shakers to pass back, or the raiser to open, an answer Core refuses.
 */
export function useGiveCheck(core: Address, opened: OpenedAddress | undefined): GiveCheck {
  const signed = opened?.signedGive;
  const key = opened && signed ? `give:${opened.head.chainId}:${core}:${opened.hand.handId}:${signed.keySig}:${signed.giverSig}` : undefined;
  const read = useBlockRead(
    key,
    async (): Promise<GiveCheck> => {
      try {
        await checkGiveOnChain(clientOf(opened!.head.chainId), core, opened!.hand.handId, opened!.signedShakes, signed!, setupOf(signed!.giverSig));
        return { status: "ok" };
      } catch (error) {
        if (isCoreRefusal(error)) return { status: "refused", refusal: error };
        throw error;
      }
    },
    opened?.head.chainId,
  );
  if (!key) return { status: "none" };
  if (read.data) return read.data;
  return read.error ? { status: "unknown" } : { status: "checking" };
}
