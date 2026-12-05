/** The preflight of the enclave image's compose (scripts/preflight.ts), against a node on this machine. */
import { afterAll, describe, expect, test } from "bun:test";

import type { Address } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";

import { CHAIN, MAINNET_RPC, composeText, deployed, enclaveFiles } from "../scripts/compose.ts";
import { MIN_GAS_WEI, literal, preflight } from "../scripts/preflight.ts";
import { SEPOLIA_UR } from "../src/ens.ts";
import { node } from "./node.ts";

const FACTORY = privateKeyToAddress(generatePrivateKey());
const text = () => composeText(Buffer.from("export function main(){}"), { model: "stub", core: deployed().core, factory: FACTORY, usdc: CHAIN.usdc, relays: ["wss://a.example"], deps: enclaveFiles() });

const nodes: { stop(): void }[] = [];
afterAll(() => nodes.forEach((n) => n.stop()));

describe("the compose's literals as the preflight reads them", () => {
  test("quoted or not, a literal comes without its quotes; a missing one is undefined", () => {
    const compose = text();
    expect(literal(compose, "CHAIN_ID")).toBe(String(CHAIN.chainId));
    expect(literal(compose, "RPCS")).toBe(CHAIN.rpcs.join(","));
    expect(literal(compose, "GUARD_FACTORY")).toBe(FACTORY);
    expect(literal(compose, "MAINNET_RPC")).toBe(MAINNET_RPC);
    expect(literal(compose, "ENS")).toBe("off");
    expect(literal(compose, "ENS_CHECK")).toBeUndefined();
  });
});

describe("the preflight with names off", () => {
  const core = deployed().core as Address;
  const jid = privateKeyToAddress(generatePrivateKey());
  const run = async (o: { reader?: Address; balance?: bigint; code?: Address[] }) => {
    const base = node({ chainId: CHAIN.chainId, code: o.code ?? [core, FACTORY], core, usdc: CHAIN.usdc as Address, balance: o.balance ?? MIN_GAS_WEI, reader: o.reader });
    const mainnet = node({ chainId: 1 });
    nodes.push(base, mainnet);
    const compose = text().replace(CHAIN.rpcs.join(","), `${base.url}/a,${base.url}/b`).replace(MAINNET_RPC, mainnet.url);
    const checks = await preflight(compose, jid);
    return { checks, failed: checks.filter(([, ok]) => !ok).map(([name]) => name), base: base.seen, mainnet: mainnet.seen };
  };

  test("a factory with no name reader passes, and nothing but the factory is called: no ENS", async () => {
    const r = await run({});
    expect(r.failed).toEqual([]);
    expect(r.checks.some(([name]) => name.startsWith("names off"))).toBe(true);
    expect(r.checks.some(([name]) => name.includes("ENS:"))).toBe(false);
    expect(new Set(r.base.calls)).toEqual(new Set([FACTORY.toLowerCase()]));
    expect(r.base.calls).not.toContain(SEPOLIA_UR.toLowerCase());
    expect(r.base.methods).not.toContain("eth_getLogs");
    expect(new Set(r.mainnet.methods)).toEqual(new Set(["eth_chainId"]));
  });

  test("a factory with a name reader fails: the mod names no Hand, so every award would revert", async () => {
    const r = await run({ reader: privateKeyToAddress(generatePrivateKey()) });
    expect(r.failed).toEqual(["names off: the factory's name reader is the zero address"]);
  });

  test("no factory yet, or J_id without gas, fails by name", async () => {
    expect((await run({ code: [core] })).failed).toEqual(["guard factory has code"]);
    expect((await run({ balance: MIN_GAS_WEI - 1n })).failed).toEqual([expect.stringContaining("J_id has gas")]);
  });
});

