import { describe, expect, test } from "bun:test";

import { code, filesUnder, hits } from "./files";

/**
 * The hash and seed guard, static half. A link's text, its seed,
 * the fragment and the twelve words must never reach the console, storage in the clear, a query
 * string or a request. Data flow cannot be traced by grep, so the guard closes the sinks
 * themselves across apps/web/src:
 *
 * - `location.hash`, `location.href` and `document.URL` are read only by link-intake.ts;
 * - no `console` at all;
 * - no `document.cookie`, no `indexedDB` outside store/db.ts, and `localStorage` only for the
 *   theme override (the literal key "ahand-theme"), the mark that a Privy session may be here
 *   (the literal key "ahand-privy", wallet/privy-mark.ts), the name of the browser wallet that
 *   let the person in last (the literal key "ahand-wallet", wallet/wallet-mark.ts: no account, no
 *   address) and the network address typed into a
 *   kept copy (the literal key "ahand-rpc", config/own-rpc.ts) and a person's no to this browser
 *   keeping the site (the literal key "ahand-keep", keep.ts) and where Handy's figure stands and
 *   whether it is hidden (the literal key "ahand-handy", shell/Handy.tsx), none of them a secret;
 * - `sessionStorage` in link-carry.ts, under the literal keys "ahand-link-carry" and
 *   "ahand-give-draft": the one exception, since 2026-11-21, to a reload forgetting an opened link, and widened to
 *   the answer typed on /give on 2026-11-22, the opened link and that
 *   draft carried across a social login's reload in this tab and erased on the next load; in
 *   store/key-carry.ts under "ahand-key-carry"; and in screens/raise/kept.ts under
 *   "ahand-raise-draft", the raise form as it is typed, with no link in it; and in store/by-list.ts
 *   under "ahand-by-list", of which Hands every link of the tab came from an open list, with no link in it;
 * - no request but RPC and relays (made by viem and packages/deliver, not here): `fetch` only of a
 *   same-site path written as a literal, and no XMLHttpRequest, sendBeacon, WebSocket or
 *   EventSource in the app's own code;
 * - no query string written: no `searchParams.set/append` and no `new URLSearchParams` built from
 *   anything but `location.search` (the SDK's toAddress writes `?d=`, the public part, and
 *   nothing else). One exception, in router.ts alone: the copy people keep is one file whose
 *   path cannot name a screen, so its router writes the app's own address (a path and its public
 *   query, after `navigate` refused any fragment) into one parameter, `at`;
 * - /api/count is asked by count.ts alone, and what it posts is an event the closed lists passed
 *   (apps/count/src/shape.ts `readEvent`) or the text a person read before they sent it. The three modules
 *   of the counts read no address but the site's origin, no store, no link and no error's message;
 * - in store/, the word "seed" appears only in db.ts, the one module that writes the locked copy;
 *   escrow.test.ts proves at run time that what it writes is ciphertext only.
 *
 * gallery/ (the kit's own page, gallery.html, local builds only) keeps its view switches (language,
 * theme, lens) in its query string and history; it never holds a link, so the query and history
 * rules skip it. Every other rule covers it.
 *
 * The runtime half (an end-to-end run searching every request, console line and storage entry for
 * a seed) belongs to tests/e2e/guards.
 */

const APP = filesUnder("", /\.(ts|tsx)$/);

function scan(pattern: RegExp, allowed: (file: string) => boolean = () => false): string[] {
  return APP.filter((file) => !allowed(file)).flatMap((file) => hits(file, code(file), pattern));
}

describe("secrets: the fragment and the link's text have nowhere to go", () => {
  test("the app's sources are found", () => {
    expect(APP).toContain("link-intake.ts");
    expect(APP).toContain("store/db.ts");
  });

  test("only link-intake.ts reads the address with its fragment", () => {
    expect(scan(/location\.hash|location\.href|document\.URL|document\.documentURI/, (f) => f === "link-intake.ts")).toEqual([]);
  });

  test("nothing writes to the console", () => {
    expect(scan(/\bconsole\s*[.[]/)).toEqual([]);
  });

  test("no cookies", () => {
    expect(scan(/document\s*\.\s*cookie|\bcookieStore\b/)).toEqual([]);
  });

  test("session storage only in link-carry.ts, under its two keys, in store/key-carry.ts, screens/raise/kept.ts and store/by-list.ts, under one each", () => {
    // Their unit tests (tests/guards/carry.test.ts, key-carry.test.ts) run in happy-dom's window, outside src;
    // kept.test.ts runs in one too and sees the storage only through kept.ts.
    const uses = scan(/\bsessionStorage\b/);
    const allowed: Record<string, RegExp> = {
      "link-carry.ts": /sessionStorage\.(setItem|getItem|removeItem)\(\s*"ahand-(link-carry|give-draft)"/,
      // One share of an account's store key, from a page leaving to its next load: never the key (key-carry.test.ts).
      "store/key-carry.ts": /sessionStorage\.(setItem|getItem|removeItem)\(\s*"ahand-key-carry"/,
      // The raise form as it is typed, in this tab only (kept.test.ts): the raiser's own words, no link.
      "screens/raise/kept.ts": /sessionStorage\.(setItem|getItem|removeItem)\(\s*"ahand-raise-draft"/,
      // The names of Hands, each with "list" or "sent": nothing of a link (carry.test.ts).
      "store/by-list.ts": /sessionStorage\.(setItem|getItem|removeItem)\(\s*"ahand-by-list"/,
    };
    const other = uses.filter((line) => {
      const [file] = line.split(":");
      return !allowed[file!]?.test(line.split(": ").slice(1).join(": "));
    });
    expect(other).toEqual([]);
    expect(uses.length).toBeGreaterThan(0);
    // Each key is named in code in its own file and nowhere else.
    for (const [key, file] of [["ahand-link-carry", "link-carry.ts"], ["ahand-give-draft", "link-carry.ts"], ["ahand-key-carry", "store/key-carry.ts"], ["ahand-raise-draft", "screens/raise/kept.ts"], ["ahand-by-list", "store/by-list.ts"]] as const) {
      expect(scan(new RegExp(`"${key}"`), (f) => f === file)).toEqual([]);
      expect(code(file)).toContain(`"${key}"`);
    }
  });

  test("window.name only in store/key-carry.ts", () => {
    // The other share of a carried store key: it lives with the tab and is erased on every load.
    expect(scan(/\bwindow\s*\.\s*name\b/, (f) => f === "store/key-carry.ts")).toEqual([]);
    expect(code("store/key-carry.ts")).toMatch(/window\.name/);
  });

  test("localStorage holds only the theme override, the Privy session mark, the browser wallet's name, a passkey-on-this-device mark, a kept copy's network address, a no to keeping the site, where Handy stands and how often a phone app loaded the page for its Back", () => {
    // The one unit test that stands a Map in for localStorage (the mark's own tests) writes nothing anywhere.
    const uses = scan(/\blocalStorage\b/, (f) => f === "wallet/privy.test.ts");
    const other = uses.filter((line) => !/localStorage\.(setItem|getItem|removeItem)\(\s*(THEME_KEY|"ahand-theme"|"ahand-privy"|"ahand-wallet"|"ahand-passkey"|"ahand-rpc"|"ahand-keep"|"ahand-handy"|"ahand-client-back")/.test(line.split(": ").slice(1).join(": ")));
    // A line that only names localStorage in a type or a guard is still a use: list them all.
    expect(other).toEqual([]);
  });

  test("only store/db.ts opens IndexedDB", () => {
    expect(scan(/\bindexedDB\b|\bIDBFactory\b\s*\(/, (f) => f === "store/db.ts")).toEqual([]);
  });

  test("no request but a same-site file: fetch takes a literal path starting with /", () => {
    // A method named fetch (a test server's `async fetch(request) {` handler) defines, not requests.
    const fetches = scan(/\bfetch\s*\(/).filter((line) => !/(?:^|[\s,{])(?:async\s+)?fetch\s*\([\w\s,:<>]*\)\s*(?::[^{]+)?\{/.test(line.split(": ").slice(1).join(": ")));
    const offSite = fetches.filter((line) => !/\bfetch\s*\(\s*(["'`])\/(?!\/)[^"'`$]*\1/.test(line));
    expect(offSite).toEqual([]);
  });

  test("no XMLHttpRequest, beacon, WebSocket or EventSource in the app's own code", () => {
    expect(scan(/\bXMLHttpRequest\b|\bsendBeacon\b|new\s+WebSocket\b|new\s+EventSource\b/)).toEqual([]);
  });

  const gallery = (file: string) => file.startsWith("gallery/");

  test("no query string is written", () => {
    expect(scan(/searchParams\s*\.\s*(set|append)\s*\(/, gallery)).toEqual([]);
    expect(scan(/new\s+URLSearchParams\s*\(\s*(?!\)|(window\.)?location\.search\s*\))/, gallery)).toEqual([]);
  });

  test("the one parameter a copy's router writes, `at`, is written in router.ts alone, from an address it has already refused a fragment in", () => {
    expect(scan(/[?&]at=|\$\{AT\}=/, (f) => f === "router.ts")).toEqual([]);
    const router = code("router.ts");
    // The only way into `at` is the target of `navigate`, encoded whole.
    expect(router.match(/\$\{AT\}=\$\{[^}]*\}/g)).toEqual(["${AT}=${encodeURIComponent(to)}"]);
    expect(router.indexOf('includes("#")) throw')).toBeLessThan(router.indexOf("hrefFor(to, window.location)"));
  });

  test("no navigation carries a fragment the app wrote", () => {
    // pushState/replaceState belong to router.ts and link-intake.ts; window.open and assigning
    // location could carry a link elsewhere.
    expect(scan(/\b(pushState|replaceState)\s*\(/, (f) => f === "router.ts" || f === "link-intake.ts" || gallery(f))).toEqual([]);
    // One exception: a link to a Hand the other site reads goes on there by a press, in
    // shell/OpenThere.tsx, which holds the address to the one site the configuration names.
    expect(scan(/window\.open\s*\(|location\s*\.\s*assign\s*\(|location\s*=(?!=)/, (f) => f === "shell/OpenThere.tsx")).toEqual([]);
    const there = code("shell/OpenThere.tsx");
    expect(there.match(/location/g)).toHaveLength(1);
    expect(there).toMatch(/if \(!address \|\| new URL\(address\)\.origin !== config\.elsewhere\?\.site\) return null;/);
  });

  test("only count.ts speaks to the count server, and it can say nothing but a checked event or a text shown first", () => {
    const asks = scan(/\/api\/count\b/);
    expect(asks.map((line) => line.split(":")[0])).toEqual(["count.ts", "count.ts"]);
    const count = code("count.ts");
    // An event's body is made in one place, from what `readEvent` gave back.
    expect(count.match(/JSON\.stringify\([^)]*\)/g)).toEqual(["JSON.stringify(event)"]);
    expect(count.match(/waiting\.push\([^)]*\)/g)).toEqual(["waiting.push(event)"]);
    expect(count).toMatch(/const event = readEvent\(/);
    for (const file of ["count.ts", "count-crash.ts", "count-speed.ts"]) {
      expect(hits(file, code(file), /\.message\b|\.pathname\b|\.search\b|\bhistory\b|\bstore\/|\blink-|\brouter\b|\bwallet\b|crypto|Math\.random|Date\b/)).toEqual([]);
      expect(hits(file, code(file), /\blocation\b(?!\.origin)/)).toEqual([]);
    }
    // Only the crash screen sends a text, and only from its second press.
    expect(scan(/\bsendDetails\s*\(/, (f) => f === "count.ts").map((line) => line.split(":")[0])).toEqual(["shell/CrashDetails.tsx"]);
  });

  // A Hand's copy carries its seed when its keys are of the account's earlier ones (copies.ts seals it, clean.ts reads it back).
  test("in the store, only db.ts and the account's sealed copies handle a seed", () => {
    const store = filesUnder("store", /\.(ts|tsx)$/).filter((f) => !["store/db.ts", "store/copies.ts", "store/clean.ts"].includes(f));
    expect(store.flatMap((file) => hits(file, code(file), /seed/i))).toEqual([]);
  });

  test("the router refuses a fragment and link intake strips it", () => {
    const router = code("router.ts");
    expect(router).toMatch(/includes\("#"\)\) throw/);
    const intake = code("link-intake.ts");
    expect(intake).toMatch(/replaceState\(/);
  });
});
