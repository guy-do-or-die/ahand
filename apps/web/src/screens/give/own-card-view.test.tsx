import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { plugin } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { i18n } from "@lingui/core";
import type { PublicRule } from "@ahand/sdk";
import { renderToStaticMarkup } from "react-dom/server";
import type { Hex } from "viem";

import { compileCatalogue } from "../../i18n/catalogue";
import common from "../../i18n/common/en";
import guarded from "../guarded/en";
import give from "./en";
import type { Hint } from "./own-card";

/**
 * The helper's own card on their answer's page (OwnCard.tsx): each check in the raiser's words with
 * its result, and the one button to improve the answer with its one line, only while it can help.
 */

const example = readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

let HintCard: typeof import("./OwnCard").HintCard;
let TID: typeof import("../../testids").TID;

beforeAll(async () => {
  GlobalRegistrator.register({ url: "http://127.0.0.1:18302/" });
  i18n.load("en", compileCatalogue({ ...common, ...guarded, ...give }));
  i18n.activate("en");
  ({ HintCard } = await import("./OwnCard"));
  ({ TID } = await import("../../testids"));
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const GIVE = `0x${"ab".repeat(32)}` as Hex;
const RULE = {
  v: 2,
  question: "Looking for Martina, my neighbour on Augusta street",
  checks: [
    { id: "c1", text: "Says how to reach Martina" },
    { id: "c2", text: "Agrees with the years on Augusta street" },
  ],
  contact: false,
  slots: [],
  deadline: 1,
  autoAward: false,
} as PublicRule;

function hint(checks: Record<string, "met" | "not_met" | "unclear">, over: Partial<Hint> = {}): Hint {
  const list = Object.entries(checks).map(([id, state]) => ({ id: id as "c1", state }));
  return {
    giveHash: GIVE,
    state: "checked",
    revision: "open",
    card: { giveHash: GIVE, verdict: "checked", checks: list, met: list.filter((c) => c.state === "met").length, facts: true, reasons: [], hops: 0, copies: 0, wrongGuessesBefore: 0, order: 0, mode: "model" },
    ...over,
  };
}

function view(h: Hint, o: { revised?: boolean; improve?: boolean } = {}): Document {
  const html = renderToStaticMarkup(<HintCard hint={h} rule={RULE} revised={o.revised ?? false} {...(o.improve === false ? {} : { onImprove: () => undefined })} />);
  return new DOMParser().parseFromString(html, "text/html");
}

const byId = (doc: Document, id: string) => doc.querySelector(`[data-testid="${id}"]`);

describe("the helper's own card", () => {
  test("says the mod checked the answer and shows each check in the raiser's words with its result", () => {
    const doc = view(hint({ c1: "met", c2: "not_met" }));
    expect(doc.querySelector("h2")?.textContent).toBe(give["give.guard.hint.title"]);
    // The result is a mark named by the result, its tooltip the check's words and the result; the words stand beside it.
    const rows = [...doc.querySelectorAll(`[data-testid="${TID.guarded.check}"]`)].map((row) => [row.getAttribute("data-value"), row.getAttribute("data-state"), row.querySelector('[role="img"]')?.getAttribute("aria-label"), row.querySelector('[role="img"]')?.getAttribute("title"), row.textContent]);
    expect(rows).toEqual([
      ["c1", "met", guarded["guarded.check.met"], `${RULE.checks[0]!.text}: ${guarded["guarded.check.met"]}`, RULE.checks[0]!.text],
      ["c2", "not_met", guarded["guarded.check.notMet"], `${RULE.checks[1]!.text}: ${guarded["guarded.check.notMet"]}`, RULE.checks[1]!.text],
    ]);
    expect(doc.body.textContent).toContain("1 of 2 checks met");
  });

  test("a check not met: one button to improve, with its one line under it", () => {
    const doc = view(hint({ c1: "met", c2: "unclear" }));
    expect(byId(doc, TID.give.guardImprove)?.textContent).toBe(give["give.guard.hint.improve"]);
    expect(doc.body.textContent).toContain(give["give.guard.hint.once"]);
    expect(give["give.guard.hint.once"]).not.toContain(";");
  });

  test("no button when every check is met, once the revision is used, or when the page offers none", () => {
    expect(byId(view(hint({ c1: "met", c2: "met" })), TID.give.guardImprove)).toBeNull();
    expect(byId(view(hint({ c1: "not_met", c2: "met" }, { revision: "used" })), TID.give.guardImprove)).toBeNull();
    expect(byId(view(hint({ c1: "not_met", c2: "met" }), { improve: false }), TID.give.guardImprove)).toBeNull();
  });

  test("after a revision the title names the improved answer", () => {
    const doc = view(hint({ c1: "met", c2: "met" }, { revision: "used" }), { revised: true });
    expect(doc.querySelector("h2")?.textContent).toBe(give["give.guard.hint.titleRevised"]);
    expect(byId(doc, TID.give.guardHint)?.getAttribute("data-revision")).toBe("used");
  });

  test("while the mod is checking, only that, and no check is drawn", () => {
    const doc = view({ giveHash: GIVE, state: "checking", revision: "open" });
    expect(byId(doc, TID.give.guardHint)?.getAttribute("data-value")).toBe("checking");
    expect(doc.body.textContent).toBe(give["give.guard.hint.checking"]);
  });

  test("a wrong control answer reads as the raiser's card says it, with no checks to show", () => {
    const doc = view({ giveHash: GIVE, state: "checked", revision: "open", card: { giveHash: GIVE, verdict: "fail", checks: [], met: 0, reasons: ["facts_wrong"], hops: 0, copies: 0, wrongGuessesBefore: 0, order: 0, mode: "model" } });
    expect(doc.body.textContent).toContain(guarded["guarded.reason.factsWrong"]);
    expect(doc.querySelectorAll(`[data-testid="${TID.guarded.check}"]`).length).toBe(0);
    expect(byId(doc, TID.give.guardImprove)).toBeNull();
  });
});
