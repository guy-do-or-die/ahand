/** The robot person's round on a local chain and a local relay, what stops it, and where it never runs. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { readHand } from "@ahand/sdk";
import { ANVIL_KEYS } from "@ahand/sdk/testing";
import { generatePrivateKey } from "viem/accounts";

import base from "../../../apps/web/src/config/base.json";
import { parseConfig } from "../../../apps/web/src/config/load.ts";
import { startRelay, type RunningRelay } from "../../relay/relay.ts";
import { noRound, robotFound, robotKey } from "../robot.ts";
import { clientOf } from "../settings.ts";
import { startTown, type Town } from "./town.ts";

let town: Town;
let relay: RunningRelay;
beforeAll(async () => {
  town = await startTown();
  relay = startRelay({ port: 0, log: () => {} });
}, 60_000);
afterAll(async () => {
  await relay?.stop();
  await town?.stop();
});
const round = (relays: string[], key = ANVIL_KEYS[1]!, answerMs?: number) =>
  robotFound(parseConfig({ ...town.raw, relays }), clientOf(town.chain.rpc, town.chain.chainId), key, { answerMs });

describe("a round", () => {
  test("raises, answers over the relay, thanks, and the reward comes back", async () => {
    const found = await round([relay.url]);
    expect(found).toMatchObject({ holds: true, detail: expect.stringMatching(/^Hand 1: raised, answered over 1 of 1 relays, thanked/) });
    expect((await readHand(town.chain.client, town.chain.core, 1n)).coreHand.closedAt).toBeGreaterThan(0);
    expect(relay.counts().accepted).toBe(1);
  }, 30_000);

  test("breaks when no relay carries the answer", async () => {
    expect(await round(["ws://127.0.0.1:1"], undefined, 500)).toMatchObject({ holds: false, detail: expect.stringContaining("did not arrive over the relays") });
  }, 30_000);

  test("breaks on an account without money, and says so", async () => {
    expect(await round([relay.url], generatePrivateKey())).toMatchObject({ holds: false, detail: expect.stringContaining("the robot's account has less than 0.01") });
  });
});

describe("where there is none", () => {
  test("without the secret, or where money is real, it is skipped and says why", async () => {
    const [here, real] = [parseConfig(town.raw), parseConfig(base)];
    expect(noRound(here, undefined)).toContain("no WATCH_ROBOT_KEY");
    expect(noRound(real, ANVIL_KEYS[1])).toContain("real money");
    expect(noRound(here, ANVIL_KEYS[1])).toBeUndefined();
    // Called all the same, it sends nothing.
    const asked: string[] = [];
    const client = new Proxy({}, { get: (_, name) => void asked.push(String(name)) });
    expect(await robotFound(real, client as never, ANVIL_KEYS[1]!)).toMatchObject({ holds: false, detail: "the robot person never runs where money is real" });
    expect(asked).toEqual([]);
  });

  test("an empty secret is none, and a wrong one is refused without being repeated", () => {
    expect(robotKey("")).toBeUndefined();
    expect(robotKey(` ${ANVIL_KEYS[1]!.slice(2)}\n`)).toBe(ANVIL_KEYS[1]!);
    expect(() => robotKey("my secret words")).toThrow(/^WATCH_ROBOT_KEY is not 32 bytes of hex$/);
  });
});
