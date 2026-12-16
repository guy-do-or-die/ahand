import { nostrTransport, type GiveTransport } from "@ahand/deliver";

import { config } from "./config";
import { readBook, type ReadBook } from "./screens/my/reads";
import { onWake } from "./shell/wake";

/**
 * The one transport this tab listens through: every Hand's inbox (screens/my/inbox.ts) and every
 * Give's chat key (screens/give/deliver.ts) read each relay over one shared connection
 * (docs/delivery.md). Two transports would open two. Publishing goes through its own.
 *
 * Its sockets are watched by a book of reads (screens/my/reads.ts), so the screen can say when a
 * relay has answered a read of an inbox in full.
 */

let transport: GiveTransport | undefined;
let reads: ReadBook | undefined;
const changes = new Set<() => void>();

function book(): ReadBook {
  reads ??= readBook(globalThis.WebSocket, () => {
    for (const change of changes) change();
  });
  return reads;
}

/** The transport every listener of this tab shares, made on first use. */
export function listeningWire(): GiveTransport {
  if (!transport) {
    const made = nostrTransport(config.relays, { WebSocket: book().Socket });
    transport = made;
    // The network may have changed under the page: ask each connection for a sign of life.
    onWake(() => made.check());
  }
  return transport;
}

/** How each relay's read of each expected inbox stands. */
export function readMarks(): ReadBook {
  return book();
}

/** Calls `change` whenever a relay's read of an expected inbox changes. */
export function onReadChange(change: () => void): void {
  changes.add(change);
}

/**
 * Forgets the transport and its book of reads, so the next listener makes new ones over the
 * configuration's relays as they are then. For tests, which play several tabs in one process;
 * what listened before goes on listening, as another tab's page would.
 */
export function startOver(): void {
  transport = undefined;
  reads = undefined;
}
