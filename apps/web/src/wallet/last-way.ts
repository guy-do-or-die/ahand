import { inWebClient } from "../miniapp";
import { markedOut, markOut, privyMarked } from "./privy-mark";

/**
 * Who may be let in when there are two ways at once. In Farcaster's web client a person logs in with
 * the client's own account or, when it gave none, by email (Privy), and either can come by itself:
 * Privy's session as the page opens, the client's account whenever the client has connected the wallet it remembers.
 * The last way the person chose wins:
 *
 *   - logged in by email last: the next visit restores that session, and the client's account waits to be asked;
 *   - the client's account last, or nothing chosen here yet: an account the client gives without asking is taken;
 *   - logged out, or the email's session found gone: nobody comes in until someone logs in;
 *   - within a visit a way pressed later makes the answers still awaited from the other one void.
 *
 * Between visits the choice is the one word in localStorage (privy-mark.ts). A browser that drops a
 * frame's storage once the site's last tab closes (Brave) forgets it there, a log out too, and the next
 * visit is as the first. Everywhere else there is
 * one way that comes by itself, and nothing here holds it back.
 */
export type Way = "client" | "privy";

let last: Way | undefined;
let outs = 0;

/** The person pressed this way in. */
export function chooseWay(way: Way): void {
  last = way;
}

/** The client's account let the person in: from now on it is the way that comes by itself. */
export function enteredByClient(): void {
  if (inWebClient() && last !== "privy") markOut(false);
}

/** The person logged out, or the session they were coming back with is gone. */
export function leaveWays(): void {
  last = undefined;
  outs++;
  if (inWebClient()) markOut(true);
}

/** Asked as a way starts letting someone in; the answer, asked as it is about to: whether it still may. */
export function wayStands(way: Way): () => boolean {
  const at = outs;
  return () => outs === at && (last ?? way) === way;
}

let presses = 0;

/** A way in or out pressed on this page, of any kind (a browser wallet's too): what comes back by itself gives way to it. */
export function pressWay(): void {
  presses++;
}

/** How many ways in or out were pressed on this page: read as a restore starts, and again as it would let someone in. */
export function wayPresses(): number {
  return presses;
}

/** Whether no way in was pressed here: a session coming back by itself gives way to whatever the person presses, another email's code too. */
export function nothingChosen(): boolean {
  return last === undefined;
}

/** Whether an account the client gives by itself, unasked, may come in. */
export function clientMayEnter(): boolean {
  if (last) return last === "client";
  return !inWebClient() || (outs === 0 && !privyMarked() && !markedOut());
}
