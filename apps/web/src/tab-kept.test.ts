import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

/**
 * A result a screen keeps on its history entry (tab-kept.ts) stands on its own screen's entry
 * only: a result that comes in after the person went elsewhere (/give's answer, whose first relay
 * try settles seconds after the Done screen) neither takes the entry they are on nor brings them back.
 */

let router: typeof import("./router");
let tabKept: typeof import("./tab-kept");

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1/" });
  router = await import("./router");
  tabKept = await import("./tab-kept");
});
afterAll(() => GlobalRegistrator.unregister());

describe("keepOn", () => {
  test("on its own address it puts the result on the entry the tab is on", () => {
    router.navigate("/give");
    expect(tabKept.keepOn("/give", "sent", "/my/given/x")).toBe(true);
    const here = router.placeNow();
    expect(here.path).toBe("/give");
    expect(tabKept.keptInTab<string>(here.state?.kept)).toBe("sent");
    expect(here.state?.to).toBe("/my/given/x");
  });

  test("after the person went elsewhere it does nothing: no entry taken, nobody brought back", () => {
    router.navigate("/give");
    tabKept.keepOn("/give", "first");
    router.navigate("/waiting");
    const before = router.placeNow();
    const length = window.history.length;
    expect(tabKept.keepOn("/give", "late", "/my/given/y")).toBe(false);
    const after = router.placeNow();
    expect(after.path).toBe("/waiting");
    expect(after.state?.kept).toBe(before.state?.kept);
    expect(window.history.length).toBe(length);
  });
});
