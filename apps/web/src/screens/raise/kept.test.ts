import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import type { RaiseForm } from "./kept";

/**
 * The raise form kept in this tab as it is typed (kept.ts). Run in a happy-dom window, whose
 * session storage stands in for the tab's; what is kept is seen only through kept.ts itself.
 */

let kept: typeof import("./kept");
let who: typeof import("../../wallet/who");
let mark: typeof import("../../wallet/privy-mark");

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1/" });
  kept = await import("./kept");
  who = await import("../../wallet/who");
  mark = await import("../../wallet/privy-mark");
});
afterAll(() => GlobalRegistrator.unregister());
beforeEach(() => {
  mark.markPrivy(false);
  who.setWho(undefined);
  who.loggedOut(undefined);
});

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

const RAISER = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const OTHER = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";
/** What the tab still holds of the raiser's form, as the raiser would find it. */
const found = () => (who.setWho(RAISER), kept.takeKeptRaise());

describe("the words go with the account whose they are", () => {
  /** What the screen is told from here on. */
  function told(): string[] {
    const said: string[] = [];
    const stop = kept.onKeptRaise((what) => said.push(what));
    who.onLogOut(() => stop());
    return said;
  }

  test("a log out takes them, whoever is in next, and tells the screen; so does another account in, with or without a gap", () => {
    for (const leave of [() => (who.loggedOut(RAISER), who.setWho(undefined)), () => who.setWho(OTHER), () => (who.setWho(undefined), who.setWho(OTHER))]) {
      who.setWho(RAISER);
      const said = told();
      kept.keepRaise(FORM);
      leave();
      expect(said).toEqual(["gone"]);
      expect(kept.takeKeptRaise()).toBeUndefined();
      expect(found()).toBeUndefined();
      who.loggedOut(undefined);
    }
  });

  test("typed before anyone was in, they are those of whoever logs in, and go when that one leaves", () => {
    kept.keepRaise(FORM);
    const said = told();
    who.setWho(RAISER);
    expect(said).toEqual([]);
    expect(kept.takeKeptRaise()).toEqual(FORM);
    kept.keepRaise(FORM);
    who.setWho(undefined);
    who.setWho(OTHER);
    expect(said).toEqual(["gone"]);
    expect(found()).toBeUndefined();
  });

  test("an account that only falls away takes nothing: the words stand, and are there when it is back", () => {
    who.setWho(RAISER);
    const said = told();
    kept.keepRaise(FORM);
    who.setWho(undefined);
    kept.keepRaise({ ...FORM, details: "Changed meanwhile." });
    who.setWho(RAISER);
    expect(said).toEqual([]);
    expect(kept.takeKeptRaise()).toEqual({ ...FORM, details: "Changed meanwhile." });
  });

  test("opened again with nobody in: given at once while their account may be on its way back, else kept unshown until it is in", () => {
    who.setWho(RAISER);
    kept.keepRaise(FORM);
    who.setWho(undefined);
    mark.markPrivy(true);
    expect(kept.takeKeptRaise()).toEqual(FORM);

    // Logged out in another tab while a phone had dropped this one: nothing says that anyone is coming back.
    who.setWho(RAISER);
    kept.keepRaise(FORM);
    who.setWho(undefined);
    mark.markPrivy(false);
    const said = told();
    expect(kept.takeKeptRaise()).toBeUndefined();
    // The empty form the screen then shows leaves them be.
    kept.keepRaise({ ...FORM, poster: "", details: "" });
    who.setWho(RAISER);
    expect(said).toEqual(["back"]);
    expect(kept.takeKeptRaise()).toEqual(FORM);

    kept.keepRaise(FORM);
    who.setWho(undefined);
    expect(kept.takeKeptRaise()).toBeUndefined();
    who.setWho(OTHER);
    expect(kept.takeKeptRaise()).toBeUndefined();
    expect(found()).toBeUndefined();
  });

  test("a log out in another tab takes that account's words and those nobody's name is on, not another account's", () => {
    who.setWho(RAISER);
    kept.keepRaise(FORM);
    who.loggedOut(OTHER);
    expect(found()).toEqual(FORM);
    kept.keepRaise(FORM);
    who.loggedOut(RAISER.toLowerCase() as `0x${string}`);
    expect(found()).toBeUndefined();
    who.setWho(undefined);
    kept.keepRaise(FORM);
    who.loggedOut(OTHER);
    expect(found()).toBeUndefined();
  });

  test("with no words typed, what one account chose is not left for another", () => {
    who.setWho(RAISER);
    const said = told();
    kept.keepRaise({ ...FORM, poster: "", details: "" });
    who.setWho(undefined);
    who.setWho(RAISER);
    expect(said).toEqual([]);
    who.setWho(OTHER);
    expect(said).toEqual(["gone"]);
  });

  test("chosen with no words after a log out, or on a form opened with nobody in, the choices are those of whoever logs in next", () => {
    const chosen: RaiseForm = { ...FORM, poster: "", details: "", mode: "hidden" };
    who.setWho(RAISER);
    who.loggedOut(RAISER);
    who.setWho(undefined);
    const said = told();
    kept.keepRaise(chosen);
    who.setWho(OTHER);
    expect(said).toEqual([]);

    // Opened anew after an account fell away, over its words that stand unshown: they go from the tab, the choices stay.
    kept.keepRaise(FORM);
    who.setWho(undefined);
    expect(kept.takeKeptRaise()).toBeUndefined();
    kept.keepRaise(chosen);
    who.setWho(RAISER);
    expect(said).toEqual([]);
    expect(kept.takeKeptRaise()).toBeUndefined();
    who.setWho(OTHER);
    expect(kept.takeKeptRaise()).toBeUndefined();
  });

  test("a log out of another account in another tab leaves the choices of the one that is in", () => {
    who.setWho(RAISER);
    const said = told();
    kept.keepRaise({ ...FORM, poster: "", details: "" });
    who.loggedOut(OTHER);
    expect(said).toEqual([]);
  });

  test("typed before anyone was in and not touched since the login, they are that account's once it falls away", () => {
    kept.keepRaise(FORM);
    who.setWho(RAISER);
    who.setWho(undefined);
    expect(kept.takeKeptRaise()).toBeUndefined();
    expect(found()).toEqual(FORM);
  });

  test("storage that refuses keeps nothing, and the screen is told all the same", () => {
    const { getItem, setItem, removeItem } = Storage.prototype;
    const refuse = () => {
      throw new Error("refused");
    };
    Object.assign(Storage.prototype, { getItem: refuse, setItem: refuse, removeItem: refuse });
    try {
      who.setWho(RAISER);
      const said = told();
      kept.keepRaise(FORM);
      who.setWho(undefined);
      who.setWho(OTHER);
      expect(said).toEqual(["gone"]);
      expect(kept.takeKeptRaise()).toBeUndefined();
    } finally {
      Object.assign(Storage.prototype, { getItem, setItem, removeItem });
    }
  });
});
