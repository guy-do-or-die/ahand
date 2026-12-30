import { addressOf, hrefFor, refresh } from "./router";
import { remember } from "./store/memory";

/**
 * Link intake. On load, and whenever the fragment changes in this tab, the
 * text after `#` is read once into memory (store/memory.ts) together with the address before it,
 * and the address bar is rewritten without it by history.replaceState. A link's address stands
 * on its own path ("/h/" for a bare one, the Hand's for one that names it). A fragment that arrives
 * on the start page ("/", a kept copy's way in) is taken as a link pasted alone: nothing stood
 * before it, and the page moves to "/h/", the Hand view of a bare link. This is the only module that reads
 * `location.hash` or `location.href`; the secrets guard checks that.
 *
 * A mark a sentence puts right after a link (a full stop, a comma, a bracket, a quote) is often taken
 * for its last character by the app that made the link pressable. None of them can end a link or a
 * Hand's address, so it is dropped here, before anything reads the link; a link that is broken in
 * any other way is judged as it came.
 *
 * Not promised: that every browser also drops the original address from its history list.
 */

/** Punctuation a sentence puts right after an address: the same as a pasted message is read without (screens/landing/paste.ts; a test holds the two together). */
export const TRAILING = /[.,;:!?)\]»"'”’]+$/u;
/** A path that opens a Hand (routes.ts): a bare link's, a Hand's own, an open or a card short link's. */
const HAND_ADDRESS = /^\/(?:h\/?|(?:[0-9]+\/)?(?:0x[0-9a-fA-F]{40}\/)?[0-9]+|[A-Za-z0-9_-]{12}|[A-Za-z0-9_-]{16})$/;

/** `text` without the marks at its end, whether the browser kept them or escaped them; as it came when there are none. */
function unmarked(text: string): string {
  const tail = /(?:[.,;:!?)\]»"'”’]|%[0-9A-Fa-f]{2})+$/u.exec(text)?.[0];
  if (!tail) return text;
  try {
    return decodeURIComponent(tail).replace(TRAILING, "") === "" ? text.slice(0, -tail.length) : text;
  } catch {
    return text;
  }
}

interface Where {
  location: Pick<Location, "href" | "hash" | "pathname" | "search">;
  history: Pick<History, "replaceState" | "state">;
}

/** Reads the fragment, if any, into memory and removes it from the address. Returns whether a link arrived. The `where` of a test must be the window the router reads. */
export function intake(where: Where = window): boolean {
  const href = where.location.href;
  const mark = href.indexOf("#");
  if (mark < 0) {
    // Nothing after `#`: an open short link or a Hand's own address, which may have a mark at its end too.
    const { pathname, search } = where.location;
    const path = unmarked(pathname);
    const query = unmarked(search);
    if ((path !== pathname || query !== search) && HAND_ADDRESS.test(path)) {
      where.history.replaceState(where.history.state, "", path + query);
      refresh();
    }
    return false;
  }
  const fragment = unmarked(href.slice(mark + 1));
  const before = href.slice(0, mark);
  const path = where.location.pathname + where.location.search;
  // In a copy the page's path is the file's: the app's own address says whether this is its start.
  const onRoot = addressOf(where.location).path === "/";
  if (onRoot && fragment) {
    where.history.replaceState(null, "", hrefFor("/h/", where.location));
    remember({ before: "", fragment, via: "address" });
  } else {
    where.history.replaceState(where.history.state, "", path);
    if (fragment) remember({ before, fragment, via: "address" });
  }
  refresh(); // the router read the address when it loaded; it now reads the one without the fragment
  return fragment !== "";
}

let arrived = false;

/**
 * A link this page was opened for but did not carry: a Farcaster client opens a cast's card at the
 * link's address without the part after `#` (src/miniapp.ts `launchedLink`). Taken in as if it had
 * come in the address bar, only when no link arrived in it, and only when it names this very page:
 * this site, this path and query. Returns whether a link arrived.
 */
export function intakeLink(link: string, where: Where = window): boolean {
  if (arrived) return false;
  const mark = link.indexOf("#");
  if (mark < 0 || mark === link.length - 1) return false;
  let url: URL;
  try {
    url = new URL(link.slice(0, mark));
  } catch {
    return false;
  }
  const here = new URL(where.location.href);
  if (url.origin !== here.origin || url.pathname + url.search !== where.location.pathname + where.location.search) return false;
  where.history.replaceState(where.history.state, "", `${url.pathname}${url.search}${link.slice(mark)}`);
  arrived = intake(where);
  return arrived;
}

/** Runs intake now and again on every `hashchange` (a link pasted into this tab's address bar). */
export function startIntake(): () => void {
  arrived = intake();
  const again = () => void intake();
  window.addEventListener("hashchange", again);
  return () => window.removeEventListener("hashchange", again);
}
