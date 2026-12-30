import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";

import { RECOMMENDED_RELAYS } from "@ahand/deliver";
import { isAddress } from "viem";

import { ConfigError, parseConfig, parseExitConfig } from "./load";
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
    // The public build runs the notify server; a configuration that does not say so has none.
    expect(config.notify).toBe(true);
    expect(parseConfig({ ...sepolia, notify: false }).notify).toBe(false);
    expect(() => parseConfig({ ...sepolia, notify: "yes" })).toThrow("notify");
    // Numbers leave the public build's pages; a configuration that does not say so sends none.
    expect(config.count).toBe(true);
    expect(parseConfig({ ...sepolia, count: false }).count).toBe(false);
    expect(() => parseConfig({ ...sepolia, count: "yes" })).toThrow("count");
    // aHand pays the gas of Hands with no reward where the build says so, and only for the wallets Privy keeps.
    expect(parseConfig({ ...sepolia, sponsor: true }).sponsor).toBe(true);
    expect(() => parseConfig({ ...sepolia, sponsor: "yes" })).toThrow("sponsor");
    expect(() => parseConfig({ ...sepolia, sponsor: true, gas: undefined, privy: undefined })).toThrow("sponsor");
    // A stand has no Privy; there it pays for a Farcaster client's own wallet.
    expect(parseConfig({ ...example, sponsor: true }).sponsor).toBe(true);
  });

  test("its RPC is the chain's own with two other providers behind it, each of which takes the log window in one read", () => {
    const config = parseConfig(sepolia);
    expect(config.chain.rpcUrls).toEqual(["https://sepolia.base.org", "https://base-sepolia-rpc.publicnode.com", "https://base-sepolia.gateway.tenderly.co"]);
    // Three providers, so one that is down or refuses leaves two (chain/clients.ts tries them in order).
    expect(new Set(config.chain.rpcUrls.map((url) => new URL(url).hostname.split(".").slice(-2).join("."))).size).toBe(3);
    // sepolia.base.org takes 200 blocks per eth_getLogs, the other two 2 000 (checked 2026-12-18): the window is the smallest.
    expect(config.chain.logWindow).toBe(200);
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
    expect(config.notify).toBeUndefined();
    expect(config.count).toBeUndefined();
    expect(config.sponsor).toBeUndefined();
  });

  test("a faucet is an https URL, and faucets belong to a test network", () => {
    expect(() => parseConfig({ ...sepolia, faucets: [{ asset: "ETH", url: "http://x.example" }] })).toThrow(/faucets\[0\].url/);
    expect(() => parseConfig({ ...on(8453, false), faucets: sepolia.faucets })).toThrow(/faucets belong to a test network/);
  });
});

/** The site addresses base-sepolia.json expects Privy's dashboard to allow: the site, and the ports on this machine Privy's dashboard allows. */
const SEPOLIA_ORIGINS = ["https://ahand.in", "https://*.ahand.in", ...[3000, 3001, 3300, 3400, 3411, 5173].map((port) => `http://localhost:${port}`)];
/** The addresses base.json expects its own Privy app to allow: the site's two, and Farcaster's web client that frames it. No branch, no machine. */
const BASE_ORIGINS = ["https://ahand.in", "https://www.ahand.in", "https://farcaster.xyz"];

describe("Base mainnet's configuration", () => {
  const read = (file: string) => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")) as Record<string, Record<string, unknown>>;
  const base = read("./base.json");
  const sepolia = read("./base-sepolia.json");

  test("base.json is Base itself: real USDC, no faucets, gas in USDC through Base's own bundler, and the recommended relays", () => {
    const config = parseConfig(base);
    expect(config.chain).toMatchObject({ id: 8453, testnet: false, local: false, explorer: "https://basescan.org" });
    expect(config.tokens).toEqual([{ address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", symbol: "USDC", decimals: 6, kind: "usdc", label: "USDC" }]);
    expect(config.faucets).toBeUndefined();
    expect(config.gas).toEqual({ bundler: "https://public.pimlico.io/v2/8453/rpc" });
    expect(config.relays).toEqual(RECOMMENDED_RELAYS.map((relay) => relay.url));
  });

  test("it differs from base-sepolia.json only where the network does: a setting added to one is added to the other or named here", () => {
    const keys = [...new Set([...Object.keys(base), ...Object.keys(sepolia)])].filter((key) => key !== "notShown" && key !== "signals" && key !== "lists"); // each network's own list of Hands, its Signals, held below, and its open lists: a list's node reads one network
    const differing = keys.filter((key) => JSON.stringify(base[key]) !== JSON.stringify(sepolia[key]));
    expect(differing.sort()).toEqual(["chain", "cores", "deployment", "faucets", "funds", "gas", "miniApp", "prices", "privy", "site", "tokens"]);
    // The same Core at the same address on both; only the chain and the block it stands at are the network's.
    expect(base.cores!.canonical).toEqual(sepolia.cores!.canonical);
    expect({ ...base.deployment, deployBlock: 0 }).toEqual({ ...sepolia.deployment, deployBlock: 0 });
  });

  test("it names the Signals recorded for Base once there is a record, and none before", () => {
    const file = new URL("../../../../contracts/deployments/8453-signals.json", import.meta.url);
    const record = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { signals: string; measure: string; deployBlock: number }) : undefined;
    // With the block it was deployed in, where a search of its past state starts.
    expect((base.signals ?? null) as unknown).toEqual(record ? { address: record.signals, measure: record.measure, fromBlock: record.deployBlock } : null);
  });
});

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
    expect(parseConfig({ ...sepolia, sponsor: undefined, privy: null, gas: null }).privy).toBeUndefined();
  });

  test("base.json logs in through a Privy app of its own, which allows only the site's addresses and Farcaster's web client, never a branch's or this machine's", () => {
    const base = parseConfig(JSON.parse(readFileSync(new URL("./base.json", import.meta.url), "utf8")));
    expect(base.privy).toEqual({ appId: "clxza1y1i002l14812i4gmrq3", origins: BASE_ORIGINS });
    expect(base.privy!.appId).not.toBe(parseConfig(sepolia).privy!.appId);
    expect(base.privy!.origins!.filter((origin) => origin.includes("*") || origin.startsWith("http://"))).toEqual([]);
  });

  test("signals: absent means none; when named, its address and the token it measures in", () => {
    expect(parseConfig(sepolia).signals).toBeUndefined();
    expect(parseConfig({ ...sepolia, signals: undefined }).signals).toBeUndefined();
    const signals = { address: "0x5160000000000000000000000000000000000001", measure: "0x036CbD53842c5426634e7929541eC2318f3dCF7e" } as const;
    expect(parseConfig({ ...sepolia, signals }).signals).toEqual(signals);
    expect(parseConfig({ ...sepolia, signals: null }).signals).toBeUndefined();
    expect(() => parseConfig({ ...sepolia, signals: { address: signals.address } })).toThrow(/signals.measure/);
    expect(() => parseConfig({ ...sepolia, signals: { ...signals, address: "0x12" } })).toThrow(/signals.address/);
  });

  test("funds: names by address, each once; with who passes the money on when the account is not the fund's own; absent means none, and base.json names Protocol Guild and GiveDirectly through Endaoment, while the test network, where those addresses hold nothing, names none", () => {
    expect(parseConfig(example).funds).toBeUndefined();
    expect(parseConfig({ ...sepolia, funds: null }).funds).toBeUndefined();
    const guild = { address: "0xffaaCCFe120f3fC47f42102cF4F28e837cd49A20", name: "Protocol Guild", about: { en: "Pays the people who keep Ethereum running.", ru: "Платит тем, кто поддерживает работу Ethereum." } } as const;
    const direct = { address: "0x21D0D88CAF045a9a285fE7341AbAC0B6ba1647BB", name: "GiveDirectly", via: "Endaoment", about: { en: "Gives money straight to people living in extreme poverty.", ru: "Передаёт деньги напрямую людям в крайней бедности." } } as const;
    // What a fund does is one short line a language.
    for (const about of [{}, { en: "" }, { en: "a\nb" }, { english: "x" }, { en: "x".repeat(121) }, "x", 7]) expect(() => parseConfig({ ...sepolia, funds: [{ ...guild, about }] })).toThrow(/funds\[0\].about/);
    expect(parseConfig(JSON.parse(readFileSync(new URL("./base.json", import.meta.url), "utf8"))).funds).toEqual([guild, direct]);
    expect(parseConfig(sepolia).funds).toBeUndefined();
    for (const { address } of [guild, direct]) expect(isAddress(address, { strict: true })).toBe(true);
    expect(() => parseConfig({ ...sepolia, funds: [{ ...guild, name: " " }] })).toThrow(/funds\[0\].name/);
    expect(() => parseConfig({ ...sepolia, funds: [{ ...guild, name: "a\nb" }] })).toThrow(/funds\[0\].name/);
    for (const via of ["", "a\nb", 7, null]) expect(() => parseConfig({ ...sepolia, funds: [{ ...guild, via }] })).toThrow(/funds\[0\].via/);
    expect(() => parseConfig({ ...sepolia, funds: [{ ...guild, address: "0x12" }] })).toThrow(/funds\[0\].address/);
    expect(() => parseConfig({ ...sepolia, funds: [guild, { address: guild.address.toLowerCase(), name: "Another" }] })).toThrow(/one address twice/);
  });

  test("gas in USDC: base-sepolia.json names Pimlico's public bundler; it needs Privy and a network @ahand/abi has the paymaster of", () => {
    expect(parseConfig(sepolia).gas).toEqual({ bundler: "https://public.pimlico.io/v2/84532/rpc" });
    expect(parseConfig({ ...sepolia, gas: { bundler: "https://bundler.example/rpc" } }).gas).toEqual({ bundler: "https://bundler.example/rpc" });
    expect(parseConfig({ ...sepolia, gas: null }).gas).toBeUndefined();
    expect(parseConfig(example).gas).toBeUndefined();
    expect(() => parseConfig({ ...sepolia, gas: { bundler: "http://bundler.example/rpc" } })).toThrow(/gas.bundler/);
    expect(() => parseConfig({ ...sepolia, gas: {} })).toThrow(/gas.bundler/);
    expect(() => parseConfig({ ...sepolia, privy: null })).toThrow(/needs privy/);
    // Ethereum Sepolia: Privy is fine there, but @ahand/abi has no paymaster for it.
    const elsewhere = { ...on(11155111, false), privy: sepolia.privy, gas: sepolia.gas };
    expect(() => parseConfig(elsewhere)).toThrow(/no EntryPoint and paymaster for chain 11155111/);
  });

  test("lists: each open list by its kind, a Bitsocial one with its node's origin (https off this machine) and its community's public key; absent or empty means no Hand is offered", () => {
    const community = "12D3KooWPSmcSCpsYVxZzwTp9sEXcRedDoS2KWfWkhdgrRV4kPrN";
    const kind = "bitsocial";
    expect(parseConfig({ ...sepolia, lists: [{ kind, node: "https://node.example/relay/", community }] }).lists).toEqual([{ kind, node: "https://node.example", community }]);
    expect(parseConfig({ ...sepolia, lists: [{ kind, node: "https://node.example", community, name: "ahand.bso" }] }).lists).toEqual([{ kind, node: "https://node.example", community, name: "ahand.bso" }]);
    expect(() => parseConfig({ ...sepolia, lists: [{ kind, node: "https://node.example", community, name: "aHand" }] })).toThrow(/lists\[0\].name/);
    expect(parseConfig({ ...sepolia, lists: [{ kind, node: "https://node.example", community, report: "report@node.example" }] }).lists).toEqual([{ kind, node: "https://node.example", community, report: "report@node.example" }]);
    for (const report of ["https://node.example", "a b@node.example", "report@node.example?bcc=x@y.zz", ""]) expect(() => parseConfig({ ...sepolia, lists: [{ kind, node: "https://node.example", community, report }] })).toThrow(/lists\[0\].report/);
    const shaker = { address: "0x90F79bf6EB2c4f870365E785982E1f101E93b906", name: "aHand" };
    expect(parseConfig({ ...sepolia, lists: [{ kind, node: "https://node.example", community, shaker }] }).lists).toEqual([{ kind, node: "https://node.example", community, shaker: shaker as never }]);
    for (const [wrong, at] of [[{ ...shaker, address: "ahand.eth" }, /lists\[0\].shaker.address/], [{ ...shaker, name: " " }, /lists\[0\].shaker.name/], ["aHand", /lists\[0\].shaker/]] as const) expect(() => parseConfig({ ...sepolia, lists: [{ kind, node: "https://node.example", community, shaker: wrong }] })).toThrow(at);
    for (const none of [undefined, null, []]) expect(parseConfig({ ...sepolia, lists: none }).lists).toBeUndefined();
    expect(parseConfig({ ...example, lists: [{ kind, node: "http://127.0.0.1:18500", community }] }).lists).toEqual([{ kind, node: "http://127.0.0.1:18500", community }]);
    expect(() => parseConfig({ ...sepolia, lists: { kind, node: "https://node.example", community } })).toThrow(/lists must be a list/);
    expect(() => parseConfig({ ...sepolia, lists: [{ kind: "nostr", node: "https://node.example" }] })).toThrow(/lists\[0\].kind/);
    expect(() => parseConfig({ ...sepolia, lists: [{ kind, node: "http://node.example", community }] })).toThrow(/lists\[0\].node/);
    expect(() => parseConfig({ ...sepolia, lists: [{ kind, node: "https://node.example", community: "ahand.bso" }] })).toThrow(/lists\[0\].community/);
  });

  test("an app id is letters and digits only, and a local chain cannot have Privy", () => {
    expect(() => parseConfig({ ...sepolia, privy: { appId: "x" } })).toThrow(/privy.appId/);
    expect(() => parseConfig({ ...sepolia, privy: { appId: "clt69jwp204btq1o3q72cupji\"; script-src *" } })).toThrow(/privy.appId/);
    expect(() => parseConfig({ ...sepolia, privy: {} })).toThrow(/privy.appId must be a string/);
    expect(() => parseConfig({ ...example, privy: { appId: "clt69jwp204btq1o3q72cupji" } })).toThrow(/privy belongs to a public network/);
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

  test("miniApp: the mini app's address, https, with nothing after its name", () => {
    expect(parseConfig(sepolia).miniApp).toBeUndefined();
    expect(parseConfig({ ...sepolia, miniApp: { link: "https://farcaster.xyz/miniapps/abc/ahand" } }).miniApp).toEqual({ link: "https://farcaster.xyz/miniapps/abc/ahand" });
    expect(() => parseConfig({ ...sepolia, miniApp: { link: "https://farcaster.xyz/miniapps/abc/ahand/" } })).toThrow(/miniApp.link must be/);
    expect(() => parseConfig({ ...sepolia, miniApp: { link: "https://farcaster.xyz/miniapps/abc/ahand?x=1" } })).toThrow(/no \? or # in it/);
    expect(() => parseConfig({ ...sepolia, miniApp: { link: "http://farcaster.xyz/miniapps/abc/ahand" } })).toThrow(/miniApp.link must start with/);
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

describe("notShown: the Hands this site does not show", () => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(name, import.meta.url), "utf8")) as Record<string, unknown>;
  const sepolia = read("./base-sepolia.json");
  const other = "0x00000000000000000000000000000000000000ab";

  test("both public configurations carry the list, and every entry of theirs reads; absent or null means none", () => {
    for (const config of [read("./base.json"), sepolia]) expect(parseConfig(config).notShown).toEqual(config.notShown as string[]);
    expect(parseConfig(example).notShown).toBeUndefined();
    expect(parseConfig({ ...sepolia, notShown: null }).notShown).toBeUndefined();
    expect(parseConfig({ ...sepolia, notShown: undefined }).notShown).toBeUndefined();
  });

  test("each entry is a Hand's path as its address writes it: on the site's chain and the main contract, on another chain, on another contract", () => {
    const paths = ["/12", "/8453/12", `/${other}/7`, `/8453/${other}/7`, "/1"];
    expect(parseConfig({ ...sepolia, notShown: paths }).notShown).toEqual(paths);
  });

  test("any other spelling is refused, naming the entry: the site's own chain named, the main contract named, capitals, zeros before the number, d, a link, a site, a bare address", () => {
    const main = (sepolia.cores as { canonical: string }).canonical;
    for (const bad of ["12", "/84532/12", `/${main.toLowerCase()}/12`, `/${other.toUpperCase().replace("0X", "0x")}/7`, "/012", "/12?d=AAAA", "/12#AQ", "https://ahand.in/12", "/h/", "/", "/12/proof", "/my/raised/12", " /12", 12]) {
      expect(() => parseConfig({ ...sepolia, notShown: [bad] })).toThrow(/notShown\[0\]/);
    }
    expect(() => parseConfig({ ...sepolia, notShown: "/12" })).toThrow(/notShown must be a list/);
  });

  test("one Hand is named once", () => {
    expect(() => parseConfig({ ...sepolia, notShown: ["/12", "/13", "/12"] })).toThrow(/notShown names one Hand twice/);
  });

  test("exit.html's reading leaves the list out, and reads the rest as the site does", () => {
    const listing = { ...sepolia, notShown: ["/12"] };
    expect(parseExitConfig(listing).notShown).toBeUndefined();
    expect(parseExitConfig(listing)).toEqual(parseExitConfig(sepolia));
    const { notShown: _, ...site } = parseConfig(listing);
    expect(site).toEqual(parseExitConfig(listing));
  });
});
