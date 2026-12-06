import { plugin } from "bun";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseConfig } from "../../config/load";

const example = readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});
const { pinnedRecords } = await import("./seal");

/**
 * Off a stand, a build that reads no name for the mod hands the helper's check the records its
 * configuration fixes (`guard.pinned`); the check then holds them against the Hand and the quote.
 */
describe("the mod's records a build pins", () => {
  const sepolia = JSON.parse(readFileSync(join(import.meta.dir, "../../config/base-sepolia.json"), "utf8"));
  const pinned = {
    factory: "0x6f00000000000000000000000000000000000001",
    endpoint: "https://0123456789abcdef0123456789abcdef01234567-8080.dstack-pha1-prod5.phala.network",
    jId: "0x1d00000000000000000000000000000000000001",
  } as const;
  const guard = { mod: "mod.ahand.eth", endpoints: ["https://*.dstack-pha1-prod5.phala.network"], pccs: ["https://pccs.phala.network", "https://api.trustedservices.intel.com"] };

  test("are Core, the configuration's USDC, J_id, the endpoint and the factory on the build's own chain", () => {
    const config = parseConfig({ ...sepolia, guard: { ...guard, pinned } });
    expect(pinnedRecords(config)).toEqual({
      core: config.cores.canonical!,
      token: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      jId: pinned.jId,
      endpoint: pinned.endpoint,
      factory: pinned.factory,
      factoryChain: 84532,
    });
  });

  test("leave out what the configuration lacks, so the check names it missing", () => {
    const config = parseConfig({ ...sepolia, guard: { ...guard, pinned } });
    const records = pinnedRecords({ ...config, cores: { ...config.cores, canonical: null }, tokens: config.tokens.map((token) => ({ ...token, kind: "usd" })) });
    expect(records && "core" in records).toBe(false);
    expect(records && "token" in records).toBe(false);
    expect(records?.jId).toBe(pinned.jId);
  });

  test("are none where the build reads the mod's name, or offers no guarded Hand", () => {
    const named = parseConfig({ ...sepolia, guard: { ...guard, ens: { chainId: 11155111, rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"] } } });
    expect(pinnedRecords(named)).toBeUndefined();
    const { guard: _offered, ...bare } = sepolia;
    expect(pinnedRecords(parseConfig(bare))).toBeUndefined();
  });

  test("of Base Sepolia's build are the mod running on Phala over the guard factory deployed there", () => {
    const deployed = JSON.parse(readFileSync(join(import.meta.dir, "../../../../../contracts/deployments/84532-guard.json"), "utf8"));
    const records = pinnedRecords(parseConfig(sepolia));
    expect(records).toEqual({
      core: deployed.core,
      // The record of the factory deployed there says `usdc`; one written by today's DeployGuard says `measure`.
      token: deployed.measure ?? deployed.usdc,
      jId: sepolia.guard.pinned.jId,
      endpoint: sepolia.guard.pinned.endpoint,
      factory: deployed.factory,
      factoryChain: 84532,
    });
    expect(records?.endpoint).toMatch(/^https:\/\/[0-9a-f]{40}-8080\.dstack-pha1-prod5\.phala\.network$/);
  });
});
