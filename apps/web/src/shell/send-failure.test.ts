import { plugin } from "bun";
import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Hex } from "viem";

import type { Intent, SendResult } from "../wallet";

// The module reads the build's configuration; under Bun a stand-in serves the sample one.
const example = readFileSync(resolve(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "send-failure-test",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});

let sendFailure: typeof import("./send-failure").sendFailure;
beforeAll(async () => {
  const { i18n } = await import("@lingui/core");
  const { compileCatalogue } = await import("../i18n/catalogue");
  const { default: common } = await import("../i18n/common/en");
  i18n.load("en", compileCatalogue(common));
  i18n.activate("en");
  ({ sendFailure } = await import("./send-failure"));
});

const HASH = `0x${"aa".repeat(32)}` as Hex;
const base = { ok: false as const, step: 0, sent: [] as Hex[] };
const intent: Intent = { kind: "tx", chainId: 31337, step: 0, of: 1 };

describe("why a send did not go", () => {
  test("the wallet's words stand beside the sentence", () => {
    expect(sendFailure({ ...base, reason: "rejected", said: "WALLET 4001 · no" })).toEqual({ what: "You said no. Nothing was sent.", code: "WALLET 4001 · no" });
    expect(sendFailure({ ...base, reason: "unknown", intent, message: "a long message of the library", said: "WALLET -32603 · Internal JSON-RPC error." })?.code).toBe("WALLET -32603 · Internal JSON-RPC error.");
    expect(sendFailure({ ...base, reason: "cannot-send" })?.code).toBe("CANNOT-SEND");
  });

  test("what refused it is named beside the sentence: Signals' own error, checked ahead or found after a revert", () => {
    expect(sendFailure({ ...base, reason: "failed-check", message: "TokenNotMeasure" })).toEqual({ what: "Something went wrong. Nothing was sent.", code: "TokenNotMeasure" });
    expect(sendFailure({ ok: false, step: 2, sent: [HASH, HASH], reason: "failed-check", message: "UnlistedDonee" })).toEqual({ what: "The first step went through, the second did not. Next time only the second is asked.", code: "UnlistedDonee" });
    expect(sendFailure({ ...base, reason: "reverted", hash: HASH, named: "UnlistedDonee" })?.code).toBe("UnlistedDonee");
    expect(sendFailure({ ...base, reason: "reverted", hash: HASH })?.code).toBe("REVERTED");
  });

  test('once the first of two steps went, never "Nothing was sent"', () => {
    const after = { ok: false as const, step: 1, sent: [HASH] };
    for (const result of [
      { ...after, reason: "rejected" },
      { ...after, reason: "cannot-send" },
      { ...after, reason: "offline", message: "fetch failed" },
      { ok: true, atomic: false, step: 0, of: 2, hashes: [HASH], receipt: {}, settled: Promise.resolve("final") },
    ] as unknown as SendResult[])
      expect(sendFailure(result)?.what).toBe("The first step went through, the second did not. Next time only the second is asked.");
    expect(sendFailure({ ...after, reason: "dropped", intent })?.what).toContain("nothing left your account");
  });

  test("a screen's own sentence, and nothing to say", () => {
    expect(sendFailure({ ...base, reason: "cannot-send" }, { "cannot-send": "Log in with another account." })?.what).toBe("Log in with another account.");
    expect(sendFailure({ ...base, reason: "stopped" })).toBeUndefined();
    expect(sendFailure({ ok: true, atomic: false, step: 1, of: 2, hashes: [HASH], receipt: {} as never, settled: Promise.resolve("final") } as SendResult)).toBeUndefined();
  });
});
