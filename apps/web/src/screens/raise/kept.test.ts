import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { closeDb, configureDb, loadPrefs, setPref } from "../../store/db";
import { dropKeptRaise, keepRaise, KEPT_MS, keptMod, takeKeptRaise, type RaiseForm } from "./kept";

let run = 0;
beforeEach(() => configureDb({ name: `ahand-kept-${run++}` }));
afterEach(() => closeDb());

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

describe("the raise form across a social login", () => {
  test("kept while the login is open, taken back once as /raise opens, and gone from storage after", async () => {
    await keepRaise(FORM, 1_000);
    expect((await loadPrefs()).raiseForm).toEqual({ ...FORM, at: 1_000 });
    expect(await takeKeptRaise(1_000 + KEPT_MS - 1)).toEqual(FORM);
    expect((await loadPrefs()).raiseForm).toBeUndefined();
    expect(await takeKeptRaise(1_000 + KEPT_MS - 1)).toBeUndefined();
  });

  test("a login that ended on the page leaves nothing", async () => {
    await keepRaise(FORM, 1_000);
    await dropKeptRaise();
    expect(await takeKeptRaise(1_000)).toBeUndefined();
  });

  test("older than half an hour, or written by a clock ahead of this one: removed and not filled in", async () => {
    await keepRaise(FORM, 1_000);
    expect(await takeKeptRaise(1_000 + KEPT_MS)).toBeUndefined();
    expect((await loadPrefs()).raiseForm).toBeUndefined();
    await keepRaise(FORM, 5_000);
    expect(await takeKeptRaise(4_000)).toBeUndefined();
    expect((await loadPrefs()).raiseForm).toBeUndefined();
  });
});

describe("the Mod piece in a kept form", () => {
  const MOD = { on: true, checks: ["Says how to reach her", "Fits the years the request states"], edited: true, facts: [{ label: "What was her dog called?", value: "Baitik" }], autoAward: false };

  test("the switch, the checks and whether they were changed, the control questions and the mod's own thanks come back", async () => {
    await keepRaise({ ...FORM, mod: MOD }, 1_000);
    expect(await takeKeptRaise(1_000)).toEqual({ ...FORM, mod: MOD });
  });

  test("a form an older build kept, with a contact flag and a kind for each question, still loads without them", async () => {
    const old = { on: true, checks: ["Says how to reach her", 7], contact: true, facts: [{ label: "Dog?", kind: "name", value: "Rex" }, { label: "Flat?", kind: "number", value: "47" }, { label: "Third?", value: "x" }], autoAward: true };
    await setPref("raiseForm", { ...FORM, mod: old as never, at: 1_000 });
    expect(await takeKeptRaise(1_000)).toEqual({
      ...FORM,
      mod: { on: true, checks: ["Says how to reach her"], edited: false, facts: [{ label: "Dog?", value: "Rex" }, { label: "Flat?", value: "47" }], autoAward: true },
    });
  });

  test("the mod's own thanks only with a control question; nothing that reads as no piece", () => {
    expect(keptMod({ on: true, checks: [], facts: [], autoAward: true })?.autoAward).toBe(false);
    expect(keptMod(undefined)).toBeUndefined();
    expect(keptMod("on")).toBeUndefined();
  });
});
