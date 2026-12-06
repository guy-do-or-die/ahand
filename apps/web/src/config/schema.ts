/**
 * The app's build-time configuration. The stand writes it per slot; a real
 * deployment writes its own. It is public: it holds no secret, only addresses and choices.
 */

export type Hex = `0x${string}`;
export type Address = Hex;

/**
 * The chain section a configuration file writes: the chain's id and what belongs to this one
 * deployment. Everything else about the chain (its name, pace, explorer, Multicall3, whether it is a
 * test network or an OP Stack chain) comes from viem/chains by id (config/chains.ts). Such a field
 * left in an older file (a stand slot brought up before) is passed over, and viem's value stands.
 */
export interface ChainInput {
  /** One of the chains aHand knows: 1, 11155111, 8453, 84532, or the stand's 31337. */
  id: number;
  rpcUrls: string[];
  /**
   * How often the app asks the chain for news (the block watcher, viem's and wagmi's polling), in
   * milliseconds. Absent: the block time, but at least a second (`pollMsOf`). Base Sepolia sets
   * 2 000, so its public RPC is not asked five times a second.
   */
  pollMs?: number;
  /**
   * The widest `eth_getLogs` range, in blocks, that the chain's RPCs take, when it is below the
   * SDK's 2 000 (Base Sepolia's public RPC: 200). Log reads start at it rather than learning it
   * from a refusal. Absent: 2 000, and a node that takes less still makes the window shrink.
   */
  logWindow?: number;
  /** A local test chain: the dev wallet and the LOCAL STAND-IN tags exist only here. */
  local: boolean;
}

/** A configuration's chain as the app reads it: the file's section and viem's facts for its id. */
export interface ChainConfig extends ChainInput {
  /** viem's name for the chain ("Base Sepolia"), the one a wallet stores when it adds the network. */
  name: string;
  /**
   * The chain's real pace: one block every so many milliseconds (Base: 200). The SDK's
   * `findBlockAt` guesses a block from a time with it. Not how often the app asks: see `pollMs`.
   */
  blockTimeMs: number;
  /** An OP Stack chain with Ethereum behind it: its sends pay an L1 fee. Not whether the rail says "Local stand-in": that is `local`. */
  hasL1: boolean;
  /**
   * A test network (Sepolia, Base Sepolia, the stand): its money is worth nothing, and the header
   * says so. See `isTestnet`.
   */
  testnet: boolean;
  /** The chain's block explorer, e.g. "https://sepolia.basescan.org": transactions and addresses link there. None on the stand. */
  explorer?: string;
}

/** Where test money comes from on a test network: one faucet per asset ("USDC", "ETH"). */
export interface FaucetConfig {
  /** The asset's symbol, as people read it: "USDC", "ETH". */
  asset: string;
  url: string;
}

export interface TrustedCoreConfig {
  chainId: number;
  core: Address;
}

export interface DeploymentFacts {
  /** The CREATE2 deployer Core came through. */
  factory: Address;
  salt: Hex;
  initcodeHash: Hex;
  deployBlock: number;
  commit: string;
  dirty: boolean;
}

export type TokenKind = "usd" | "blacklist" | "usdc" | (string & {});

export interface TokenConfig {
  address: Address;
  symbol: string;
  decimals: number;
  kind: TokenKind;
  /** What people read, e.g. "Test dollars". */
  label: string;
}

export interface PriceSnapshot {
  date: string;
  ethUsd: number;
  base: { gwei: number };
  ethereum: { gwei: number };
  source: string;
}

export interface Defaults {
  /** The least the giver gets, in basis points. */
  minClaimBps: number;
  /** Gas each payout may use, in thousands. */
  payoutGasK: number;
  expiryDays: number;
}

/**
 * Logging in through Privy: one window with email, social accounts, a
 * passkey and crypto wallets; whoever comes without a crypto wallet gets one Privy keeps for them.
 * The app id is public: it ships in every page. Absent means no Privy: the app's own sheet with
 * the wallets this browser has.
 */
export interface PrivyConfig {
  /** The Privy app's public id, from the Privy dashboard. */
  appId: string;
  /**
   * The site addresses the Privy dashboard allows, as it lists them ("https://ahand.in",
   * "https://*.ahand.in", "http://localhost:3300"). On any other address Privy still opens its window
   * but cannot make the wallet, so the app says at once that logging in can't be reached there. Left out, every
   * address is tried.
   */
  origins?: string[];
}

/**
 * Paying gas in USDC (`@ahand/abi`'s `usdcGasOf`): a wallet Privy keeps sends each action as one
 * user operation through this bundler, from its own address delegated to Simple7702Account, and
 * Circle's paymaster takes the gas in USDC. Any ERC-4337 bundler for EntryPoint 0.8 on the chain
 * will do; the public test deployment names Pimlico's public endpoint, which needs no key. Absent
 * means gas in ETH only. Other wallets pay gas in ETH either way.
 */
export interface GasConfig {
  /** The bundler's JSON-RPC address, e.g. "https://public.pimlico.io/v2/84532/rpc". */
  bundler: string;
}

export interface AppConfig {
  chain: ChainConfig;
  cores: { trusted: TrustedCoreConfig[]; canonical: Address | null };
  deployment: DeploymentFacts | null;
  tokens: TokenConfig[];
  /**
   * The forwarder that runs an undeployed account's setup call. A file that leaves it out gets the
   * chain's Multicall3 from viem/chains (none on the stand's anvil, so null there); the stand writes
   * the one it deploys.
   */
  forwarder: Address | null;
  /** The test account factory; null off the stand. */
  accountFactory: Address | null;
  /**
   * AHandTip beside the canonical Core: anyone tips a Hand's route from their own money. Null where
   * none is deployed, and then the app offers no tip.
   */
  tip: Address | null;
  /** Relay URLs for delivering a Give; none by default. */
  relays: string[];
  /** The site's own origin, e.g. "https://ahand.example". */
  site: string;
  prices: PriceSnapshot;
  defaults: Defaults;
  /** Faucets for this test network's money; none on a real network (and absent means none). */
  faucets?: FaucetConfig[];
  /**
   * Whether a server in front of the site (the view server) writes each page address's link-preview tags.
   * False for a static-only host: every address is /index.html as built, and a chat's preview
   * shows only the site's name. Absent means true. The public test deployment on Vercel says true:
   * a Vercel Function runs the view server for a Hand's address and its card (apps/web/deploy.ts).
   */
  previews?: boolean;
  /**
   * Whether the app tags what it sends with aHand's Builder Code (ERC-8021, `AHAND_BUILDER_CODE`
   * of the SDK): 29 bytes after each transaction's data, read only by Base's indexers. Absent
   * means true. The same in every mode (public, unlisted, hidden), so a tag never tells them apart.
   */
  attribution?: boolean;
  /** Logging in through Privy; absent means none (the local stand has none). */
  privy?: PrivyConfig;
  /**
   * The site keeps itself in the browser: its worker (/sw.js, apps/web/keep) stores the build's
   * files, checked against /build.json, and answers from them when the server does not. Absent
   * means no: a stand's build changes too often to be worth storing on every device that looks at it.
   */
  keep?: boolean;
  /** Handy, the reference agent: a small figure on every screen that opens a chat with it in a corner. Absent means none. */
  handy?: HandyConfig;
  /** Paying gas in USDC for a wallet Privy keeps; absent means gas in ETH only. */
  gas?: GasConfig;
  /**
   * Signals on this chain, for the signed replies a raiser sends and a giver keeps (@ahand/sdk
   * `signReply`). Absent means no Signals here: a reply is not signed, and a giver is told before
   * answering that there is no Down on this network.
   */
  signals?: SignalsConfig;
  /**
   * Guarded Hands (Hands with a mod): a mod in a TEE reads the answers and the
   * raiser sees only its cards until the thank. Absent means none: the app offers no guarded Hand
   * and names none of these sources in its CSP.
   */
  guard?: GuardConfig;
}

/**
 * What a helper's check of a guarded Hand reaches from the browser (@ahand/sdk `checkSealTarget`):
 * the mod's records, read from its ENS name (`ens`) or fixed by the build (`pinned`), the mod
 * itself, and the collateral that verifies its quote. Every source here goes into the CSP's
 * connect-src (csp.ts `guardSourcesOf`), and nothing else of Phala's: the model gateway (ACI) is
 * the mod's to call, never the page's.
 */
export interface GuardConfig {
  /** The mod's ENS name, the one a Hand's description must name: @ahand/sdk `MOD_NAME`, "mod.ahand.eth", and no other. */
  mod: string;
  /**
   * Where that name resolves: the chain (@ahand/sdk `ENS_CHAIN_ID`, Ethereum Sepolia) and its RPCs,
   * read through viem's UniversalResolver. The second is asked when the first fails: one public RPC
   * down for a day would otherwise stop every guarded answer. Absent: this build reads no name for
   * the mod, and `pinned` says its records. A configuration has one of the two, never both.
   */
  ens?: { chainId: number; rpcUrls: string[] };
  /** The mod's records fixed by the build, where it reads no name for the mod (no `ens`). */
  pinned?: GuardPinned;
  /**
   * Ethereum mainnet's RPCs, for a rule that names a person by their ENS name (read with the
   * mod, never instead of it). Absent means no such rule.
   */
  mainnet?: { rpcUrls: string[] };
  /**
   * Where the mod answers, as CSP sources: a Phala Cloud gateway as
   * `https://*.<gateway>.phala.network` (a CVM's address is `<app id>-<port>.<gateway>.phala.network`),
   * an exact https origin, or on a local chain this machine's stand-in over http. The mod's own
   * address comes from ENS (`agent-endpoint[web]`) or from `pinned.endpoint`; one outside these
   * is refused.
   */
  endpoints: string[];
  /**
   * Where `@phala/dcap-qvl` fetches a quote's collateral, tried in order (@ahand/sdk
   * `verifyWithCollateral`): Phala's PCCS, then Intel's PCS when it fails or is slow.
   */
  pccs: string[];
}

/**
 * The mod's records as the build fixes them: what `mod.ahand.eth` would say (@ahand/sdk
 * `ModRecords`), written into the configuration. All three are public: they ship in every page.
 * They are what the build expects, not a proof: the helper's check asks `endpoint` for the mod's
 * quote and passes only when the quote names `jId`, and a Hand's guard must be a clone `factory`
 * made.
 */
export interface GuardPinned {
  /** The guard factory on the Hands' chain: a guarded Hand's guard must be one of its clones. */
  factory: Address;
  /** The mod's exact https origin, one that `endpoints` allows (on a local chain, this machine over http): the quote is asked there. */
  endpoint: string;
  /** The mod's gas address, J_id: the one its quote must name. */
  jId: Address;
}

/** Signals' address, the signed replies' verifying contract, and the token it measures in (a Hand in another token takes no Down). */
export interface SignalsConfig {
  address: Address;
  measure: Address;
}

/**
 * Handy, the reference agent (a server of its own, not part of the app). The app asks it at its own
 * `/api/handy/<call>` for each of HANDY_CALLS, which the site passes on to `origin`'s `/api/<call>`
 * (vercel.json, the Vite proxy), so the page never calls another site. Nothing else of Handy's
 * server is served from the app's site: a page there would run with the app's rights. It sends the kind of screen ("hand", "raise"), never its
 * address, the lens, and the conversation with every link's key cut out (cutKeys). The figure shows
 * whenever this is set; when the server does not answer, the chat says Handy is unavailable.
 */
export interface HandyConfig {
  /** The Handy server's origin, for example https://handy.ahand.in. */
  origin: string;
}

/** What the app asks Handy (HandyChat): a question (`ask`) and a rating of an answer (`rate`). */
export const HANDY_CALLS = ["ask", "rate"] as const;
export type HandyCall = (typeof HANDY_CALLS)[number];

/** Where the app asks Handy one call, on its own site. */
export function handyPath(call: HandyCall): string {
  return `/api/handy/${call}`;
}

/** How often the app polls a chain: its `pollMs`, else its block time but at least a second. */
export function pollMsOf(chain: Pick<ChainConfig, "blockTimeMs" | "pollMs">): number {
  return chain.pollMs ?? Math.max(chain.blockTimeMs, 1_000);
}

/** A test network: local, or one viem marks a testnet (its money is test money). */
export function isTestnet(chain: Pick<ChainConfig, "local" | "testnet">): boolean {
  return chain.testnet || chain.local;
}

/** A configuration as its file writes it: the chain by id with this deployment's fields, the forwarder optional. */
export type AppConfigInput = Omit<AppConfig, "chain" | "forwarder" | "tip"> & { chain: ChainInput; forwarder?: Address | null; tip?: Address | null };
