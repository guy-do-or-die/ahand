import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import type { RaiseForm } from "./kept";

/**
 * The raise form kept in this tab as it is typed (kept.ts). Run in a happy-dom window, whose
 * session storage stands in for the tab's; what is kept is seen only through kept.ts itself.
 */

let kept: typeof import("./kept");

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1/" });
  kept = await import("./kept");
});
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => kept.dropKeptRaise());

const FORM: RaiseForm = {
  poster: "Who can fix my bike's gears?",
  details: "Shimano, 8 speeds.",
  rewardKey: "custom",
  custom: "12500000",
  days: 14,
  mode: "unlisted",
  minClaimBps: 7000,
  payoutGasK: 250,
};

describe("the raise form kept in this tab", () => {
  test("kept as typed: the last write is the one taken back", () => {
    kept.keepRaise({ ...FORM, poster: "Who can" }, 1_000);
    kept.keepRaise(FORM, 2_000);
    expect(kept.takeKeptRaise(3_000)).toEqual(FORM);
  });

  test("taken once: a second look finds nothing", () => {
    kept.keepRaise(FORM, 1_000);
    expect(kept.takeKeptRaise(1_000)).toEqual(FORM);
    expect(kept.takeKeptRaise(1_000)).toBeUndefined();
  });

  test("dropped as the swipe leaves the form: a raised Hand never comes back", () => {
    kept.keepRaise(FORM, 1_000);
    kept.dropKeptRaise();
    expect(kept.takeKeptRaise(1_000)).toBeUndefined();
  });

  test("dropped when the words are emptied, whatever the other choices hold", () => {
    kept.keepRaise(FORM, 1_000);
    kept.keepRaise({ ...FORM, poster: "  ", details: "\n" }, 2_000);
    expect(kept.takeKeptRaise(2_000)).toBeUndefined();
  });

  test("details alone are kept, and a form with no custom reward comes back without one", () => {
    const { custom: _custom, ...plain } = FORM;
    kept.keepRaise({ ...plain, poster: "", rewardKey: "5" }, 1_000);
    expect(kept.takeKeptRaise(1_000)).toEqual({ ...plain, poster: "", rewardKey: "5" });
  });

  test("older than a day, or written by a clock ahead of this one: removed and not filled in", () => {
    kept.keepRaise(FORM, 1_000);
    expect(kept.takeKeptRaise(1_000 + kept.KEPT_MS - 1)).toEqual(FORM);
    kept.keepRaise(FORM, 1_000);
    expect(kept.takeKeptRaise(1_000 + kept.KEPT_MS)).toBeUndefined();
    expect(kept.takeKeptRaise(1_000)).toBeUndefined();
    kept.keepRaise(FORM, 5_000);
    expect(kept.takeKeptRaise(4_000)).toBeUndefined();
    expect(kept.takeKeptRaise(5_000)).toBeUndefined();
  });

  test("a mode or a reward that is not one of the form's own is not filled in", () => {
    kept.keepRaise({ ...FORM, mode: "open" as RaiseForm["mode"] }, 1_000);
    expect(kept.takeKeptRaise(1_000)).toBeUndefined();
    kept.keepRaise({ ...FORM, custom: "12.5" }, 1_000);
    expect(kept.takeKeptRaise(1_000)).toBeUndefined();
    for (const rewardKey of ["five", "", "1e3", "-5", "1234567"]) {
      kept.keepRaise({ ...FORM, rewardKey }, 1_000);
      expect(kept.takeKeptRaise(1_000)).toBeUndefined();
    }
    kept.keepRaise({ ...FORM, rewardKey: "custom", custom: "5000000" }, 1_000);
    expect(kept.takeKeptRaise(1_000)?.rewardKey).toBe("custom");
  });
});
