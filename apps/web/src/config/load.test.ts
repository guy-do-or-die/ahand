import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

import { RECOMMENDED_RELAYS } from "@ahand/deliver";
import { usdcOf } from "@ahand/abi";
import { COLLATERAL_SOURCES, ENS_CHAIN_ID, MOD_NAME, endpointAllowed } from "@ahand/sdk";
import { getContractAddress, type Hex } from "viem";

import { ConfigError, parseConfig } from "./load";
import { LOCAL_CHAIN_ID, localChainProblem } from "./local";

const example = JSON.parse(readFileSync(new URL("./config.example.json", import.meta.url), "utf8")) as {
  chain: { id: number; local: boolean };
  cores: { trusted: { chainId: number; core: string }[] };
};

/** The example configuration moved to another chain: its trusted Core moves with it. */
function on(id: number, local: boolean) {
  const copy = structuredClone(example);
  copy.chain.id = id;
  copy.chain.local = local;
  copy.cores.trusted = copy.cores.trusted.map((entry) => ({ ...entry, chainId: id }));
  return copy;
}

describe("chain.local belongs to chain 31337 only", () => {
  test("the shared rule", () => {
    expect(localChainProblem({ id: LOCAL_CHAIN_ID, local: true })).toBeUndefined();
    expect(localChainProblem({ id: 8453, local: false })).toBeUndefined();
    expect(localChainProblem({ id: 8453, local: true })).toMatch(/only chain 31337/);
    expect(localChainProblem({ id: "31337", local: true })).toMatch(/only chain 31337/);
    expect(localChainProblem(undefined)).toBeUndefined();
  });

  test("parseConfig takes the example (local on 31337) and a public chain that is not local", () => {
    expect(parseConfig(example).chain.local).toBe(true);
    expect(parseConfig(on(8453, false)).chain.id).toBe(8453);
  });

  test("parseConfig refuses chain 8453 marked local", () => {
    expect(() => parseConfig(on(8453, true))).toThrow(ConfigError);
    expect(() => parseConfig(on(8453, true))).toThrow(/chain.local is true, but chain.id is 8453/);
  });
});

/**
 * A configuration names its chain by id; viem/chains says the rest (config/chains.ts). The four
 * public networks are Ethereum, Sepolia, Base and Base Sepolia; 31337 is the stand's anvil.
 */
describe("the chain comes from viem/chains", () => {
  test("each known id reads as viem names it, with Base's real pace", () => {
    const read = (id: number) => parseConfig(on(id, false)).chain;
    expect(read(1)).toMatchObject({ name: "Ethereum", blockTimeMs: 12_000, hasL1: false, testnet: false, explorer: "https://etherscan.io" });
    expect(read(11_155_111)).toMatchObject({ name: "Sepolia", blockTimeMs: 12_000, hasL1: false, testnet: true, explorer: "https://sepolia.etherscan.io" });
    expect(read(8453)).toMatchObject({ name: "Base", blockTimeMs: 200, hasL1: true, testnet: false, explorer: "https://basescan.org" });
    expect(read(84532)).toMatchObject({ name: "Base Sepolia", blockTimeMs: 200, hasL1: true, testnet: true, explorer: "https://sepolia.basescan.org" });
    expect(parseConfig(example).chain).toMatchObject({ id: LOCAL_CHAIN_ID, name: "Local test network", blockTimeMs: 1_000, hasL1: false, testnet: true });
  });

  test("an id aHand does not know is refused", () => {
    expect(() => parseConfig(on(10, false))).toThrow(/chain.id must be one of the chains aHand knows \(1, 8453, 31337, 84532, 11155111\)/);
  });

  test("a field viem answers, left in an older configuration (a stand's slot), is passed over: viem's value stands", () => {
    const old = on(84532, false) as unknown as { chain: Record<string, unknown> };
    Object.assign(old.chain, { name: "Other", blockTimeMs: 2_000, hasL1: false, testnet: false, explorer: "https://x.example" });
    expect(parseConfig(old).chain).toMatchObject({ name: "Base Sepolia", blockTimeMs: 200, hasL1: true, testnet: true, explorer: "https://sepolia.basescan.org" });
  });

  test("the forwarder is the chain's Multicall3 unless the configuration names one; the stand's anvil has none", () => {
    const unnamed = (id: number) => {
      const { forwarder: _, ...rest } = on(id, id === LOCAL_CHAIN_ID) as ReturnType<typeof on> & { forwarder?: unknown };
      return rest;
    };
    expect(parseConfig(unnamed(84532)).forwarder).toBe("0xcA11bde05977b3631167028862bE2a173976CA11");
    expect(parseConfig(unnamed(1)).forwarder).toBe("0xcA11bde05977b3631167028862bE2a173976CA11");
    expect(parseConfig(unnamed(LOCAL_CHAIN_ID)).forwarder).toBeNull();
    expect(parseConfig({ ...on(84532, false), forwarder: null }).forwarder).toBeNull();
    expect(parseConfig({ ...on(84532, false), forwarder: "0x00000000000000000000000000000000000000c1" }).forwarder).toBe("0x00000000000000000000000000000000000000c1");
  });
});

describe("the public test network's fields", () => {
  const sepolia = JSON.parse(readFileSync(new URL("./base-sepolia.json", import.meta.url), "utf8"));

  test("base-sepolia.json is a test network with an explorer, faucets and link previews (the view server's Vercel Function)", () => {
    const config = parseConfig(sepolia);
    expect(config.chain.local).toBe(false);
    expect(config.chain.testnet).toBe(true);
    expect(config.chain.explorer).toBe("https://sepolia.basescan.org");
    expect(config.faucets?.map((f) => f.asset)).toEqual(["USDC", "ETH"]);
    expect(config.faucets?.[0]?.url).toBe("https://faucet.circle.com");
    expect(config.previews).toBe(true);
    expect(parseConfig({ ...sepolia, previews: false }).previews).toBe(false);
    // The public build keeps itself in the browser; a configuration that does not say so does not.
    expect(config.keep).toBe(true);
    expect(parseConfig({ ...sepolia, keep: false }).keep).toBe(false);
    expect(() => parseConfig({ ...sepolia, keep: "yes" })).toThrow("keep");
  });

  test("its relays are @ahand/deliver's recommended ones, in that order (the CSP's connect-src is written from them)", () => {
    expect(parseConfig(sepolia).relays).toEqual(RECOMMENDED_RELAYS.map((relay) => relay.url));
  });

  test("the fields are optional; without them there are no faucets or previews, and the stand's anvil is a test network with no explorer", () => {
    const config = parseConfig(example);
    expect(config.chain.testnet).toBe(true);
    expect(config.chain.explorer).toBeUndefined();
    expect(config.faucets).toBeUndefined();
    expect(config.previews).toBeUndefined();
    expect(config.keep).toBeUndefined();
  });

  test("a faucet is an https URL, and faucets belong to a test network", () => {
    expect(() => parseConfig({ ...sepolia, faucets: [{ asset: "ETH", url: "http://x.example" }] })).toThrow(/faucets\[0\].url/);
    expect(() => parseConfig({ ...on(8453, false), faucets: sepolia.faucets })).toThrow(/faucets belong to a test network/);
  });
});

/** The site addresses base-sepolia.json expects Privy's dashboard to allow: the site, and the ports on this machine Privy's dashboard allows. */
const SEPOLIA_ORIGINS = ["https://ahand.in", "https://*.ahand.in", ...[3000, 3001, 3300, 3400, 3411, 5173].map((port) => `http://localhost:${port}`)];

describe("sign-in through Privy", () => {
  const sepolia = JSON.parse(readFileSync(new URL("./base-sepolia.json", import.meta.url), "utf8"));

  test("base-sepolia.json turns it on with the public app id; the local example has none", () => {
    expect(parseConfig(sepolia).privy).toEqual({ appId: "clt69jwp204btq1o3q72cupji", origins: SEPOLIA_ORIGINS });
    expect(parseConfig({ ...sepolia, privy: { appId: "clt69jwp204btq1o3q72cupji" } }).privy).toEqual({ appId: "clt69jwp204btq1o3q72cupji" });
    expect(() => parseConfig({ ...sepolia, privy: { appId: "clt69jwp204btq1o3q72cupji", origins: "https://ahand.in" } })).toThrow(/privy.origins must be a list/);
    for (const bad of ["http://ahand.in", "https://ahand.in/", "https://*", "https://a.*.ahand.in", "*.ahand.in", "http://localhost", "http://127.0.0.1:3300", "http://localhost:3300/", "http://*.localhost:3300"]) {
      expect(() => parseConfig({ ...sepolia, privy: { appId: "clt69jwp204btq1o3q72cupji", origins: [bad] } })).toThrow(/privy.origins\[0\]/);
    }
    expect(parseConfig(example).privy).toBeUndefined();
    expect(parseConfig({ ...sepolia, privy: null, gas: null }).privy).toBeUndefined();
  });

  test("signals: absent means none; when named, its address and the token it measures in", () => {
    expect(parseConfig(sepolia).signals).toEqual({ address: "0x5C61C80cC9CCA752f80dfE5781d4972963A82d1A", measure: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" });
    expect(parseConfig({ ...sepolia, signals: undefined }).signals).toBeUndefined();
    const signals = { address: "0x5160000000000000000000000000000000000001", measure: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" } as const;
    expect(parseConfig({ ...sepolia, signals }).signals).toEqual(signals);
    expect(parseConfig({ ...sepolia, signals: null }).signals).toBeUndefined();
    expect(() => parseConfig({ ...sepolia, signals: { address: signals.address } })).toThrow(/signals.measure/);
    expect(() => parseConfig({ ...sepolia, signals: { ...signals, address: "0x12" } })).toThrow(/signals.address/);
  });

  test("gas in USDC: base-sepolia.json names Pimlico's public bundler; it needs Privy and a network @ahand/abi has the paymaster of", () => {
    expect(parseConfig(sepolia).gas).toEqual({ bundler: "https://public.pimlico.io/v2/84532/rpc" });
    expect(parseConfig({ ...sepolia, gas: { bundler: "https://bundler.example/rpc" } }).gas).toEqual({ bundler: "https://bundler.example/rpc" });
    expect(parseConfig({ ...sepolia, gas: null }).gas).toBeUndefined();
    expect(parseConfig(example).gas).toBeUndefined();
    expect(() => parseConfig({ ...sepolia, gas: { bundler: "http://bundler.example/rpc" } })).toThrow(/gas.bundler/);
    expect(() => parseConfig({ ...sepolia, gas: {} })).toThrow(/gas.bundler/);
    expect(() => parseConfig({ ...sepolia, privy: null })).toThrow(/needs privy/);
    // Ethereum mainnet: Privy is fine there, but @ahand/abi has no paymaster for it.
    const elsewhere = { ...on(1, false), privy: sepolia.privy, gas: sepolia.gas };
    expect(() => parseConfig(elsewhere)).toThrow(/no EntryPoint and paymaster for chain 1$/);
  });

  test("an app id is letters and digits only, and a local chain may have Privy (a stand brought up with --privy-port)", () => {
    expect(() => parseConfig({ ...sepolia, privy: { appId: "x" } })).toThrow(/privy.appId/);
    expect(() => parseConfig({ ...sepolia, privy: { appId: "clt69jwp204btq1o3q72cupji\"; script-src *" } })).toThrow(/privy.appId/);
    expect(() => parseConfig({ ...sepolia, privy: {} })).toThrow(/privy.appId must be a string/);
    expect(parseConfig({ ...example, privy: { appId: "clt69jwp204btq1o3q72cupji" } }).privy?.appId).toBe("clt69jwp204btq1o3q72cupji");
  });
});

describe("Handy, the reference agent", () => {
  const sepolia = JSON.parse(readFileSync(new URL("./base-sepolia.json", import.meta.url), "utf8"));

  test("absent means none; an origin is kept as an origin, https or this machine's http", () => {
    expect(parseConfig(sepolia).handy).toEqual({ origin: "https://handy-one-sandy.vercel.app" });
    expect(parseConfig({ ...sepolia, handy: undefined }).handy).toBeUndefined();
    expect(parseConfig({ ...sepolia, handy: null }).handy).toBeUndefined();
    expect(parseConfig({ ...sepolia, handy: { origin: "https://handy.ahand.in/any/path" } }).handy).toEqual({ origin: "https://handy.ahand.in" });
    expect(parseConfig({ ...sepolia, handy: { origin: "http://localhost:3460" } }).handy).toEqual({ origin: "http://localhost:3460" });
    expect(() => parseConfig({ ...sepolia, handy: { origin: "http://handy.example" } })).toThrow(/handy.origin must be https/);
    expect(() => parseConfig({ ...sepolia, handy: { origin: "javascript:alert(1)" } })).toThrow(/handy.origin must start with/);
    expect(() => parseConfig({ ...sepolia, handy: {} })).toThrow(/handy.origin must be a string/);
  });
});

describe("chain.pollMs and chain.logWindow", () => {
  const sepolia = JSON.parse(readFileSync(new URL("./base-sepolia.json", import.meta.url), "utf8")) as unknown;
  const withChain = (fields: Record<string, unknown>) => {
    const copy = structuredClone(example) as unknown as { chain: Record<string, unknown> };
    Object.assign(copy.chain, fields);
    return copy;
  };

  test("Base Sepolia states its real pace (200 ms), polls every 2 s and reads logs 200 blocks at a time", () => {
    const chain = parseConfig(sepolia).chain;
    expect(chain.blockTimeMs).toBe(200);
    expect(chain.pollMs).toBe(2_000);
    expect(chain.logWindow).toBe(200);
  });

  test("both are optional: the local example sets neither", () => {
    const chain = parseConfig(example).chain;
    expect(chain.pollMs).toBeUndefined();
    expect(chain.logWindow).toBeUndefined();
    expect("pollMs" in chain || "logWindow" in chain).toBe(false);
    expect(parseConfig(withChain({ pollMs: null, logWindow: null })).chain.logWindow).toBeUndefined();
  });

  test("they are whole numbers in range: polling at least 100 ms, a log window of 1 to 2 000 blocks", () => {
    expect(parseConfig(withChain({ pollMs: 500, logWindow: 1 })).chain).toMatchObject({ pollMs: 500, logWindow: 1 });
    expect(() => parseConfig(withChain({ pollMs: 50 }))).toThrow(/chain.pollMs must be a whole number from 100/);
    expect(() => parseConfig(withChain({ pollMs: "2000" }))).toThrow(ConfigError);
    expect(() => parseConfig(withChain({ logWindow: 0 }))).toThrow(/chain.logWindow must be a whole number from 1 to 2000/);
    expect(() => parseConfig(withChain({ logWindow: 5_000 }))).toThrow(ConfigError);
    expect(() => parseConfig(withChain({ logWindow: 2.5 }))).toThrow(ConfigError);
  });
});

describe("guarded Hands (guard)", () => {
  const sepolia = JSON.parse(readFileSync(new URL("./base-sepolia.json", import.meta.url), "utf8"));
  /** A guard that reads the mod's name: ethereum-sepolia.json's, the one file that has it. */
  const guard = JSON.parse(readFileSync(new URL("./ethereum-sepolia.json", import.meta.url), "utf8")).guard as Record<string, unknown>;
  const withGuard = (fields: Record<string, unknown>) => ({ ...sepolia, guard: { ...guard, ...fields } });
  /** The guard without `ens`: what a build that reads no name for the mod keeps of it. */
  const { ens: _ens, ...unnamed } = guard;
  /** The mod's records as a build would fix them: a CVM behind the first listed gateway. Test values, no real mod's. */
  const pinned: { factory: Hex; endpoint: string; jId: Hex } = {
    factory: "0x6f00000000000000000000000000000000000001",
    endpoint: "https://0123456789abcdef0123456789abcdef01234567-8090.dstack-pha-prod7.phala.network",
    jId: "0x1d00000000000000000000000000000000000001",
  };
  const withPinned = (fields: Record<string, unknown> = {}, more: Record<string, unknown> = {}) => ({ ...sepolia, guard: { ...unnamed, ...more, pinned: { ...pinned, ...fields } } });

  test("base-sepolia.json, the public build's, pins the mod it runs: its factory, its origin behind an allowed gateway and its J_id, and reads no name", () => {
    const parsed = parseConfig(sepolia).guard!;
    expect(parsed.ens).toBeUndefined();
    expect(parsed.pinned).toEqual(sepolia.guard.pinned);
    expect(parsed.endpoints.some((pattern) => endpointAllowed(parsed.pinned!.endpoint, [pattern]))).toBe(true);
    expect(parsed.mainnet?.rpcUrls.length).toBeGreaterThan(0);
    expect(parseConfig({ ...sepolia, guard: null }).guard).toBeUndefined();
    expect(parseConfig(example).guard).toBeUndefined();
  });

  test("a guard that reads the mod's name: Ethereum Sepolia with two RPCs, a mainnet RPC, Phala gateways, and Phala's PCCS then Intel's PCS", () => {
    const parsed = parseConfig(withGuard({})).guard!;
    expect(parsed.mod).toBe(MOD_NAME);
    expect(parsed.ens?.chainId).toBe(ENS_CHAIN_ID);
    // One public RPC down would stop every guarded answer: the check needs a second.
    expect(parsed.ens?.rpcUrls.length).toBe(2);
    expect(new Set(parsed.ens?.rpcUrls.map((url) => new URL(url).host)).size).toBe(2);
    expect(parsed.mainnet?.rpcUrls.length).toBe(1);
    for (const endpoint of parsed.endpoints) expect(endpoint).toMatch(/^https:\/\/\*\.dstack-[a-z0-9-]+\.phala\.network$/);
    // the order the collateral is fetched in: Phala's PCCS, then Intel's PCS when it fails or is slow
    expect(parsed.pccs).toEqual(["https://pccs.phala.network", "https://api.trustedservices.intel.com"]);
  });

  test("both public configurations fetch collateral from Phala's PCCS first and Intel's PCS after, as the SDK does", () => {
    for (const file of ["base-sepolia.json", "ethereum-sepolia.json"]) {
      const site = JSON.parse(readFileSync(new URL(`./${file}`, import.meta.url), "utf8"));
      expect(parseConfig(site).guard?.pccs).toEqual([...COLLATERAL_SOURCES]);
    }
  });

  test("the mod and its chain are the ones the SDK pins, and nothing else", () => {
    expect(() => parseConfig(withGuard({ mod: "mod.other.eth" }))).toThrow(/guard.mod must be mod.ahand.eth/);
    expect(() => parseConfig(withGuard({ ens: { chainId: 1, rpcUrls: ["https://ethereum-rpc.publicnode.com"] } }))).toThrow(/guard.ens.chainId must be 11155111/);
    expect(() => parseConfig(withGuard({ ens: { chainId: ENS_CHAIN_ID, rpcUrls: [] } }))).toThrow(/guard.ens.rpcUrls must name at least one RPC/);
    expect(() => parseConfig(withGuard({ ens: { chainId: ENS_CHAIN_ID, rpcUrls: ["http://sepolia.example"] } }))).toThrow(/guard.ens.rpcUrls\[0\] must start with https:/);
    expect(() => parseConfig(withGuard({ mainnet: { rpcUrls: [] } }))).toThrow(/guard.mainnet.rpcUrls/);
    expect(parseConfig(withGuard({ mainnet: undefined })).guard?.mainnet).toBeUndefined();
  });

  test("the mod's records come from one place: its name (ens) or the build (pinned), never both and never neither", () => {
    expect(() => parseConfig({ ...sepolia, guard: unnamed })).toThrow(/guard must have ens \(the mod's name is read\) or pinned \(the build fixes the mod's records\)/);
    expect(() => parseConfig({ ...sepolia, guard: { ...unnamed, ens: null, pinned: null } })).toThrow(/guard must have ens \(/);
    expect(() => parseConfig(withGuard({ pinned }))).toThrow(/guard must have ens or pinned, not both/);
    // With a name the build fixes nothing; with nothing to read, it says the three records itself.
    const named = parseConfig(withGuard({})).guard!;
    expect("pinned" in named).toBe(false);
    const fixed = parseConfig(withPinned()).guard!;
    expect("ens" in fixed).toBe(false);
    expect(fixed.pinned).toEqual(pinned);
    // The rest of the block is the same either way: the name a Hand's description carries, the mainnet RPC, the endpoints, the PCCS.
    const { ens: _named, ...restOfNamed } = named;
    const { pinned: _fixed, ...restOfFixed } = fixed;
    expect(restOfFixed).toEqual(restOfNamed);
    expect(fixed.mod).toBe(MOD_NAME);
    expect(() => parseConfig(withPinned({}, { mod: "mod.other.eth" }))).toThrow(/guard.mod must be mod.ahand.eth/);
  });

  test("pinned: the factory and J_id are addresses, the endpoint the mod's exact https origin, one guard.endpoints allows", () => {
    for (const bad of ["https://*.dstack-pha-prod7.phala.network", `${pinned.endpoint}/v1`, `${pinned.endpoint}/`, pinned.endpoint.replace("https:", "http:"), "http://127.0.0.1:18590", pinned.endpoint.replace("https://", ""), ""]) {
      expect(() => parseConfig(withPinned({ endpoint: bad }))).toThrow(/guard.pinned.endpoint must be the mod's exact https origin: no wildcard, no path/);
    }
    // An origin the helper's check would refuse (@ahand/sdk `endpointAllowed`), and the CSP would not let the page reach.
    for (const outside of ["https://mod.ahand.in", "https://abc-8090.dstack-other.phala.network", "https://dstack-pha-prod7.phala.network.evil.example", `${pinned.endpoint}:8443`]) {
      expect(() => parseConfig(withPinned({ endpoint: outside }))).toThrow(/guard.pinned.endpoint must be one guard.endpoints allows/);
    }
    expect(parseConfig(withPinned({ endpoint: "https://mod.ahand.in" }, { endpoints: ["https://mod.ahand.in"] })).guard?.pinned?.endpoint).toBe("https://mod.ahand.in");
    for (const field of ["factory", "jId"]) {
      expect(() => parseConfig(withPinned({ [field]: "0x12" }))).toThrow(new RegExp(`guard.pinned.${field} must be a 20-byte hex address`));
      expect(() => parseConfig(withPinned({ [field]: undefined }))).toThrow(new RegExp(`guard.pinned.${field} must be a string`));
    }
    expect(() => parseConfig(withPinned({ endpoint: undefined }))).toThrow(/guard.pinned.endpoint must be a string/);
    expect(() => parseConfig({ ...sepolia, guard: { ...unnamed, pinned: "mod" } })).toThrow(/guard.pinned must be an object/);
    // A stand's mod answers on this machine over http: only a local chain may pin that.
    const stand = (endpoint: string) => ({ ...on(LOCAL_CHAIN_ID, true), guard: { ...unnamed, endpoints: ["http://127.0.0.1:18590"], pinned: { ...pinned, endpoint } } });
    expect(parseConfig(stand("http://127.0.0.1:18590")).guard?.pinned).toEqual({ ...pinned, endpoint: "http://127.0.0.1:18590" });
    expect(() => parseConfig(stand("http://127.0.0.1:18591"))).toThrow(/guard.pinned.endpoint must be one guard.endpoints allows/);
    expect(() => parseConfig(stand("http://192.168.1.5:18590"))).toThrow(/guard.pinned.endpoint must be the mod's exact https origin, or this machine over http/);
  });

  test("endpoints: a Phala Cloud gateway or an exact https origin; this machine only on a local chain; never a wider wildcard", () => {
    expect(parseConfig(withGuard({ endpoints: ["https://mod.ahand.in"] })).guard?.endpoints).toEqual(["https://mod.ahand.in"]);
    for (const bad of ["https://*.phala.network", "https://*.com", "https://*.ahand.in", "https://a.*.phala.network", "http://127.0.0.1:8090", "https://mod.ahand.in/v1", "*.dstack-prod5.phala.network"]) {
      expect(() => parseConfig(withGuard({ endpoints: [bad] }))).toThrow(/guard.endpoints\[0\]/);
    }
    expect(() => parseConfig(withGuard({ endpoints: [] }))).toThrow(/guard.endpoints must name/);
    const stand = { ...on(LOCAL_CHAIN_ID, true), guard: { ...guard, ens: { chainId: ENS_CHAIN_ID, rpcUrls: ["http://127.0.0.1:18546"] }, endpoints: ["http://127.0.0.1:18590"] } };
    expect(parseConfig(stand).guard?.endpoints).toEqual(["http://127.0.0.1:18590"]);
    expect(() => parseConfig(withGuard({ pccs: ["http://pccs.phala.network"] }))).toThrow(/guard.pccs\[0\]/);
    expect(() => parseConfig(withGuard({ pccs: "https://pccs.phala.network" }))).toThrow(/guard.pccs must be a list/);
    expect(() => parseConfig(withGuard({ pccs: [] }))).toThrow(/guard.pccs must name at least one/);
  });
});

/**
 * ethereum-sepolia.json: Hands, money and the mod's ENS name on one chain. Kept in the tree; the
 * public build is base-sepolia.json's (deploy.ts `PUBLIC_CHAIN`). Everything that is not the
 * chain's own, or the guard that reads a name there, is base-sepolia.json's.
 */
describe("ethereum-sepolia.json", () => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`./${name}`, import.meta.url), "utf8"));
  const eth = read("ethereum-sepolia.json");
  const base = read("base-sepolia.json");

  test("is Ethereum Sepolia, a test network, with Etherscan as its explorer, one RPC (the view server reads one) and viem's pace", () => {
    const config = parseConfig(eth);
    expect(config.chain).toMatchObject({ id: 11_155_111, name: "Sepolia", blockTimeMs: 12_000, hasL1: false, testnet: true, local: false, explorer: "https://sepolia.etherscan.io" });
    expect(config.chain.rpcUrls).toEqual(["https://ethereum-sepolia-rpc.publicnode.com"]);
    expect(config.chain.pollMs).toBe(4_000);
    expect(config.chain.logWindow).toBeUndefined();
  });

  test("the Hands' chain and the mod's ENS chain are one: the guard reads ENS through the chain's RPC first, then a second", () => {
    const config = parseConfig(eth);
    expect(config.guard?.ens?.chainId).toBe(config.chain.id);
    expect(config.guard?.ens?.rpcUrls).toEqual([...config.chain.rpcUrls, "https://sepolia.gateway.tenderly.co"]);
    expect(ENS_CHAIN_ID).toBe(config.chain.id);
  });

  test("Core at the CREATE2 address of the build after the audit fixes, the same as Base Sepolia's, its block a lower bound until its record exists", () => {
    const config = parseConfig(eth);
    const { factory, salt, initcodeHash } = eth.deployment as { factory: Hex; salt: Hex; initcodeHash: Hex };
    const core = getContractAddress({ opcode: "CREATE2", from: factory, salt, bytecodeHash: initcodeHash });
    expect(core).toBe("0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7");
    expect(config.cores).toEqual({ trusted: [{ chainId: 11_155_111, core }], canonical: core });
    expect(core).toBe(base.cores.canonical);
    const { deployBlock, ...facts } = eth.deployment;
    const { deployBlock: _, ...baseFacts } = base.deployment;
    expect(facts).toEqual(baseFacts);
    expect(deployBlock).toBe(12_276_000);
  });

  test("Circle's Sepolia USDC, gas in it through Pimlico's public bundler, and no tip or Signals (none deployed there)", () => {
    const config = parseConfig(eth);
    expect(config.tokens.map((token) => token.address)).toEqual([usdcOf(11_155_111)!.address]);
    expect(config.gas).toEqual({ bundler: "https://public.pimlico.io/v2/11155111/rpc" });
    expect(config.tip).toBeNull();
    expect(config.signals).toBeUndefined();
    expect(config.faucets?.map((f) => f.asset)).toEqual(["USDC", "ETH"]);
  });

  test("everything that is not the chain's own, or the guard that reads a name there, is base-sepolia.json's", () => {
    const own = ["chain", "cores", "deployment", "tokens", "tip", "gas", "signals", "faucets", "guard"];
    const rest = (config: Record<string, unknown>) => Object.fromEntries(Object.entries(config).filter(([key]) => !own.includes(key)));
    expect(rest(eth)).toEqual(rest(base));
    expect(parseConfig(eth).guard?.ens).toBeDefined();
    expect(base.guard.ens).toBeUndefined();
    expect(base.guard.pinned).toBeDefined();
  });
});
