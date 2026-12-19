import { CoreRefused, fromText, getHandFor, LinkError, openAddress, peekLink, UntrustedCore, type OpenedAddress } from "@ahand/sdk";
import { messageIdOf } from "@ahand/sdk/app";
import { useCallback, useEffect, useState } from "react";

import { CLIENTS } from "../../chain";
import { config } from "../../config";
import { isNetworkError } from "../../chain/errors";
import { LINK_OPTIONS } from "../../chain/paths";
import { notShown, SITE_NAME } from "../../not-shown";
import type { OpenedLink } from "../../store/memory";
import { notShownFailure, type Failure } from "../hand/held";
import { otherNetwork } from "../hand/useHeld";

/**
 * The link this tab holds (store/memory.ts), opened as every screen opens one: the SDK's
 * `openAddress` against the Cores this build trusts, failing closed with the sentence of its
 * error. A link pasted without the address before it is read as a bare address of this site.
 */

export { LINK_OPTIONS };

export type Opening =
  | { status: "none" }
  | { status: "opening" }
  | { status: "open"; opened: OpenedAddress }
  | { status: "error"; messageId: string }
  /** A Hand on another network, or one the site does not show (not-shown.ts): refused in the Hand view's words. */
  | { status: "refused"; failure: Failure };

/** Whether an opening failed only because the network did not answer: worth trying again. */
export function isOffline(opening: Opening): boolean {
  return opening.status === "error" && opening.messageId === "common.time.offline";
}

function whole(link: OpenedLink): string {
  return `${link.before || `${config.site}/`}#${link.fragment}`;
}

/** What the link names, from its first bytes alone, with no network; undefined when they can't be read (opening says why). */
function headOf(link: OpenedLink) {
  try {
    return peekLink(fromText(link.fragment), LINK_OPTIONS);
  } catch {
    return undefined;
  }
}

function messageOf(error: unknown): string {
  if (error instanceof LinkError || error instanceof UntrustedCore || error instanceof CoreRefused) return messageIdOf(error);
  if (isNetworkError(error)) return "common.time.offline";
  return "link.malformed";
}

/**
 * Opens the tab's link. When the network did not answer, `retry` opens it again, and so does the
 * browser coming back online: the link stays in this tab meanwhile.
 */
export function useOpening(link: OpenedLink | undefined): Opening & { retry: () => void } {
  const [state, setState] = useState<{ link?: OpenedLink; opening: Opening }>({ opening: { status: "none" } });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    if (!link) return;
    let live = true;
    const head = headOf(link);
    if (head && notShown(head)) {
      setState({ link, opening: { status: "refused", failure: notShownFailure({ chainId: head.chainId, core: head.core, handId: head.handId }, SITE_NAME) } });
      return;
    }
    setState({ link, opening: { status: "opening" } });
    openAddress(whole(link), getHandFor(CLIENTS, config.cores.trusted), LINK_OPTIONS).then(
      (opened) => live && setState({ link, opening: { status: "open", opened } }),
      (error: unknown) => {
        if (!live) return;
        const failure = otherNetwork(error, link);
        setState({ link, opening: failure ? { status: "refused", failure } : { status: "error", messageId: messageOf(error) } });
      },
    );
    return () => {
      live = false;
    };
  }, [link, attempt]);
  const opening: Opening = !link ? { status: "none" } : state.link === link ? state.opening : { status: "opening" };
  const offline = isOffline(opening);
  useEffect(() => {
    if (!offline || typeof window === "undefined") return;
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [offline, retry]);
  return { ...opening, retry };
}
