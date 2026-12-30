/**
 * A word between this site's tabs on one device. The device's store is one for all of them, and
 * a tab is not told when another tab writes into it: without this, a message written in one tab
 * is missing from the same conversation open in another until that one is reloaded. Only the name
 * of what changed travels (an outbox entry's key, a conversation's id), never its content: each
 * tab reads the store itself. An account that logs out is named the same way: what the other tabs
 * hold of it is in their own memory, and nothing else would tell them (wallet/state.ts).
 */

export interface TabWord {
  /** The key of an outbox entry that was written or changed. */
  outbox?: string;
  /** The conversation (`HeardRecord.thread`) that gained a message. */
  heard?: string;
  /** The id of a helper's held record (screens/give/signed-reply.ts) that was written. */
  held?: string;
  /** The account that logged out, in lower case. */
  out?: string;
}

const CHANNEL = "ahand.store/1";
const listeners = new Set<(word: TabWord) => void>();
let channel: BroadcastChannel | undefined | null;

function open(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  if (typeof BroadcastChannel !== "function") return (channel = null); // older browsers: each tab learns on its next load
  channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent) => {
    const word = event.data as TabWord | null;
    if (!word || typeof word !== "object") return;
    for (const listener of [...listeners]) listener(word);
  };
  // Outside a browser (tests) an open channel must not keep the process alive.
  (channel as unknown as { unref?: () => void }).unref?.();
  return channel;
}

/** Tells the other tabs what was written. This tab's own listeners are not called. */
export function tellTabs(word: TabWord): void {
  try {
    open()?.postMessage(word);
  } catch {
    // a closed channel: the other tabs learn on their next load
  }
}

/** Calls `listener` with what another tab says it wrote. */
export function onTabs(listener: (word: TabWord) => void): void {
  listeners.add(listener);
  open();
}
