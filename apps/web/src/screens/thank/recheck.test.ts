import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CoreRefused } from "@ahand/sdk";
import type { Hex, PublicClient } from "viem";

import type { Checked } from "./check";

const example = readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});
const { recheck } = await import("./check");

/**
 * The check between a thanks' two steps (the giver's account set up, then the thanks): what Core
 * said, or that the question could not be asked. A network that did not answer, or a node that
 * turned the question away, once read "The helper's confirmation doesn't check out." and switched
 * the swipe off, though the helper's answer was sound.
 */

const SIG = `0x${"11".repeat(65)}` as Hex;
const checked = {
  opened: { head: { core: "0x0f0555972388151D2C187f636A0855b6eE9B9685" } },
  hand: { handId: 7n },
  signedShakes: [],
  coreGive: { give: { handId: 7n }, keySig: SIG, giverSig: SIG },
} as unknown as Checked;

const answering = (fail: () => unknown) => ({ readContract: async () => Promise.reject(fail()) }) as unknown as PublicClient;

describe("Core asked again between the two steps", () => {
  test("Core agrees: true", async () => {
    expect(await recheck({ readContract: async () => undefined } as unknown as PublicClient, checked)).toBe(true);
  });

  test("Core refuses: its refusal by name, for the screen to say", async () => {
    expect(await recheck(answering(() => new CoreRefused({ name: "InvalidGiverSig" })), checked)).toMatchObject({ name: "InvalidGiverSig" });
  });

  test("the network does not answer, or a node says 429: it throws, never 'does not check out'", async () => {
    const offline = Object.assign(new Error("HTTP request failed."), { name: "HttpRequestError" });
    await expect(recheck(answering(() => offline), checked)).rejects.toBe(offline);
    const busy = Object.assign(new Error("HTTP request failed. Status: 429"), { name: "HttpRequestError", status: 429 });
    await expect(recheck(answering(() => busy), checked)).rejects.toBe(busy);
  });
});
