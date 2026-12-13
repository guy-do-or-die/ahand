import { plugin } from "bun";
import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { SendResult } from "../../wallet";

/** Why a thanks did not go: the network is named only when the network was asked. */

// The module reads the build's configuration; under Bun a stand-in serves the sample one.
const example = readFileSync(resolve(import.meta.dir, "../../config/config.example.json"), "utf8");
plugin({
  name: "thank-failure-test",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

let failureOf: typeof import("./Flow").failureOf;
beforeAll(async () => {
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../../i18n/catalogue");
  const { default: common } = await import("../../i18n/common/en");
  const { default: own } = await import("./en");
  i18n.load("en", compileCatalogue({ ...common, ...own }));
  i18n.activate("en");
  ({ failureOf } = await import("./Flow"));
});

const base = { ok: false as const, step: 0, sent: [] as `0x${string}`[] };
const said = (result: Exclude<SendResult, { ok: true }>, of = 1) => {
  const { what, kept, code } = failureOf(result, of);
  return [what, kept, code];
};

describe("a thanks that did not go", () => {
  test("the account can't send, or the wallet failed before sending: nothing was sent, and the network is not blamed", () => {
    expect(said({ ...base, reason: "cannot-send", said: "WALLET 4100 · Not authorized." })).toEqual(["Something went wrong. Nothing was sent.", "", "WALLET 4100 · Not authorized."]);
    expect(said({ ...base, reason: "error", message: "no account" })).toEqual(["Something went wrong. Nothing was sent.", "", "no account"]);
  });

  test("the same after the setup step went: the first step went through, the second did not", () => {
    expect(said({ ...base, step: 1, sent: ["0x01"], reason: "cannot-send" }, 2)).toEqual(["The first step went through, the second did not. Next time only the second is asked.", "", "cannot-send"]);
  });

  test("the network's own refusal still says so", () => {
    expect(said({ ...base, reason: "failed-check", message: "reverted" })).toEqual(["The network refused it.", "Nothing left your account.", "reverted"]);
  });
});
