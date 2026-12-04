import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

/**
 * The copy people keep is one file whose page address cannot name a screen: its path is the
 * file's, wherever it lies. Its router carries the app's own address in one parameter of the
 * page's query, `at`, and nothing else: no fragment ever, and the path stays the file's.
 */

const PAGE = "http://files.example/some/folder/ahand.html";

let router: typeof import("../../src/router");
let intake: typeof import("../../src/link-intake");
let memory: typeof import("../../src/store/memory");

beforeAll(async () => {
  GlobalRegistrator.register({ url: `${PAGE}?at=${encodeURIComponent("/waiting?for=0xabc")}` });
  document.head.innerHTML = '<meta name="ahand-copy" content="1" />';
  memory = await import("../../src/store/memory");
  router = await import("../../src/router");
  intake = await import("../../src/link-intake");
  router.refresh();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

describe("a copy's address, read", () => {
  test("the app's path and query come out of `at`", () => {
    expect(router.copyAddress("?at=%2Fthank")).toEqual({ path: "/thank", search: "" });
    expect(router.copyAddress(`?x=1&at=${encodeURIComponent("/31337/2?d=AgFP&e=1")}`)).toEqual({ path: "/31337/2", search: "?d=AgFP&e=1" });
    expect(router.copyAddress("")).toEqual({ path: "/", search: "" });
    expect(router.copyAddress("?other=1")).toEqual({ path: "/", search: "" });
  });

  test("anything that is not a path on this site is the start", () => {
    for (const bad of ["thank", "//other.example/thank", "https://other.example/", "/thank#text", "/a\\b", "%E0%A4%A"]) {
      expect(router.copyAddress(`?at=${bad.includes("%") ? bad : encodeURIComponent(bad)}`)).toEqual({ path: "/", search: "" });
    }
  });

  test("on the site the page's own path and query are the app's, and `at` means nothing", () => {
    expect(router.addressOf({ pathname: "/thank", search: "?at=%2Fcore" }, false)).toEqual({ path: "/thank", search: "?at=%2Fcore" });
    expect(router.hrefFor("/waiting?for=0xabc", { pathname: "/thank" }, false)).toBe("/waiting?for=0xabc");
  });

  test("in a copy the page keeps its own path and carries the app's address whole in `at`", () => {
    expect(router.hrefFor("/waiting?for=0xabc", { pathname: "/some/folder/ahand.html" }, true)).toBe("/some/folder/ahand.html?at=%2Fwaiting%3Ffor%3D0xabc");
    expect(router.addressOf({ pathname: "/some/folder/ahand.html", search: "?at=%2Fwaiting%3Ffor%3D0xabc" }, true)).toEqual({ path: "/waiting", search: "?for=0xabc" });
  });
});

describe("a copy's router in a window", () => {
  test("the page opened on a deep address is there", () => {
    expect(router.placeNow().path).toBe("/waiting");
    expect(router.placeNow().search).toBe("?for=0xabc");
  });

  test("moving changes the query alone: the file's path stays", () => {
    router.navigate("/thank");
    expect(window.location.href).toBe(`${PAGE}?at=%2Fthank`);
    expect(router.placeNow().path).toBe("/thank");
    router.navigate("/31337/2?d=AgFP");
    expect(window.location.pathname).toBe("/some/folder/ahand.html");
    expect(router.placeNow()).toEqual({ path: "/31337/2", search: "?d=AgFP", state: null });
    expect(() => router.navigate("/thank#text")).toThrow("fragment");
  });

  test("a click on a link of the app moves the same way", () => {
    document.body.innerHTML = '<a id="core" href="/core">Core</a>';
    const stop = router.interceptLinks(document.body);
    document.getElementById("core")!.click();
    expect(window.location.href).toBe(`${PAGE}?at=%2Fcore`);
    expect(router.placeNow().path).toBe("/core");
    stop();
  });

  test("a link's text after # on the copy's start is taken out and the copy moves to the Hand view of a bare link, and the query stays", () => {
    window.history.replaceState(null, "", `${PAGE}#some-link-text`);
    expect(intake.intake()).toBe(true);
    expect(window.location.href).toBe(`${PAGE}?at=%2Fh%2F`);
    expect(router.placeNow().path).toBe("/h/");
    expect(memory.openedLink()?.fragment).toBe("some-link-text");
    window.history.replaceState(null, "", `${PAGE}?at=%2Fraise#other-text`);
    expect(intake.intake()).toBe(true);
    expect(window.location.href).toBe(`${PAGE}?at=%2Fraise`);
    expect(window.history.state).toBeNull();
    memory.forget();
  });
});
