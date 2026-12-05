/** S6's squat rule: the mod spawns a Hand's name again unless the registry still points it at the spawner's resolver. */
import { describe, expect, test } from "bun:test";

import type { Address } from "viem";

import type { ModChain } from "../src/chain.ts";

import type { Ens } from "../src/ens.ts";
import { Spawner } from "../src/spawn.ts";

const SPAWNER = "0x1111111111111111111111111111111111111111" as Address;
const REG = "0x2222222222222222222222222222222222222222" as Address;
const MINE = "0x3333333333333333333333333333333333333333" as Address;
const OTHER = "0x4444444444444444444444444444444444444444" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;

function spawner(resolverOf: Address, current: Address) {
  let simulated = 0;
  const client = {
    readContract: async ({ functionName }: { functionName: string }) =>
      ({ labelOf: "h84532-62b211df-7", resolverOf, REGISTRY: REG, getResolver: current })[functionName],
    simulateContract: async () => {
      simulated++;
      throw Object.assign(new Error("stop"), { code: "SIMULATED" });
    },
  };
  const ens = { client, modName: "mod.ahand.eth", config: { rpc: "" } } as unknown as Ens;
  const s = new Spawner(ens, { jid: {} } as unknown as ModChain, SPAWNER);
  const args = { handId: 7n, expiry: 1, k: MINE, n: `0x${"00".repeat(32)}` as const, guard: MINE, ruleHash: `0x${"00".repeat(32)}` as const, compose: `0x${"00".repeat(32)}` as const };
  return { run: () => s.spawn(args), simulated: () => simulated };
}

describe("spawn", () => {
  test("a name that stands is left alone", async () => {
    const t = spawner(MINE, MINE);
    expect((await t.run()).name).toBe("h84532-62b211df-7.mod.ahand.eth");
    expect(t.simulated()).toBe(0);
  });
  test("a cleared or redirected name is spawned again, and a new one spawned", async () => {
    for (const [mine, current] of [[MINE, OTHER], [MINE, ZERO], [ZERO, ZERO]] as const) {
      const t = spawner(mine, current);
      await t.run();
      expect(t.simulated()).toBe(1);
    }
  });
});
