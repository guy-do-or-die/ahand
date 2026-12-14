import { plugin } from "bun";
import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { BUILD, readDetails, readEvent, SCREENS, detailsText, MAX_PLACES, MAX_WORDS, type CountEvent } from "../../count/src/shape.ts";
import { asksNotToTrack, counter, type CountPorts } from "../src/count.ts";
import { browserOf, classOf, ownWords, placesOf } from "../src/count-crash.ts";
import { bucketOf, shifts } from "../src/count-speed.ts";
import { shortAddress } from "../src/ui/format.ts";

/** The page's side of the counts (src/count.ts): what it sends, when, and when it sends nothing. */

const example = readFileSync(join(import.meta.dir, "../src/config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

const MARK = "0123456789ab";
const ORIGIN = "https://site.example";
const settled = () => new Promise((done) => setTimeout(done, 0));

/** A counter whose idle moments come when the test says so. */
function page(more: Partial<CountPorts> = {}) {
  const sent: CountEvent[] = [];
  const idles: (() => void)[] = [];
  const ports: CountPorts = {
    build: MARK,
    refused: () => false,
    post: async (body) => {
      sent.push(JSON.parse(body) as CountEvent);
      return true;
    },
    idle: (work) => void idles.push(work),
    ...more,
  };
  const idle = async () => {
    idles.shift()?.();
    await settled();
  };
  return { ...counter(ports), sent, idles, idle };
}

describe("the screens' names", () => {
  let names: string[];
  beforeAll(async () => {
    const { ROUTES } = await import("../src/routes.ts");
    names = [...new Set(ROUTES.filter((route) => !route.local).map((route) => route.name)), "not-found"];
  });
  test("the closed list is the route table's, word for word", () => {
    expect([...SCREENS].sort()).toEqual([...names].sort() as typeof SCREENS[number][]);
  });
});

describe("what is sent", () => {
  test("one event in one request, one at a time, each in an idle moment of its own", async () => {
    const one = page();
    one.atScreen("raise");
    one.tally("raise-begun");
    one.tally("not-sent", "rejected");
    expect([one.sent.length, one.idles.length]).toEqual([0, 1]);
    await one.idle();
    expect(one.sent).toEqual([{ name: "seen", screen: "raise", build: MARK }]);
    await one.idle();
    await one.idle();
    expect(one.sent.slice(1)).toEqual([
      { name: "raise-begun", screen: "raise", build: MARK },
      { name: "not-sent", screen: "raise", build: MARK, detail: "rejected" },
    ]);
    expect(one.idles.length).toBe(0);
    for (const event of one.sent) expect(readEvent(event)).toEqual(event);
  });

  test("a screen is counted when it opens, not each time it is drawn, and one of no list is not", async () => {
    const one = page();
    for (const name of ["hand", "hand", "gallery", "raise", "hand"]) one.atScreen(name);
    one.leaving();
    expect(one.sent.map((event) => event.screen)).toEqual(["hand", "raise", "hand"]);
  });

  test("what waits goes at once as the page is put away", () => {
    const one = page();
    one.atScreen("my");
    one.speed("lcp", "good", "landing");
    one.leaving();
    expect(one.sent).toEqual([
      { name: "seen", screen: "my", build: MARK },
      { name: "lcp", screen: "landing", build: MARK, detail: "good" },
    ]);
  });

  test("the same crash on the same screen is counted once, by its class and its first place alone", () => {
    const one = page();
    one.atScreen("thank");
    const error = new TypeError("Cannot read #secret-of-a-link");
    for (let i = 0; i < 3; i++) one.crashed(error, ["assets/a-1.js:1:2", "assets/b-1.js:3:4"]);
    one.crashed(error, []);
    one.leaving();
    expect(one.sent.slice(1)).toEqual([
      { name: "crash", screen: "thank", build: MARK, detail: "TypeError", place: "assets/a-1.js:1:2" },
      { name: "crash", screen: "thank", build: MARK, detail: "TypeError" },
    ]);
    expect(JSON.stringify(one.sent)).not.toContain("secret");
  });
});

describe("when nothing is sent", () => {
  test("a page with no build's mark, and a browser that asks not to be tracked", () => {
    for (const one of [page({ build: undefined }), page({ build: "not a build" }), page({ refused: () => true })]) {
      one.atScreen("landing");
      one.tally("raised");
      one.leaving();
      expect([one.sent.length, one.idles.length]).toEqual([0, 0]);
    }
  });

  test("Global Privacy Control and Do Not Track, as browsers say them", () => {
    expect([{ globalPrivacyControl: true }, { doNotTrack: "1" }, { doNotTrack: "yes" }].map(asksNotToTrack)).toEqual([true, true, true]);
    expect([{}, { globalPrivacyControl: false }, { doNotTrack: null }, { doNotTrack: "0" }, { doNotTrack: "unspecified" }].map(asksNotToTrack)).toEqual([false, false, false, false, false]);
  });

  test("a server that counts nothing is asked once", async () => {
    let asked = 0;
    const one = page({ post: async () => (asked++, false) });
    one.atScreen("landing");
    one.tally("passed");
    await one.idle();
    one.tally("raised");
    one.leaving();
    expect([asked, one.idles.length]).toEqual([1, 0]);
  });

  test("a request with no answer loses its own event, and the next one goes", async () => {
    let asked = 0;
    const one = page({
      post: async () => {
        if (asked++ === 0) throw new TypeError("Failed to fetch");
        return true;
      },
    });
    one.atScreen("landing");
    one.tally("passed");
    await one.idle();
    await one.idle();
    expect(asked).toBe(2);
  });
});

describe("an error", () => {
  const withStack = (stack: string) => Object.assign(new TypeError("at f (https://site.example/assets/forged-1.js:9:9)"), { stack });

  test("its places are this site's scripts alone, from each browser's stack", () => {
    const chromium = `TypeError: at f (https://site.example/assets/no\n    at Na (${ORIGIN}/assets/index-Bw_3.js:12:345)\n    at async ${ORIGIN}/assets/give-1.js:1:2\n    at Object.<anonymous> (chrome-extension://abc/assets/x.js:1:1)\n    at f (https://other.example/assets/x.js:1:1)\n    at g (${ORIGIN}/assets/x.js?d=words:1:1)\n    at <anonymous>`;
    expect(placesOf(withStack(chromium), ORIGIN)).toEqual(["assets/index-Bw_3.js:12:345", "assets/give-1.js:1:2"]);
    const webkit = `Na@${ORIGIN}/assets/index-Bw_3.js:12:345\n@${ORIGIN}/assets/give-1.js:1:2\n[native code]\nf@${ORIGIN}/12?d=words#key:1:2`;
    expect(placesOf(withStack(webkit), ORIGIN)).toEqual(["assets/index-Bw_3.js:12:345", "assets/give-1.js:1:2"]);
    expect(placesOf(withStack(Array.from({ length: 40 }, (_, i) => `f@${ORIGIN}/assets/a.js:1:${i + 1}`).join("\n")), ORIGIN)).toHaveLength(MAX_PLACES);
    for (const nothing of [undefined, null, "text", { stack: webkit }, withStack("")]) expect(placesOf(nothing, ORIGIN)).toEqual([]);
  });

  test("its class is of the list, whatever it calls itself", () => {
    class LinkError extends Error {
      override name = "https://site.example/12#key";
    }
    expect([new RangeError("x"), new DOMException("x", "AbortError"), new LinkError("x"), "text", undefined].map(classOf)).toEqual(["RangeError", "DOMException", "other", "other", "other"]);
  });

  test("a browser is its name and major version", () => {
    const tail = "AppleWebKit/537.36 (KHTML, like Gecko)";
    const said: Record<string, string> = {
      [`Mozilla/5.0 (X11; Linux x86_64) ${tail} Chrome/143.0.0.0 Safari/537.36`]: "Chrome 143",
      [`Mozilla/5.0 (Windows NT 10.0) ${tail} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.1.2`]: "Edge 143",
      [`Mozilla/5.0 (Linux; Android 10; K) ${tail} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`]: "Samsung Internet 28",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1": "Safari 26",
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.1.2 Mobile/15E148 Safari/604.1": "Chrome 143",
      "Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0": "Firefox 145",
      "": "Another browser",
    };
    for (const [userAgent, name] of Object.entries(said)) expect(browserOf(userAgent)).toBe(name);
  });

  test("a person's own words leave with no link, address or unseen character, and the whole text is one the server takes", () => {
    const key = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8";
    const typed = [`I opened https://site.example/12?d=Zm9v#${key} and`, `site.example/12#${key}`, "site.example/12", "/12?d=Zm9v", key, "0x62b211df8cee1b1b30e2bc0e265dd22238c78251", "then it fell\u0007 \u001b[2J"].join("\n");
    const words = ownWords(typed);
    for (const secret of [key, "Zm9v", "62b211", "site.example", "/12", "\u0007", "\u001b"]) expect(words).not.toContain(secret);
    expect(ownWords(`I opened https://site.example/12?d=Zm9v#${key} and it fell`)).toBe("I opened … and it fell");
    expect(words).toStartWith("I opened … and");
    expect(ownWords("write to ann@example.com or @ann, vitalik.eth, a.b.base.eth. d=Zm9v")).toBe("write to … or … …, …. …");
    // A link as a share address carries it, escaped once or twice, with its key or without, and one with a port.
    const link = "https://site.example/12?d=Zm9v";
    const escaped = [link, `${link}#${key}`, "site.example/12"].map(encodeURIComponent);
    for (const typedLink of [...escaped, ...escaped.map(encodeURIComponent), "site.example:443/12", `site.example:443/12#${key}`, "localhost:5173/12"]) {
      expect(ownWords(`I opened ${typedLink} and it fell`)).toBe("I opened … and it fell");
    }
    // An account as this app draws it, cut by hand, in full-width letters, or with a character nobody sees inside.
    const account = "0x62b211df8cee1b1b30e2bc0e265dd22238c78251";
    for (const drawn of [shortAddress(account), "0x62b211...c78251", account.replace("0x", "０ｘ"), ...["\u200b", "\u00ad", "\ufeff"].map((unseen) => `0x62b2${unseen}${account.slice(6)}`)]) {
      expect(ownWords(`my account is ${drawn}, it fell`)).toBe("my account is …, it fell");
    }
    // What is no link and names no account stays as it was typed, with the joiners its letters and signs need.
    for (const plain of ["می\u200cخواهم 👩\u200d💻 ❤\ufe0f…", "0x1 of 2", "I pressed Thank.Then it fell", "упало.Потом ничего", "Node.js on example.com at 12:30", "id=7, a 50% tip", "50%2F50 at 12:30/13:00"]) expect(ownWords(plain)).toBe(plain);
    for (const own of [words, ownWords(" \n "), ownWords("x".repeat(2 * MAX_WORDS)), ownWords("🙌".repeat(2 * MAX_WORDS))]) {
      const text = detailsText({ error: "TypeError", places: ["assets/a-1.js:1:2"], build: MARK, browser: "Chrome 143", words: own });
      expect(readDetails(text)?.words).toBe(own);
    }
  });
});

describe("speed", () => {
  test("three buckets, by web.dev's limits", () => {
    expect([2_500, 2_501, 4_000, 4_001].map((ms) => bucketOf("lcp", ms))).toEqual(["good", "fair", "fair", "poor"]);
    expect([200, 201, 501].map((ms) => bucketOf("inp", ms))).toEqual(["good", "fair", "poor"]);
    expect([0, 0.1, 0.11, 0.26].map((share) => bucketOf("cls", share))).toEqual(["good", "good", "fair", "poor"]);
  });

  test("shifts less than a second apart add up, for five seconds at most, and one a press caused is none", () => {
    const add = shifts();
    const shift = (startTime: number, value: number, hadRecentInput = false) => add({ startTime, value, hadRecentInput });
    expect([shift(0, 1), shift(900, 2), shift(1_000, 8, true), shift(2_500, 1)]).toEqual([1, 3, 0, 1]);
    expect([3_000, 3_900, 4_800, 5_700, 6_600, 7_400, 7_600].map((at) => shift(at, 1))).toEqual([2, 3, 4, 5, 6, 7, 1]);
  });
});

test("a build's mark is twelve characters of its commit", () => expect(BUILD.test(MARK)).toBe(true));
