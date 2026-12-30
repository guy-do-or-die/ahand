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
    const id = tabKept.keepOn("/give", "sent", "/my/given/x");
    const here = router.placeNow();
    expect(id).toBe(here.state!.kept!);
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
    expect(tabKept.keepOn("/give", "late", "/my/given/y")).toBeUndefined();
    const after = router.placeNow();
    expect(after.path).toBe("/waiting");
    expect(after.state?.kept).toBe(before.state?.kept);
    expect(window.history.length).toBe(length);
  });

  test("what comes later of a result stands under it, and takes no other entry of the same screen", () => {
    router.navigate("/h/");
    router.navigate("/give");
    const id = tabKept.keepOn("/give", "first")!;
    expect(tabKept.keepOn("/give", "second", "/my/given/z", id)).toBe(id);
    expect(tabKept.keptInTab<string>(router.placeNow().state?.kept)).toBe("second");
    expect(router.placeNow().state?.to).toBe("/my/given/z");

    router.navigate("/h/");
    router.navigate("/give");
    expect(tabKept.keepOn("/give", "third", "/my/given/z", id)).toBe(id);
    expect(router.placeNow().state).toBeNull();
    expect(tabKept.keptInTab<string>(id)).toBe("third");
  });
});
