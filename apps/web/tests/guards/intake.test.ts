import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";

import { TRAILING as PASTE_TRAILING } from "../../src/screens/landing/paste";

/**
 * Link intake and the router in a happy-dom window: opening `/#<text>` leaves no fragment
 * in the address, memory holds the text, the entry is marked as the Hand view, nothing reaches
 * the console or storage, and the router never routes a fragment.
 */

const SITE = "http://127.0.0.1:18311";
const TEXT = "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA-any_text.with~marks";

let intake: typeof import("../../src/link-intake");
let memory: typeof import("../../src/store/memory");
let router: typeof import("../../src/router");
const logs: unknown[][] = [];

beforeAll(async () => {
  GlobalRegistrator.register({ url: `${SITE}/#${TEXT}` });
  for (const method of ["log", "info", "warn", "error", "debug"] as const) {
    spyOn(console, method).mockImplementation((...args: unknown[]) => void logs.push(args));
  }
  memory = await import("../../src/store/memory");
  router = await import("../../src/router");
  intake = await import("../../src/link-intake");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

describe("link intake", () => {
  test("text after # on the start page: taken as a link pasted alone, and the page moves to /h/", () => {
    expect(window.location.href).toBe(`${SITE}/#${TEXT}`);
    const stop = intake.startIntake();
    expect(window.location.href).toBe(`${SITE}/h/`);
    expect(window.location.hash).toBe("");
    expect(memory.openedLink()).toEqual({ before: "", fragment: TEXT, via: "address" });
    router.refresh();
    stop();
  });

  test("a bare address (/h/#<text>): the address loses its fragment and keeps its path", () => {
    window.history.replaceState(null, "", `/h/#${TEXT}`);
    expect(intake.intake()).toBe(true);
    expect(window.location.href).toBe(`${SITE}/h/`);
    expect(memory.openedLink()).toEqual({ before: `${SITE}/h/`, fragment: TEXT, via: "address" });
    expect(memory.addressOf()).toBe(`${SITE}/h/#${TEXT}`);
  });

  test("a numbered or described address keeps its path and ?d=, loses only the fragment", () => {
    window.history.replaceState(null, "", "/31337/12?d=AAEC#second-link");
    expect(intake.intake()).toBe(true);
    expect(window.location.href).toBe(`${SITE}/31337/12?d=AAEC`);
    expect(memory.openedLink()?.fragment).toBe("second-link");
    expect(memory.openedLink()?.before).toBe(`${SITE}/31337/12?d=AAEC`);
    expect(window.history.state).toBeNull(); // the path itself names the Hand view
  });

  test("an empty fragment is stripped and nothing is remembered in its place", () => {
    memory.forget();
    window.history.replaceState(null, "", "/raise#");
    expect(intake.intake()).toBe(false);
    expect(window.location.href).toBe(`${SITE}/raise`);
    expect(memory.openedLink()).toBeUndefined();
  });

  test("an address with no fragment is left alone", () => {
    window.history.replaceState({ kept: "x" }, "", "/h/");
    expect(intake.intake()).toBe(false);
    expect(window.history.state).toEqual({ kept: "x" });
  });

  test("a mark a sentence put after a link is no part of it, as typed or as the browser escapes it", () => {
    for (const mark of [".", ",", ";", ":", "!", "?", ")", "]", "'", "...", ".)", "%22", "\u00bb", "\u201d.", "\u2019"]) {
      window.history.replaceState(null, "", `/31337/12?d=AAEC#second-link${mark}`);
      expect(intake.intake()).toBe(true);
      expect(memory.openedLink()).toEqual({ before: `${SITE}/31337/12?d=AAEC`, fragment: "second-link", via: "address" });
      // A link with nothing after #: an open short link, a Hand's own address.
      for (const path of ["/AAECAwQFBgcI", "/AAECAwQFBgcICQoL", "/12", "/31337/12", `/0x${"ab".repeat(20)}/12`, "/h"]) {
        window.history.replaceState({ kept: "x" }, "", `${path}${mark === "?" ? "%3F" : mark}`);
        expect(intake.intake()).toBe(false);
        expect(window.location.href).toBe(`${SITE}${path}`);
        expect(router.placeNow()).toEqual({ path, search: "", state: { kept: "x" } });
      }
      // The address bar's copy: the Hand's address with its `d`.
      window.history.replaceState(null, "", `/12?d=AAEC${mark}`);
      expect(intake.intake()).toBe(false);
      expect(window.location.href).toBe(`${SITE}/12?d=AAEC`);
    }
  });

  test("only marks at the end go: a mark inside a link, a dash or a line that ends it, and any other address stay as they came", () => {
    for (const text of ["second.link", "second-link-", "second-link_", "second%2Elink", "second%zz"]) {
      window.history.replaceState(null, "", `/h/#${text}`);
      intake.intake();
      expect(memory.openedLink()?.fragment).toBe(text);
    }
    for (const path of ["/raise.", "/AAECAwQFBgc.", "/12.5", "/12/proof.", "/AAECAwQFBgcI.js", "/12?d=AA.EC"]) {
      window.history.replaceState(null, "", path);
      expect(intake.intake()).toBe(false);
      expect(window.location.pathname + window.location.search).toBe(path);
    }
  });

  test("the marks are the ones a pasted message is read without", () => {
    expect(intake.TRAILING.source).toBe(PASTE_TRAILING.source);
    expect(intake.TRAILING.flags).toBe(PASTE_TRAILING.flags);
  });

  test("nothing of the link reached the console or storage", () => {
    const everything = JSON.stringify(logs) + JSON.stringify({ ...window.localStorage }) + JSON.stringify({ ...window.sessionStorage }) + document.cookie;
    expect(everything.includes(TEXT)).toBe(false);
    expect(everything.includes("second-link")).toBe(false);
    expect(logs).toEqual([]);
  });

  test("a pasted address is split at its first #; a bare link is kept whole", () => {
    memory.rememberText("  https://ahand.example/1/2#abc#def  ");
    expect(memory.openedLink()).toEqual({ before: "https://ahand.example/1/2", fragment: "abc#def", via: "paste" });
    memory.rememberText("123456789", "handover");
    expect(memory.openedLink()).toEqual({ before: "", fragment: "123456789", via: "handover" });
    expect(memory.addressOf()).toBe("123456789");
    memory.forget();
    expect(memory.addressOf()).toBeUndefined();
  });
});

describe("router", () => {
  test("navigate pushes a path, resets the scroll and refuses a fragment", () => {
    window.scrollTo(0, 500);
    router.navigate("/raise");
    expect(window.location.pathname).toBe("/raise");
    expect(window.scrollY).toBe(0);
    expect(() => router.navigate("/#secret")).toThrow(/fragment/);
    expect(() => router.navigate("https://elsewhere.example/")).toThrow();
    expect(window.location.href).toBe(`${SITE}/raise`);
  });

  test("matchPath takes params by their rules", () => {
    const rules = { chain: /^[0-9]+$/, hand: /^[0-9]+$/ };
    expect(router.matchPath("/:chain/:hand", "/31337/12", rules)).toEqual({ chain: "31337", hand: "12" });
    expect(router.matchPath("/:chain/:hand", "/31337/12/", rules)).toEqual({ chain: "31337", hand: "12" });
    expect(router.matchPath("/:chain/:hand", "/my/12", rules)).toBeUndefined();
    expect(router.matchPath("/:chain/:hand/proof", "/1/2/proof", rules)).toEqual({ chain: "1", hand: "2" });
    expect(router.matchPath("/shake", "/shake")).toEqual({});
    expect(router.matchPath("/shake", "/passes")).toBeUndefined();
    expect(router.matchPath("/", "/")).toEqual({});
    expect(router.matchPath("/:x", "/%E0%A4%A")).toBeUndefined();
  });

  test("a click on a same-site link moves without a page load; a link with # is left to the browser", () => {
    const root = document.createElement("div");
    root.innerHTML = '<a id="a" href="/core">x</a><a id="b" href="/#abc">y</a>';
    document.body.append(root);
    const stop = router.interceptLinks(root);
    // Runs after the router's listener: records whether it took the click, then keeps happy-dom from following it.
    const taken: boolean[] = [];
    const after = (event: Event) => {
      taken.push(event.defaultPrevented);
      event.preventDefault();
    };
    document.addEventListener("click", after);
    root.querySelector("#a")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    expect(window.location.pathname).toBe("/core");
    root.querySelector("#b")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    expect(taken).toEqual([true, false]);
    expect(window.location.pathname).toBe("/core");
    document.removeEventListener("click", after);
    stop();
  });
});
