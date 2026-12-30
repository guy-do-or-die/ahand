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
  /** An OP Stack chain with Ethereum behind it (L1 fee, a finality of its own). */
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
  /**
   * Relays that keep only the first event sent to one key (`infra/short-relay`): a short link's
   * records are given to them before any other relay shows them, and read from them as well as
   * from `relays`, so nobody's events sent to the same key can come before them there. Absent
   * means none, and a short link lives on `relays` alone.
   */
  firstRelays?: string[];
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
  /**
   * Where the app asks for the names of accounts that signed their pass (src/names.ts): an open
   * index of Farcaster, ENS and Basenames that answers a browser without a key. Absent means no
   * names are read and everyone stays "someone".
   */
  names?: NamesConfig;
  /**
   * The open lists a public Hand is offered to once it is raised and its short link made
   * (src/lists.ts): each gets the Hand's own words and link, signed with the Hand's own key for that
   * kind of list, so the raiser is the entry's author. Absent means no Hand is offered anywhere.
   */
  lists?: ListConfig[];
  /**
   * The site runs the notify server at /api/notify (apps/notify): inside a Farcaster client a
   * raiser and a giver can be told of an answer, a reply or a thanks, from a watch their page keeps
   * on `relays`, and every page that sends a wrap or a thanks says so there. Absent means no: a stand or a static host has no such server.
   */
  notify?: boolean;
  /**
   * Numbers leave the page for the site's count server at /api/count (src/count.ts, apps/count):
   * which screen, which step, which error, how fast, and nothing of whom or of which Hand. Absent means no: a
   * stand counts only when it is brought up to (`up --count`), and then nothing leaves this machine.
   */
  count?: boolean;
  /** Handy, the reference agent: a small figure on every screen that opens a chat with it in a corner. Absent means none. */
  handy?: HandyConfig;
  /**
   * The site's Farcaster mini app, by the address Farcaster gives it (https://farcaster.xyz/miniapps/<id>/<name>):
   * that address with a page's path after it opens the page in the mini app, under the account the
   * client is logged in with. The code of an open short link made by a Shake inside a client carries
   * it (screens/shake `MadeView`, in-client.ts), so a camera opens the next person's client and not a
   * browser with nobody in; every other code carries the site's own address. Absent means all do.
   */
  miniApp?: { link: string };
  /**
   * aHand pays the gas of raising a Hand with no reward and of thanking for one, for a wallet Privy
   * keeps, through the site's own server at /api/sponsor (apps/sponsor). The server pays only where its
   * host gives it a key. Absent means no: a stand or a static host has no such server.
   */
  sponsor?: boolean;
  /** Paying gas in USDC for a wallet Privy keeps; absent means gas in ETH only. */
  gas?: GasConfig;
  /**
   * Signals on this chain, for the signed replies a raiser sends and a giver keeps (@ahand/sdk
   * `signReply`). Absent means no Signals here: a reply is not signed, and a giver is told before
   * answering that there is no Down on this network.
   */
  signals?: SignalsConfig;
  /**
   * The names of the funds Signals' owner lists (its donees), by address. Signals keeps addresses
   * alone, so a listed fund named here is shown by its name and any other by its short address. A
   * name lists nothing: what can be paid is read from Signals.
   */
  funds?: FundName[];
  /**
   * The site that reads the other network, when there is one: the test site for the site on Base, and
   * the other way round. A link to a Hand there leads on to it (src/elsewhere.ts). Written by
   * apps/web/deploy.ts, never by hand: each address stands once, in its own network's file.
   */
  elsewhere?: ElsewhereConfig;
  /**
   * The Hands this site does not show, each by its path as its address writes it: `/12` on the
   * site's chain and the main contract, `/84532/12` on another chain, `/0x…/12` on another Core.
   * No screen draws their words. Their page (by number, by link, by short link or QR), /shake,
   * /give and /print say one line, that the site does not show this hand, and the view server
   * draws them the generic card. What moves money stays, drawn without the words: /my/raised,
   * /care, /thank, /tip, /waiting, /down and the passport. The Hand stays on the chain, its links
   * and short links stay where they are, and another copy of the site still opens it. A person
   * adds a number by hand; absent or empty means none.
   */
  notShown?: string[];
}

/**
 * A fund's name, as it calls itself, and its account. `via` is who holds that account when it is not
 * the fund itself: that one receives the money, takes its fee and passes the rest on, and the fund
 * is never named without it.
 */
export interface FundName {
  address: Address;
  name: string;
  via?: string;
  /** What the fund does, in one line a language, by the language's code ("en", "ru"): said under the choice of a fund. */
  about?: Record<string, string>;
}

/** The other site: its network and its address. */
export interface ElsewhereConfig {
  chainId: number;
  /** Its origin, e.g. "https://ahand.example". */
  site: string;
}

/** One open list, by its kind. Its `node` is the origin the page talks to: the CSP names it. */
export type ListConfig = BitsocialListConfig;

/** The kinds of open list the app can offer a Hand to. */
export type ListKind = ListConfig["kind"];

/** A Bitsocial community (src/bitsocial.ts) and the node that takes its posts. */
export interface BitsocialListConfig {
  kind: "bitsocial";
  /** The node's origin: it takes a signed post at `POST /relay`, checks it against Core and passes it on. */
  node: string;
  /** The community's public key, its `12D3KooW…` address. */
  community: string;
  /** The community's name (`ahand.bso`), when it has one: a post to it is signed with the name too. */
  name?: string;
  /** Where a complaint about a Hand in the list goes: a mail address people read. It stands in the community's own description, which its node writes (infra/bitsocial-node); no screen shows it. */
  report?: string;
  /**
   * Who stands first on the route of a Hand found through the list: the raiser's page makes the list
   * a link of its own, passed on once with nothing kept, and names this address in that pass
   * (screens/raise/listed.ts). `name` is how a route here says it. Absent: the list gets the raiser's own link.
   */
  shaker?: ListShaker;
}

/** An address and the name this site shows it under, where the raiser's own first pass names it. */
export interface ListShaker {
  address: Address;
  name: string;
}

/** The index of names: an origin that answers as Web3.bio's `/ns/batch/` does. */
export interface NamesConfig {
  resolver: string;
}

/** Signals' address, the signed replies' verifying contract, and the token it measures in (a Hand in another token takes no Down). */
export interface SignalsConfig {
  address: Address;
  measure: Address;
  /** The block Signals was deployed in, where a search of its past state starts (the 👎 of a person's sheet); 0 when absent. */
  fromBlock?: number;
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
