#!/usr/bin/env bun
/**
 * A guarded Hand (a Hand with a mod) from a clone, on a stand slot whose mod runs in operator mode
 * (`bun infra/stand/mod.ts up --slot N`), or off a stand on a chain the flags name (Base Sepolia):
 *
 *   bun tools/guard.ts raise  --slot N --question "…" --check "…" [--check "…"] [--suggest] [--contact]
 *                             [--fact "What was the dog called?|name|Barsik,Барсик"] [--fact "label|number|12"]
 *                             [--reward 5] [--deadline 3600] [--asker 1] [--no-award]
 *   bun tools/guard.ts give   --slot N --hand ID --text "…" --field h1=Barsik [--field h2=12] [--helper 4] [--via 2]
 *   bun tools/guard.ts cards  --slot N --hand ID
 *   bun tools/guard.ts pick   --slot N --hand ID [--give 0x…, the hash or its start as cards prints it]
 *   bun tools/guard.ts award  --slot N --hand ID [--jump]
 *   bun tools/guard.ts reveal --slot N --hand ID [--wait SECONDS]
 *   bun tools/guard.ts person-on-fork --mainnet URL --name NAME --to INDEX   (a mainnet fork only)
 *
 * Off a stand every command takes, instead of --slot, the chain and where to keep its state:
 *
 *   --rpc URL          the chain's RPC (its chain id is asked of it)
 *   --state DIR        the Hands' state files, R's secret among them: a private folder (set to 0700,
 *                      its files to 0600, also when they were there before)
 *   --key-file FILE    raise, pick: the raiser's key; give: the helper's (a 0x… key alone in the file,
 *                      readable by its owner only). Never on the command line; anvil's public test
 *                      keys are refused off chain 31337.
 *   --endpoint URL     raise, give: the mod's origin (later commands take the one in the Hand's state)
 *   --factory 0x…      the guard factory; default: contracts/deployments/<chain id>-guard.json
 *   --jid 0x…          the mod's J_id as the site pins it; raise refuses a mod that names another,
 *                      give requires it (its check holds the quote to it)
 *   --site URL         where the links point; default: the site configuration of that chain
 *                      (apps/web/src/config/*.json: https://am.ahand.in for Base Sepolia)
 *   --relay URL        repeatable; default: the relays the mod's compose listens on (@ahand/deliver)
 *   --fork             the RPC is an anvil fork on this machine of another chain (Base Sepolia):
 *                      a mod in operator mode passes line 3 there; refused unless the RPC is local
 *
 * Off a stand nothing mines blocks (every send waits for its receipt), no Hand is named (a factory
 * with no name reader, `NAMES()` zero, wants none; one with a reader is named by the mod's spawner),
 * and the helper's check takes the mod's records as the build pins them (@ahand/sdk `pinnedEns`):
 * Core and the token from the factory, the factory, the endpoint and J_id from the flags. Line 3
 * may be "operator" only when the RPC is this machine's and its chain is 31337, or with --fork.
 *
 * A rule may name the person it seeks by ENS name (C5a): `raise --person NAME` reads it on mainnet
 * (MAINNET_RPC, or --mainnet) and seals name, address and holder into the rule; `give --consent
 * INDEX` adds that stand account's signed consent for this answer (or `--consent-sig 0x…` one made on /consent). On a stand the mod reads the same
 * MAINNET_RPC (`MAINNET_RPC=… bun infra/stand/mod.ts up`); `person-on-fork` points a name on an
 * anvil mainnet fork at a stand account, so its key can sign.
 *
 * `raise` checks the mod's quote first (line 3, with the records the helper's check takes: it must
 * pass, or be "operator" on a local chain, and name the K, N and J_id of the mod's /v1/info), then
 * builds the version 2 rule: the question; one to five checks, each one sentence of up to 160
 * characters (`--check`, repeatable, and with `--suggest` the ones the mod's POST /v1/suggest gives,
 * up to five in all); `--contact`, a code check that the answer gives a way to reach someone; and
 * none, one or two hidden facts, `--fact "label|kind|value[,variant…]"`: the raiser's own question
 * (up to 80 characters, public), how code compares (name, number or word) and the hidden value with
 * other spellings. The award at the deadline rests on a hidden fact: with none it is off. The rule
 * passes the mod's own code check and its probe gate (POST /v1/gate, the public rule as it will
 * stand) before anything is sent, so a refusal never strands the reward. Then it describes the Hand
 * with the mod's keys and the public rule, raises it through the asker's guard clone (made first if
 * missing), seals the rule to N and prints the live link and the asker's page. `give` runs the helper's check (lines 1–8, the SDK's `checkSealTarget`),
 * commits the words, seals them to N and waits for K's Held. `cards` opens the cards with R and prints each
 * check's result. `pick` signs the owner's Pick, which the mod relays: by default for the best card
 * with every check met, the hidden facts right and a contact if the rule asks one, or the card
 * --give names. `award` asks the mod to award the earliest such card after the
 * deadline (`--jump` moves a stand's clock there). `reveal` waits for the paid words on R (60 s on a stand,
 * 900 s off one, or --wait) and checks them against Core's thanks.
 *
 * On a stand the keys are its public test accounts. R's secret stays in the state folder (the slot's
 * own on a stand), in the Hand's state file, never on a command line or in this output except
 * inside the asker's page link.
 */
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { mainnet } from "viem/chains";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  isAddressEqual,
  isHex,
  namehash,
  parseAbi,
  zeroAddress,
  concat,
  erc20Abi,
  encodeFunctionData,
  getAddress,
  keccak256,
  stringToHex,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount, privateKeyToAddress, type PrivateKeyAccount } from "viem/accounts";

import { RECOMMENDED_RELAYS, WRAP_BACKDATE, nostrTransport, newChatKey, wrapEnvelope } from "../packages/deliver/src/index.ts";
import type { Card, CardsPlain, CardsBody, Check, GateBody, GuardedGive, HandBody, HiddenSlot, InfoBody, PublicRule, Rule, RulesBody, RulesSealed, Signed, SlotKind, SuggestBody } from "../apps/mod/src/api.ts";
import { SLOT_KINDS } from "../apps/mod/src/api.ts";
import { awardsAs } from "../apps/mod/src/cards.ts";
import { httpAuth, listen, newNostrKey, openPayload, openWrap, sealPayload } from "../apps/mod/src/nostr.ts";
import { checkRule, MAX_CHECK_CHARS, MAX_CHECKS, MAX_LABEL_CHARS, MAX_SLOTS, publicOf } from "../apps/mod/src/rule.ts";
import {
  PICK_TYPES,
  aHandGuardAbi,
  aHandGuardFactoryAbi,
  answerData,
  answerSalt,
  chainNow,
  checkGive,
  checkQuote,
  checkSealTarget,
  COLLATERAL_SOURCES,
  consentTypedData,
  domain as domainOf,
  ENS_MAINNET,
  MAINNET_RPCS,
  mainnetClient,
  readPerson,
  describeGuarded,
  encodeGive,
  encodeGuardedLive,
  fetchHeld,
  fixtureEns,
  getHandFor,
  guardDomain,
  guardedWords,
  isAnswerOf,
  keyOfSeed,
  MOD_SHARE_BPS,
  newSeed,
  openAddress,
  openSigned,
  packAttachments,
  pinnedEns,
  readHand,
  readThank,
  signGive,
  signGiveWithKey,
  slotValue,
  toAddress,
  type Call,
  type CheckLine,
  type Eip712Domain,
  type Give,
  type GuardEns,
  type LinkOptions,
  type ModRecords,
  type QuoteCheck,
  type SealCheck,
  verifyWithCollateral,
} from "../packages/sdk/src/index.ts";
import { standHandNameReaderAbi } from "../packages/sdk/src/abi-guard.ts";
import { ANVIL_KEYS } from "../packages/sdk/tests/helpers/anvil.ts";
import { pathsOf } from "../infra/stand/ports.ts";
import { check, flagValue, raisedIn, standFrom, World } from "../infra/stand/seed.ts";

export const GUARD_USAGE = `bun tools/guard.ts raise|give|cards|pick|award|reveal --slot N … | --rpc URL --state DIR … (see the head of tools/guard.ts)`;

const REPO = join(import.meta.dir, "..");
const say = (line: string) => console.log(line);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every value of a repeatable flag. */
function flagValues(argv: string[], name: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === name && argv[i + 1] !== undefined) out.push(argv[++i]);
  return out;
}

/** The mod as a command sees it: on a stand what `bun infra/stand/mod.ts up` leaves in the slot's folder, off one what the flags say. */
interface ModFile {
  /** Where the mod answers; off a stand absent until --endpoint or the Hand's state names it. */
  url?: string;
  factory: Address;
  usdc: Address;
  /** J_id: the stand mod's own, or off a stand the pinned one (--jid), if given. */
  jid?: Address;
  /** The stand's Hand-name reader, the guard's `names`: award pays only while it says K for the Hand. */
  names: Address;
}

/** What `raise` keeps for the later commands: in the state folder, never in the repository. */
interface HandState {
  handId: string;
  chainId: number;
  guard: Address;
  /** The raiser: the clone's owner, who signs the Pick. */
  owner: Address;
  /** On a stand: the test account that raised it. */
  asker?: number;
  /** The mod that accepted the rule. */
  endpoint: string;
  address: string;
  rSecret: string;
  rPub: Hex;
  k: Address;
  n: Hex;
  deadline: number;
  raisedAt: number;
  /** C5a: the ENS name the rule names, if any. */
  person?: string;
}

/** Who signs: a stand's test account (by index) or the key file's account. */
interface Signer {
  account: PrivateKeyAccount;
  index?: number;
}

/**
 * Where a command runs. A stand: anvil, its slot's mod.json, its test accounts, a block mined after
 * each send. Off a stand: a chain named by --rpc, a raiser's or helper's key from --key-file, the
 * mod's records pinned by the flags, and receipts waited for.
 */
export interface Net {
  chainId: number;
  client: PublicClient;
  core: Address;
  domain: Eip712Domain;
  options: LinkOptions;
  site: string;
  getHand: ReturnType<typeof getHandFor>;
  relays: string[];
  mod: ModFile;
  /** Where the mod's records come from for the helper's check: the stand's fixture, or the flags (pinned). */
  ens(jId: Address | undefined, endpoint: string): GuardEns;
  /** A local chain (31337 on this machine, or a fork named by --fork): a mod in operator mode passes line 3 as "operator". */
  local: boolean;
  stateDir: string;
  /** A stand's World: its test accounts, its clock, its shakes. Absent off a stand. */
  world?: World;
  signer(argv: string[], role: "--asker" | "--helper", fallback: number): Signer;
  send(from: Signer, call: Call): Promise<TransactionReceipt>;
  /** The receipt of a transaction someone else sent (J_id's relay): on a stand a block is mined first. */
  receipt(hash: Hex): Promise<TransactionReceipt>;
  now(): Promise<{ number: bigint; timestamp: number }>;
}

const isLocalUrl = (url: string) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?\/?$/.test(url);

/**
 * Whether a mod in operator mode (no quote) may pass line 3 off a stand: only on this machine's own
 * chain, 31337 behind a local RPC, or a fork of another chain that --fork names as such. A localhost
 * RPC alone proves nothing: it may forward to a public chain.
 */
export function operatorAllowed(rpc: string, chainId: number, fork: boolean): boolean {
  return isLocalUrl(rpc) && (chainId === 31337 || fork);
}

/* ------------------------------------------------------------------ stand */

function standNet(slot: number): Net {
  const world = new World(standFrom(["--slot", String(slot)]));
  check(world.stand.relay, "the slot has no relay");
  const file = join(pathsOf(slot).dir, "mod.json");
  const mod: ModFile | undefined = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as ModFile) : undefined;
  return {
    chainId: world.stand.chainId,
    client: world.client,
    core: world.core,
    domain: world.domain,
    options: world.options,
    site: world.site,
    getHand: world.getHand,
    relays: [world.stand.relay],
    get mod(): ModFile {
      if (!mod) throw new Error(`no mod on slot ${slot}: run bun infra/stand/mod.ts up --slot ${slot}`);
      return mod;
    },
    ens: (_jId, endpoint) => fixtureEns({ core: world.core, token: mod!.usdc, jId: mod!.jid, endpoint, factory: mod!.factory, factoryChain: world.stand.chainId }),
    local: true,
    stateDir: pathsOf(slot).dir,
    world,
    signer: (argv, role, fallback) => {
      const index = Number(flagValue(argv, role) ?? String(fallback));
      return { account: world.account(index), index };
    },
    send: (from, call) => world.send(from.index!, call),
    receipt: async (hash) => {
      await world.test.mine({ blocks: 1 }).catch(() => undefined);
      return world.client.waitForTransactionReceipt({ hash, pollingInterval: 200 });
    },
    now: () => world.now(),
  };
}

/* ------------------------------------------------------------------ off a stand */

/**
 * The key in `file`: a 0x-prefixed (or bare) 32-byte hex key and nothing else. Anvil's public test
 * keys are refused off chain 31337: on a public chain anything they hold is taken at once.
 */
export function keyFromFile(file: string, chainId: number): Hex {
  check(existsSync(file), `--key-file ${file}: no such file`);
  const text = readFileSync(file, "utf8").trim();
  const key = (text.startsWith("0x") ? text : `0x${text}`) as Hex;
  check(isHex(key) && key.length === 66, `--key-file ${file}: one 32-byte hex key and nothing else`);
  if (chainId !== 31337 && ANVIL_KEYS.some((known) => known.toLowerCase() === key.toLowerCase())) {
    throw new Error(`--key-file ${file} holds one of anvil's public test keys: refused on chain ${chainId}, where anyone can spend from it`);
  }
  if ((statSync(file).mode & 0o077) !== 0) throw new Error(`--key-file ${file} can be read by others: refused, chmod 600 it`);
  return key;
}

/** The guard factory's record for a chain: contracts/deployments/<chainId>-guard.json, if there is one. */
export function factoryRecordOf(chainId: number, repo: string = REPO): Address | undefined {
  const file = join(repo, "contracts/deployments", `${chainId}-guard.json`);
  if (!existsSync(file)) return undefined;
  return getAddress(JSON.parse(readFileSync(file, "utf8")).factory);
}

/** The site configuration of a chain (apps/web/src/config/*.json): where its links point and its canonical Core. */
export function siteOf(chainId: number, repo: string = REPO): { site: string; canonical: Address } | undefined {
  const dir = join(repo, "apps/web/src/config");
  for (const name of readdirSync(dir).filter((n) => n.endsWith(".json") && !n.includes("example"))) {
    const json = JSON.parse(readFileSync(join(dir, name), "utf8"));
    if (json?.chain?.id === chainId && typeof json.site === "string" && json.cores?.canonical) return { site: json.site, canonical: getAddress(json.cores.canonical) };
  }
  return undefined;
}

async function offNet(argv: string[]): Promise<Net> {
  const rpc = flagValue(argv, "--rpc")!;
  check(/^https?:\/\//.test(rpc), "--rpc must be an http(s) URL");
  const fork = argv.includes("--fork");
  check(!fork || isLocalUrl(rpc), "--fork names a fork on this machine: the RPC must be 127.0.0.1, localhost or [::1]");
  check(!argv.includes("--key"), "no key on the command line: put it alone in a file and pass --key-file FILE");
  const stateDir = flagValue(argv, "--state");
  check(stateDir, "--state DIR is required off a stand: R's secret is kept there");
  const probe = createPublicClient({ transport: http(rpc) });
  const chainId = await probe.getChainId();
  const chain = defineChain({ id: chainId, name: `chain ${chainId}`, nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: [rpc] } } });
  const client = createPublicClient({ chain, transport: http(rpc), pollingInterval: 1_000 }) as PublicClient;
  const factoryFlag = flagValue(argv, "--factory");
  const factory = factoryFlag ? getAddress(factoryFlag) : factoryRecordOf(chainId);
  check(factory, `no guard factory: pass --factory 0x… (contracts/deployments/${chainId}-guard.json does not exist)`);
  const code = await client.getCode({ address: factory });
  check(code && code !== "0x", `no guard factory at ${factory} on chain ${chainId}`);
  const read = <T>(functionName: string) => client.readContract({ address: factory, abi: aHandGuardFactoryAbi, functionName: functionName as never }) as Promise<T>;
  const [core, usdc, names] = await Promise.all([read<Address>("CORE"), read<Address>("USDC"), read<Address>("NAMES")]);
  const site = siteOf(chainId);
  const siteFlag = flagValue(argv, "--site");
  check(siteFlag || site, `--site URL is required: no site configuration names chain ${chainId}`);
  const jidFlag = flagValue(argv, "--jid");
  const endpoint = flagValue(argv, "--endpoint");
  const relays = flagValues(argv, "--relay");
  const local = operatorAllowed(rpc, chainId, fork);
  const wallets = new Map<Address, ReturnType<typeof createWalletClient>>();
  return {
    chainId,
    client,
    core,
    domain: domainOf(chainId, core),
    // Links as the site writes them: its chain and its canonical Core left out.
    options: { canonicalCore: site?.canonical ?? core, siteChain: chainId },
    site: (siteFlag ?? site!.site).replace(/\/+$/, ""),
    getHand: getHandFor({ [chainId]: client }, [{ chainId, core }]),
    relays: relays.length > 0 ? relays : RECOMMENDED_RELAYS.map((relay) => relay.url),
    mod: { ...(endpoint ? { url: endpoint.replace(/\/+$/, "") } : {}), factory, usdc, names, ...(jidFlag ? { jid: getAddress(jidFlag) } : {}) },
    ens: (jId, url) => pinnedEns({ core, token: usdc, jId, endpoint: url, factory, factoryChain: chainId }),
    local,
    stateDir,
    signer: (_argv, role) => {
      const file = flagValue(argv, "--key-file");
      check(file, `--key-file FILE is required: the ${role === "--asker" ? "raiser" : "helper"}'s key`);
      return { account: privateKeyToAccount(keyFromFile(file, chainId)) };
    },
    send: async (from, call) => {
      let wallet = wallets.get(from.account.address);
      if (!wallet) wallets.set(from.account.address, (wallet = createWalletClient({ account: from.account, chain, transport: http(rpc) })));
      // A refusal shows here, before anything is sent: the estimate runs the call.
      const gas = await client.estimateGas({ account: from.account.address, to: call.to, data: call.data, value: call.value });
      const hash = await wallet.sendTransaction({ account: from.account, chain, to: call.to, data: call.data, value: call.value, gas: (gas * 13n) / 10n });
      const receipt = await client.waitForTransactionReceipt({ hash, timeout: 180_000 });
      if (receipt.status !== "success") throw new Error(`transaction ${hash} was mined and reverted`);
      return receipt;
    },
    receipt: (hash) => client.waitForTransactionReceipt({ hash, timeout: 180_000 }),
    now: () => chainNow(client),
  };
}

/* ------------------------------------------------------------------ state */

const stateFile = (net: Net, handId: string) => join(net.stateDir, `guard-${net.chainId}-${handId}.json`);

/** Writes `text` to `dir/name` for this user alone: the folder 0700 and the file 0600, also when either was there before. */
export function writePrivate(dir: string, name: string, text: string): void {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const file = join(dir, name);
  writeFileSync(file, text, { mode: 0o600 });
  chmodSync(file, 0o600);
}

function stateOf(net: Net, argv: string[]): HandState {
  const handId = flagValue(argv, "--hand");
  if (!handId) throw new Error("--hand ID is required");
  const file = stateFile(net, handId);
  if (!existsSync(file)) throw new Error(`no state for Hand ${handId} of chain ${net.chainId} in ${net.stateDir}: it was not raised by this tool`);
  return JSON.parse(readFileSync(file, "utf8")) as HandState;
}

function encodeCall(abi: readonly unknown[], functionName: string, args: unknown[]): Hex {
  return encodeFunctionData({ abi: abi as Abi, functionName, args });
}

const post = (body: unknown): RequestInit => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** A body the mod signed; K is the Hand's (`terms.mod`), or for /v1/info the body's own. */
async function signedCall<T>(url: string, k: Address | "own", init?: RequestInit): Promise<T> {
  const answer = await fetch(url, init);
  if (!answer.ok) throw new Error(`${url}: ${answer.status} ${await answer.text()}`);
  const signed = (await answer.json()) as Signed<T>;
  const own = k === "own" ? (JSON.parse(signed.body) as { k: Address }).k : k;
  const body = await openSigned<T>(signed, own);
  if (!body) throw new Error(`${url}: the body is not K's`);
  return body;
}

function printLines(lines: CheckLine[]): void {
  for (const line of lines) {
    const facts = Object.entries(line.facts).map(([key, value]) => `${key}=${value}`).join(" ");
    say(`  ${line.n}. ${line.name.padEnd(8)} ${line.state.padEnd(8)}${line.why ? ` ${line.why}` : ""}${line.at ? ` @${line.at.chain}:${line.at.block}` : ""}${facts ? `  ${facts}` : ""}`);
  }
}

/**
 * Line 3's signature check, as the helper's app runs it (apps/web screens/give/seal.ts): the quote's
 * chain to Intel's root and its TCB status, by @phala/dcap-qvl with collateral from Phala's PCCS,
 * or Intel's PCS when that fails or is slow, as the site configurations name them (@ahand/sdk
 * `COLLATERAL_SOURCES`).
 */
async function verifyQuote(quote: Uint8Array): Promise<{ status: string }> {
  const qvl = await import("@phala/dcap-qvl");
  const verified = await verifyWithCollateral(qvl, quote, COLLATERAL_SOURCES);
  if (!verified.report.asTd10()) throw new Error("not a TDX TD report");
  return { status: verified.status };
}

/**
 * Why a raise must not go to this mod, or undefined: its quote passes (operator mode only on a
 * local chain) and names the K, N and J_id its signed /v1/info gave, which the Hand will name.
 */
export function quoteRefusal(quote: QuoteCheck, info: { k: Address; n: Hex; jId: Address }, local: boolean): string | undefined {
  if (quote.state === "fail") return `its quote fails (${quote.why ?? "?"})`;
  if (quote.state === "operator" && !local) return "it runs in operator mode, with no quote, and this chain is not a local one";
  if (!isAddressEqual(quote.k, info.k) || quote.n.toLowerCase() !== info.n.toLowerCase() || !isAddressEqual(quote.jId, info.jId)) return "its quote names other keys than its /v1/info";
  return undefined;
}

/** The helper's check of a live link (lines 1–8), as a helper's app runs it. */
async function helperCheck(net: Net, address: string, jId: Address | undefined, endpoint: string): Promise<{ opened: Awaited<ReturnType<typeof openAddress>>; checked: SealCheck }> {
  const opened = await openAddress(address, net.getHand, net.options);
  const checked = await checkSealTarget({
    opened,
    base: net.client,
    ens: net.ens(jId, endpoint),
    quote: (url, records: ModRecords) => checkQuote({ endpoint: url, ens: records, verify: verifyQuote }),
    stand: net.local,
  });
  return { opened, checked };
}

/* ------------------------------------------------------------------ raise */

/**
 * `--fact "label|kind|value[,variant…]"`: the raiser's own question (public, up to 80 characters),
 * how code compares the helper's reply (name, number or word), the hidden value and other spellings.
 */
export function factOf(text: string, id: "h1" | "h2"): HiddenSlot {
  const parts = text.split("|").map((part) => part.trim());
  check(parts.length === 3, `--fact "${text}": label|kind|value[,variant…], the label the raiser's own question`);
  const [label, kind, values] = parts as [string, string, string];
  check(label !== "" && Array.from(label).length <= MAX_LABEL_CHARS, `--fact "${text}": a label of up to ${MAX_LABEL_CHARS} characters`);
  check((SLOT_KINDS as readonly string[]).includes(kind), `--fact "${label}": the kind is one of ${SLOT_KINDS.join(", ")}`);
  const [value, ...variants] = values.split(",").map((v) => slotValue(v)).filter(Boolean);
  check(value && [value, ...variants].every((v) => Array.from(v).length <= 32), `--fact "${label}": one value of up to 32 characters, and other spellings after commas`);
  return { id, label, kind: kind as SlotKind, value, variants };
}

/** What each refusal of a rule says, by its code. */
const REFUSED: Record<string, string> = {
  instruction: "addresses the mod or its model",
  "hidden-in": "carries a hidden value or one of its spellings, and would be public",
  "check-reveals": "would tell what an answer says, not whether it helps",
  "fact-probe": "asks what the raiser cannot already know, so it is no control question",
};

/** A rule's refusal (rule.ts, POST /v1/gate, POST /v1/rules) in words, naming the item and its text. */
export function refusalOf(rule: Pick<Rule, "question" | "checks" | "slots">, error: string, reason?: string): string {
  if (error === "rule-shape") return `rule-shape: 1 to ${MAX_CHECKS} checks of one line and up to ${MAX_CHECK_CHARS} characters each, none twice; up to ${MAX_SLOTS} hidden facts`;
  if (error === "award-needs-fact") return "award-needs-fact: the award at the deadline rests on a hidden fact: add a --fact, or --no-award";
  if (error === "gate-unavailable") return "gate-unavailable: the mod's gate did not answer: nothing was raised, try again";
  const [code, item] = error.split(":") as [string, string | undefined];
  // The gate's reason is the model's line: printed as one line, nothing else from it.
  const why = reason ? ` (${reason.replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 200)})` : "";
  if (error === "few-checks") return `few-checks: the mod needs at least two checks it can run${why}`;
  const text = item === "question" ? rule.question : rule.checks.find((c) => c.id === item)?.text ?? rule.slots.find((s) => s.id === item)?.label;
  return `${error}: ${item ?? "?"}${text === undefined ? "" : ` ${JSON.stringify(text)}`} ${REFUSED[code] ?? "is refused"}${why}`;
}

/** The checks POST /v1/suggest gives for a question: signed by the mod's K, or why there are none. */
async function suggestedChecks(url: string, k: Address, question: string): Promise<string[]> {
  const answer = await fetch(`${url}/v1/suggest`, post({ question }));
  if (!answer.ok) {
    const error = ((await answer.json().catch(() => ({}))) as { error?: string }).error ?? String(answer.status);
    throw new Error(`--suggest: the mod gave no checks (${error}${error === "no-model" ? ": it runs without a model, write them with --check" : ""}): nothing raised`);
  }
  const body = await openSigned<SuggestBody>((await answer.json()) as Signed<SuggestBody>, k);
  if (!body || !Array.isArray(body.checks)) throw new Error("--suggest: the body is not K's: nothing raised");
  return body.checks.filter((c): c is string => typeof c === "string");
}

/** The rule's checks: the --check ones, then with --suggest the mod's, up to five, none twice. */
export function checksOf(own: string[], suggested: string[]): Check[] {
  const seen = new Set<string>();
  const texts: string[] = [];
  for (const text of [...own.map((t) => t.trim()), ...suggested.map((t) => t.trim())]) {
    const key = text.toLowerCase().replace(/\s+/g, " ");
    if (text === "" || seen.has(key)) continue;
    seen.add(key);
    texts.push(text);
  }
  return texts.slice(0, Math.max(own.length, MAX_CHECKS)).map((text, i) => ({ id: `c${i + 1}` as Check["id"], text }));
}

async function raise(net: Net, argv: string[]): Promise<void> {
  const mod = net.mod;
  check(mod.url, "--endpoint URL is required: the mod the rule is sent to");
  const info = await signedCall<InfoBody>(`${mod.url}/v1/info`, "own");
  if (mod.jid && !isAddressEqual(mod.jid, info.jId)) throw new Error(`the mod at ${mod.url} names J_id ${info.jId}, not ${mod.jid}: nothing raised`);
  // Line 3 before anything is sent, with the records the helper's check takes: any server can sign
  // a /v1/info naming the pinned J_id with keys of its own, so the quote must pass and name these K and N.
  const records = await net.ens(mod.jid ?? info.jId, mod.url).mod(net.chainId);
  let quote: QuoteCheck;
  try {
    quote = await checkQuote({ endpoint: mod.url, ens: records, verify: verifyQuote });
  } catch (error) {
    throw new Error(`the mod at ${mod.url} gave no quote (${error instanceof Error ? error.message : String(error)}): nothing raised`);
  }
  const refused = quoteRefusal(quote, info, net.local);
  if (refused) throw new Error(`the mod at ${mod.url}: ${refused}: nothing raised`);
  const owner = net.signer(argv, "--asker", 1);
  const question = flagValue(argv, "--question");
  check(question, "--question is required");
  const facts = flagValues(argv, "--fact");
  check(facts.length <= MAX_SLOTS, `up to ${MAX_SLOTS} --fact "label|kind|value[,variant…]"`);
  const slots = facts.map((fact, i) => factOf(fact, i === 0 ? "h1" : "h2"));
  const own = flagValues(argv, "--check");
  for (const text of own) check(Array.from(text.trim()).length <= MAX_CHECK_CHARS && !/[\r\n\t]/.test(text), `--check ${JSON.stringify(text)}: one line of up to ${MAX_CHECK_CHARS} characters`);
  const suggest = argv.includes("--suggest");
  check(own.length > 0 || suggest, `one to ${MAX_CHECKS} --check "…" (or --suggest, the mod's)`);
  const suggested = suggest ? await suggestedChecks(mod.url, info.k, question) : [];
  for (const text of suggested) say(`suggested: ${text}`);
  const checks = checksOf(own, suggested);
  // The award at the deadline rests on code, a hidden fact found right: with none, the raiser picks.
  const autoAward = !argv.includes("--no-award") && slots.length > 0;
  if (slots.length === 0 && !argv.includes("--no-award")) say("no hidden fact: no award at the deadline, the raiser picks");
  const reward = BigInt(Math.round(Number(flagValue(argv, "--reward") ?? "5") * 1e6));
  const deadlineIn = Number(flagValue(argv, "--deadline") ?? "3600");
  // The factory's name reader: zero means Hands have no names, and nothing names this one.
  const names = (await net.client.readContract({ address: mod.factory, abi: aHandGuardFactoryAbi, functionName: "NAMES" })) as Address;
  if (names !== zeroAddress && !net.world) say(`warning: the factory reads Hand names at ${names}; this tool names none off a stand, and an award pays only for a named Hand`);

  // Money before anything is sent: the reward in the token, and gas.
  const [balance, gasMoney] = await Promise.all([
    net.client.readContract({ address: mod.usdc, abi: erc20Abi, functionName: "balanceOf", args: [owner.account.address] }),
    net.client.getBalance({ address: owner.account.address }),
  ]);
  check(balance >= reward, `${owner.account.address} holds ${Number(balance) / 1e6} USDC, short of the reward ${Number(reward) / 1e6}`);
  check(gasMoney > 0n, `${owner.account.address} has no ETH for gas on chain ${net.chainId}`);

  // The guard clone's address, one per owner; it is made below, after the gate.
  const guard = (await net.client.readContract({ address: mod.factory, abi: aHandGuardFactoryAbi, functionName: "guardOf", args: [owner.account.address] })) as Address;

  const r = newNostrKey();
  const now = await net.now();
  const deadline = now.timestamp + deadlineIn;
  const expiry = deadline + 7 * 3600;
  // C5a: the person the rule seeks, read on mainnet now (the first read), sealed with the rule.
  const personName = flagValue(argv, "--person");
  let person: Rule["person"];
  if (personName) {
    const read = await readPerson(mainnetClient([mainnetOf(argv)]), personName);
    check(read.addr !== zeroAddress, `${personName} has no address on mainnet`);
    person = { name: read.name, addr: read.addr, holder: read.holder, block: read.block };
    say(`person ${read.name} → ${read.addr}, holder ${read.holder}, mainnet block ${read.block}, expires ${new Date(read.expiry * 1000).toISOString().slice(0, 10)}`);
  }
  const rule: Rule = {
    v: 2,
    question,
    checks,
    ...(argv.includes("--contact") ? { contact: true } : {}),
    slots,
    reveal: r.pub,
    deadline,
    autoAward,
    ...(person ? { person } : {}),
  };
  // The mod's own code check, then its probe gate on the public rule exactly as it will stand, before
  // anything is raised: a refusal at POST /v1/rules would come after the money is in.
  const ruled = checkRule(rule);
  if (!ruled.ok) throw new Error(`the rule is refused: ${refusalOf(rule, ruled.error)}: nothing raised`);
  for (const warning of ruled.warnings) say(`warning: ${warning}`);
  const publicRule: PublicRule = publicOf(rule);
  const gated = await signedCall<GateBody>(`${mod.url}/v1/gate`, info.k, post({ rule: JSON.stringify(publicRule) }));
  if (!gated.ok) throw new Error(`the mod's gate refused the rule: ${refusalOf(rule, gated.error, gated.reason)}: nothing raised`);
  say(`rule: ${checks.length} check${checks.length === 1 ? "" : "s"}, contact ${rule.contact ? "asked" : "not asked"}, ${slots.length} hidden fact${slots.length === 1 ? "" : "s"}; gate passed (${gated.gate})`);
  for (const c of checks) say(`  ${c.id}  ${c.text}`);
  for (const slot of slots) say(`  ${slot.id}  ${slot.label} (${slot.kind}, hidden)`);

  // The guard clone: made once per owner.
  const code = await net.client.getCode({ address: guard });
  if (!code || code === "0x") {
    await net.send(owner, { to: mod.factory, data: encodeCall(aHandGuardFactoryAbi, "create", [owner.account.address]) });
    say(`guard clone ${guard} made for ${owner.account.address}`);
  }
  const ruleText = JSON.stringify(rule);
  const ruleSalt = answerSalt();
  const ruleHash = keccak256(concat([ruleSalt, stringToHex(ruleText)]));
  const described = describeGuarded({ title: question, guard, k: info.k, inbox: info.n, reveal: r.pub, ruleHash, rulePublicText: JSON.stringify(publicRule), author: owner.account.address });

  const seed = newSeed();
  const rootKey = privateKeyToAddress(keyOfSeed(seed));
  const allowance = await net.client.readContract({ address: mod.usdc, abi: erc20Abi, functionName: "allowance", args: [owner.account.address, guard] });
  if (allowance < reward) await net.send(owner, { to: mod.usdc, data: encodeCall(erc20Abi, "approve", [guard, reward]) });
  const receipt = await net.send(owner, {
    to: guard,
    data: encodeCall(aHandGuardAbi, "raise", [
      { token: mod.usdc, reward, expiry, rootKey, payoutGasK: 250, minClaimBps: 8000, dataHash: described.dataHash },
      { mod: info.k, deadline, autoAward: rule.autoAward, ruleHash },
    ]),
  });
  const handId = raisedIn(receipt, net.core);
  // The stand's stand-in for the Hand's ENS name, as infra/stand/mod.ts names its own: account 0 points this Hand
  // at K until its expiry. Without it award reverts NameGone. A factory with no reader wants no name.
  if (names !== zeroAddress && net.world) await net.world.send(0, { to: names, data: encodeCall(standHandNameReaderAbi, "name", [handId, info.k, BigInt(expiry)]) });

  const sealed: RulesSealed = { rule: ruleText, ruleSalt, statements: described.statements };
  const accepted = await signedCall<RulesBody>(`${mod.url}/v1/rules`, info.k, post({ chainId: net.chainId, handId: handId.toString(), from: r.pub, sealed: sealPayload(r.secret, info.n, sealed) }));
  if (!accepted.ok) throw new Error(`the mod refused the rule after the raise: ${refusalOf(rule, accepted.error, accepted.reason)}`);

  const { hand } = await readHand(net.client, net.core, handId);
  const publicPart = packAttachments(described.publicPart);
  // The link helpers get is the root link passed on once to the mod's J_id, the one the quote named,
  // keeping its share: Core pays it at the thank, and only then.
  const link = await encodeGuardedLive({ domain: net.domain, hand, seed, jId: info.jId }, { ...net.options, publicPart });
  const address = toAddress({ site: net.site, link, shape: "described", publicPart: described.publicPart }, net.options);

  const state: HandState = {
    handId: handId.toString(),
    chainId: net.chainId,
    guard,
    owner: owner.account.address,
    ...(owner.index === undefined ? {} : { asker: owner.index }),
    endpoint: mod.url,
    address,
    rSecret: r.secret,
    rPub: r.pub,
    k: info.k,
    n: info.n,
    deadline,
    raisedAt: now.timestamp,
    ...(person ? { person: person.name } : {}),
  };
  writePrivate(net.stateDir, basename(stateFile(net, state.handId)), JSON.stringify(state, null, 2));
  say(`Hand ${handId} raised by guard ${guard} for ${owner.account.address}; rule accepted by K ${info.k}`);
  say(`deadline ${new Date(deadline * 1000).toISOString()}, reward ${Number(reward) / 1e6} USD, auto-award ${rule.autoAward}; gate ${accepted.gate}`);
  say(`live link:   ${address}`);
  say(`             passed on once to the mod's J_id ${info.jId}, which keeps ${MOD_SHARE_BPS / 100}% of the reward if the Hand is thanked`);
  say(`asker page:  ${raiserPage(net.site, net.chainId, handId, mod.url, r.secret)}`);
  if (!net.world) {
    // What a helper's app will see of this link, with the records the flags pin.
    const { checked } = await helperCheck(net, address, mod.jid ?? info.jId, mod.url);
    say(`helper's check of the live link${mod.jid ? "" : ` (J_id ${info.jId} as the mod itself says: pass --jid to pin it)`}:`);
    printLines(checked.lines);
    if (!checked.ok) say("warning: a helper's check stops on this link: nothing can be answered until it passes");
  }
}

/** The raiser's page: the Hand's status, cards and reveal; R after `#`, never sent to a server. */
export function raiserPage(site: string, chainId: number, handId: bigint | string, endpoint: string, rSecret: string): string {
  return `${site.replace(/\/$/, "")}/g/${chainId}/${handId}?j=${encodeURIComponent(endpoint)}#r=${rSecret.replace(/^0x/, "")}`;
}

/* ------------------------------------------------------------------- give */

async function give(net: Net, argv: string[]): Promise<void> {
  const mod = net.mod;
  const helper = net.signer(argv, "--helper", 4);
  const text = flagValue(argv, "--text") ?? "";
  const fields = Object.fromEntries(flagValues(argv, "--field").map((field) => {
    const [slotId, value] = field.split("=", 2);
    return [slotId, slotValue(value ?? "")];
  }));
  // A helper answers a link; on a stand the tool may take it from the Hand's state.
  let address = flagValue(argv, "--link") ?? (flagValue(argv, "--hand") ? stateOf(net, argv).address : undefined);
  check(address, "--link ADDRESS (or --hand ID of a Hand raised here) is required");
  const via = flagValue(argv, "--via");
  if (via) {
    check(net.world, "--via passes the link through a stand account: on a stand only");
    address = (await net.world.shake(address, { payee: net.world.address(Number(via)), marginBps: 1000 })).address;
  }
  // Lines 1–8, as the helper's app runs them: on a stand the stand's own records, off one the pinned ones.
  check(mod.url, "--endpoint URL is required: the mod's origin, as the site pins it");
  if (!net.world) check(mod.jid, "--jid 0x… is required: the J_id the mod's quote must name, as the site pins it");
  const { opened, checked } = await helperCheck(net, address, mod.jid, mod.url);
  say("check before sealing:");
  printLines(checked.lines);
  if (!checked.ok || !checked.target) throw new Error("not checked, not sent");
  const target = checked.target;
  // What the helper reads before answering: the raiser's checks and control questions, public.
  say("the rule, as the helper reads it:");
  for (const c of target.rule.checks) say(`  ${c.id}  ${c.text}`);
  if (target.rule.contact) say("  contact: a way to reach someone, found by code");
  for (const slot of target.rule.slots) say(`  ${slot.id}  ${slot.label} (${slot.kind})`);
  for (const slot of target.rule.slots) check(fields[slot.id], `--field ${slot.id}=value is required: ${JSON.stringify(slot.label)}`);

  const account = helper.account;
  const words = guardedWords(text, fields);
  const answer = answerData(words);
  const giveData: Give = { signer: account.address, payee: account.address, claimBps: opened.end.claimBps, routeHash: opened.end.routeHash, dataHash: answer.dataHash };
  const keySig = await signGiveWithKey(opened.linkKey!, opened.domain, opened.hand, giveData);
  const giverSig = await signGive(account, "key", opened.domain, opened.hand, giveData);
  const signedGive = { give: giveData, keySig, giverSig };
  const giveHash = await checkGive(opened.domain, opened.hand, opened.signedShakes, signedGive);
  const link = await encodeGive({ domain: opened.domain, hand: opened.hand, signedShakes: opened.signedShakes, signedGive }, net.options);
  const giveLink = toAddress({ site: net.site, link, shape: "bare" }, net.options);

  const chat = newChatKey();
  // C5a: the named person's consent for this answer, signed by a stand account standing for them.
  const consentBy = flagValue(argv, "--consent");
  const pasted = flagValue(argv, "--consent-sig") as Hex | undefined;
  if (consentBy !== undefined) check(net.world, "--consent signs with a stand account: on a stand only (--consent-sig takes one made on /consent)");
  const consent = pasted
    ? { sig: pasted }
    : consentBy === undefined
      ? undefined
      : { sig: await net.world!.account(Number(consentBy)).signTypedData(consentTypedData({ name: flagValue(argv, "--consent-name") ?? stateOf(net, argv).person ?? "", chainId: target.chainId, core: target.core, handId: target.handId, signer: account.address })) };
  const envelope: GuardedGive = { v: 1, kind: "give", hand: { chainId: target.chainId, core: target.core, handId: target.handId.toString() }, giveLink, text, fields, salt: answer.salt, replyTo: chat.pub, ...(consent ? { consent } : {}) };
  const { wrap } = wrapEnvelope(target.inbox, envelope, chat.secret);
  const answers = await nostrTransport(net.relays).publish(wrap);
  check(answers.some((a) => a.ok), "every relay refused the answer");
  say(`sealed to N ${target.inbox.slice(0, 12)}…, giveHash ${giveHash}`);
  for (let i = 0; i < (net.world ? 100 : 450); i++) {
    const held = await fetchHeld(target, giveHash).catch(() => undefined);
    if (held) {
      say(`  8. seal     pass     Held by K, seq ${held.held.seq}, block ${held.held.baseBlock}`);
      return;
    }
    await sleep(200);
  }
  throw new Error("no Held from the mod: the outbox would send again");
}

/* ------------------------------------------------------------------- pick */

async function cardsOf(state: HandState): Promise<CardsPlain> {
  // Only R may ask for the cards: a NIP-98 header signed by R for this URL.
  const url = `${state.endpoint}/v1/hands/${state.chainId}/${state.handId}/cards`;
  const body = await signedCall<CardsBody>(url, state.k, { headers: { authorization: httpAuth(state.rSecret, url) } });
  check(body.chainId === state.chainId && body.handId === state.handId, "cards for another Hand");
  return openPayload<CardsPlain>(state.rSecret, state.n, body.sealed);
}

/** The asker's cards, opened with R, without picking. */
async function cards(net: Net, argv: string[]): Promise<void> {
  await showCards(stateOf(net, argv));
}

/**
 * One card as a line: its verdict, on a checked card how many checks were met and each check's
 * result by id, the contact and the hidden facts when the rule has them, who speaks, then the
 * counters; "every check met" marks the card the award and the default Pick take.
 */
export function cardLine(card: Card): string {
  const parts = [`card ${card.giveHash.slice(0, 12)}…`, card.verdict];
  if (card.checks) {
    const entries = Object.entries(card.checks);
    parts.push(`${card.met ?? 0}/${entries.length} met`, entries.map(([id, state]) => `${id} ${state}`).join(", "));
  }
  if (card.reasons.length > 0) parts.push(`[${card.reasons.join(", ")}]`);
  if (card.contact !== undefined) parts.push(`contact ${card.contact ? "found" : "none"}`);
  if (card.facts !== undefined) parts.push(`facts ${card.facts ? "right" : "not right"}`);
  if (card.speaker) parts.push(`speaker ${card.speaker}`);
  if (card.consent) parts.push(`consent ${card.consent}`);
  parts.push(`hops ${card.hops}`, `#${card.order}`, `copies ${card.copies}`, `wrong-before ${card.wrongGuessesBefore}`, card.mode);
  if (awardsAs(card)) parts.push("(every check met)");
  return parts.join(" ");
}

async function showCards(state: HandState): Promise<CardsPlain> {
  const plain = await cardsOf(state);
  for (const card of plain.cards) say(cardLine(card));
  for (const card of plain.cantVerifyCards ?? []) say(cardLine(card));
  say(`${plain.failed} more did not pass, ${plain.cantVerify} cannot be checked, ${plain.wrongGuesses} wrong guesses; cardsHash ${plain.cardsHash}`);
  return plain;
}

async function pick(net: Net, argv: string[]): Promise<void> {
  const state = stateOf(net, argv);
  const plain = await showCards(state);
  // By default the best card with every check met; any other one by --give, the raiser's own weighing.
  const named = flagValue(argv, "--give")?.toLowerCase();
  // --give takes the hash or its start as a card line prints it: one of the shown cards.
  const shown = [...plain.cards, ...(plain.cantVerifyCards ?? [])].filter((card) => named !== undefined && card.giveHash.toLowerCase().startsWith(named.replace(/…$/, "")));
  check(named === undefined || shown.length === 1, `--give ${named}: ${shown.length === 0 ? "no card" : "more than one card"} starts so`);
  const chosen = named !== undefined ? shown[0]!.giveHash : plain.cards.find(awardsAs)?.giveHash;
  check(chosen, "no card has every check met: name one with --give 0x…");
  const owner = net.signer(argv, "--asker", state.asker ?? 1);
  check(isAddressEqual(owner.account.address, state.owner), `the Pick is the raiser's: ${state.owner} raised Hand ${state.handId}, not ${owner.account.address}`);
  const sig = await owner.account.signTypedData({ domain: guardDomain(state.chainId, state.guard), types: PICK_TYPES, primaryType: "Pick", message: { handId: BigInt(state.handId), giveHash: chosen, cardsHash: plain.cardsHash } });
  const picked = await signedCall<{ txHash?: Hex; refused?: string }>(`${state.endpoint}/v1/pick`, state.k, post({ chainId: state.chainId, handId: state.handId, giveHash: chosen, cardsHash: plain.cardsHash, sig }));
  check(picked.txHash, `the mod refused the Pick: ${picked.refused}`);
  const receipt = await net.receipt(picked.txHash);
  check(receipt.status === "success", "thankPicked reverted");
  say(`Pick by ${owner.account.address} relayed by J_id: tx ${picked.txHash}`);
}

/* ------------------------------------------------------------------ award */

async function award(net: Net, argv: string[]): Promise<void> {
  const state = stateOf(net, argv);
  if (argv.includes("--jump")) {
    check(net.world, "--jump moves a stand's clock: on a stand only");
    await net.world.jumpTo(state.deadline + 1);
  }
  const body = await signedCall<{ txHash?: Hex; refused?: string; giveHash?: Hex }>(`${state.endpoint}/v1/award/${state.chainId}/${state.handId}`, state.k, { method: "POST" });
  if (!body.txHash) {
    say(`award refused: ${body.refused}`);
    process.exitCode = 1;
    return;
  }
  const receipt = await net.receipt(body.txHash);
  check(receipt.status === "success", "award reverted");
  say(`awarded ${body.giveHash} by K, sent by J_id: tx ${body.txHash}`);
}

/* ----------------------------------------------------------------- reveal */

async function reveal(net: Net, argv: string[]): Promise<void> {
  const state = stateOf(net, argv);
  const status = await signedCall<HandBody>(`${state.endpoint}/v1/hands/${state.chainId}/${state.handId}`, state.k);
  say(`status ${status.status}${status.outcome ? `, paid by ${status.outcome.by}, revealed ${status.outcome.revealed}` : ""}`);
  const thank = await readThank(net.client, net.core, BigInt(state.handId));
  check(thank.giveHash !== `0x${"0".repeat(64)}`, "Core has not thanked this Hand");
  // The mod reveals once the thanks is in the chain's safe head: on a stand at once, on Base Sepolia minutes later.
  const wait = Number(flagValue(argv, "--wait") ?? (net.world ? "60" : "900"));
  if (status.status !== "paid") say(`waiting up to ${wait} s for the reveal: the mod sends it once the thanks is in the chain's safe head`);
  const envelope = await new Promise<GuardedGive>((resolve, reject) => {
    const timer = setTimeout(() => (listener.stop(), reject(new Error(`no reveal on R within ${wait} s`))), wait * 1000);
    // Relays filter by the wrap's own time, the sender machine's clock backdated up to WRAP_BACKDATE: never the chain's.
    const listener = listen(net.relays, state.rSecret, Math.floor(Date.now() / 1000) - WRAP_BACKDATE - 600, (arrived: { wrap: Parameters<typeof openWrap>[0] }) => {
      try {
        const opened = openWrap(arrived.wrap, state.rSecret);
        if (opened.from.toLowerCase() !== state.n.toLowerCase()) return;
        const content = opened.content as GuardedGive;
        if (content.hand?.handId !== state.handId) return;
        clearTimeout(timer);
        listener.stop();
        resolve(content);
      } catch {
        // not for this Hand
      }
    });
  });
  const reopened = await openAddress(envelope.giveLink, net.getHand, net.options);
  const sameGive = reopened.signedGive && (await checkGive(reopened.domain, reopened.hand, reopened.signedShakes, reopened.signedGive)).toLowerCase() === thank.giveHash.toLowerCase();
  const matches = !!reopened.signedGive && isAnswerOf(reopened.signedGive.give.dataHash, guardedWords(envelope.text, envelope.fields), envelope.salt);
  check(sameGive, "the revealed Give is not the one Core thanked");
  check(matches, "the revealed words are not the Give's fingerprint");
  say(`revealed to R: ${JSON.stringify(envelope.text)} ${JSON.stringify(envelope.fields)}`);
  say("matches the fingerprint on chain");
}

/* --------------------------------------------------------- person on a fork */

/** The mainnet RPC a person is read on: --mainnet, else MAINNET_RPC, else the public one. */
function mainnetOf(argv: string[]): string {
  return flagValue(argv, "--mainnet") ?? process.env.MAINNET_RPC ?? MAINNET_RPCS[0];
}

/**
 * On an anvil fork of mainnet (started with --auto-impersonate) only: the name's own resolver sets
 * addr(name) to a stand account, sent as the name's holder (or its registry owner), so that
 * account's key can sign the consent. Never on mainnet: anvil's impersonation is what makes it work.
 */
async function personOnFork(net: Net, argv: string[]): Promise<void> {
  check(net.world, "person-on-fork points a name at a stand account: on a stand only");
  const url = flagValue(argv, "--mainnet");
  check(url && /^http:\/\/(127\.0\.0\.1|localhost)/.test(url), "--mainnet must be a local fork");
  const name = flagValue(argv, "--name");
  check(name, "--name is required");
  const to = net.world.address(Number(flagValue(argv, "--to") ?? "6"));
  const client = createPublicClient({ chain: mainnet, transport: http(url) });
  const node = namehash(name);
  const registry = ENS_MAINNET.registry;
  const regAbi = parseAbi(["function owner(bytes32) view returns (address)", "function resolver(bytes32) view returns (address)"]);
  const [owner, resolver] = await Promise.all([
    client.readContract({ address: registry, abi: regAbi, functionName: "owner", args: [node] }),
    client.readContract({ address: registry, abi: regAbi, functionName: "resolver", args: [node] }),
  ]);
  check(resolver !== zeroAddress, `${name} has no resolver`);
  // The resolver lets the registry owner set records; a wrapped name's owner of record is the NameWrapper's.
  const nwAbi = parseAbi(["function ownerOf(uint256) view returns (address)"]);
  const from = owner.toLowerCase() === ENS_MAINNET.nameWrapper.toLowerCase() ? await client.readContract({ address: ENS_MAINNET.nameWrapper, abi: nwAbi, functionName: "ownerOf", args: [BigInt(node)] }) : owner;
  await client.request({ method: "anvil_setBalance" as never, params: [from, "0x8AC7230489E80000"] as never });
  const wallet = createWalletClient({ chain: mainnet, transport: http(url), account: from });
  const hash = await wallet.writeContract({ address: resolver, abi: parseAbi(["function setAddr(bytes32 node, address a)"]), functionName: "setAddr", args: [node, to] });
  check((await client.waitForTransactionReceipt({ hash })).status === "success", "setAddr reverted");
  say(`on the fork, ${name} → ${to} (sent as ${from})`);
}

/* ------------------------------------------------------------------- main */

export async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  const commands: Record<string, (net: Net, argv: string[]) => Promise<void>> = { raise, give, cards, pick, award, reveal, "person-on-fork": personOnFork };
  const run = command ? commands[command] : undefined;
  if (!run) {
    console.error(GUARD_USAGE);
    return 2;
  }
  const off = rest.includes("--rpc");
  check(!(off && rest.includes("--slot")), "--slot names a stand and --rpc a chain off one: one of the two");
  const net = off ? await offNet(rest) : standNet(Number(flagValue(rest, "--slot") ?? process.env.STAND_SLOT ?? "0"));
  await run(net, rest);
  return process.exitCode === 1 ? 1 : 0;
}

if (import.meta.main) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error) => {
      console.error(`guard: ${error instanceof Error ? error.message : String(error)}`);
      process.exit(1);
    },
  );
}
