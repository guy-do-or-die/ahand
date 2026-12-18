import "../src/design/tokens.css";
import "./exit.css";

import { CORE_ABI, LinkError, checkGiveOnChain, costOf, decodeCoreError, fromText, giveHash, giverCodeGasOf, isKeySignature, openAddress, openLink, readHand, readPending, readThank, refundCall, setupCall, simulate, thankCall, unwrapErc6492, withdrawCall, worstThankGas, type AccountSetup, type Call, type Hand, type HandState, type CoreHand, type LinkHead, type OpenedLink, type SignedGive } from "@ahand/sdk";
import { messageIdOf } from "@ahand/sdk/app";
import raw from "virtual:ahand-config";
import {
  createPublicClient,
  erc20Abi,
  parseEventLogs,
  getAddress,
  http,
  isAddress,
  isAddressEqual,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";

import { parseExitConfig } from "../src/config/load";
import { pollMsOf } from "../src/config/schema";
import { MARK, MARK_DESCENT_EM } from "../src/lib/markSpec";
import { codeBlock, h, type Child } from "./dom";
import { addressOf, bpsText, handAsked, castCall, castSend, destinationOf, explorerValue, fileServe, lockedShares, shareOf, span, stateBadge, unitsText, type ShareRow } from "./logic";
import { connectWallet, discoverWallets, ensureChain, isUserRejection, sendWithWallet, WrongChain, type FoundWallet } from "./wallet";
import { say, startLang, type Lang, type WordKey } from "./words";

/**
 * exit.html: the page that still moves money when the site is gone.
 * Read a Hand, send it back, deliver waiting money, thank from a give address: each with a wallet,
 * with one cast line, or field by field on a block explorer. No router, no wagmi, no request but
 * to the RPC address in the first field. Every "now" is the latest block's timestamp.
 *
 * What is sent is what stands in the fields and in the shown text at the press. A read is shown,
 * and a call drawn from it, only while the fields it was made from stand as they did (`current`),
 * so each change of a field draws the calls anew; and a press builds its call once more from the
 * fields on the page and sends it only if it is the one drawn (`stands`).
 */

const config = parseExitConfig(raw);
const HANDS_SIG = "hands(uint256)(address,uint40,uint40,uint40,address,uint16,uint16,uint256,address,bytes32)";
const PENDING_SIG = "pending(address,address)(uint256)";
const SERVE_PORT = 8000;
const POLL_MS = Math.max(2_000, pollMsOf(config.chain) * 4);

type ActionKey = "refund" | "withdraw" | "setup" | "thank";

interface TokenFacts {
  address: Address;
  symbol?: string;
  decimals?: number;
}

interface TxState {
  /** The fields the send was made from (`standing`): under other ones it is not shown. */
  from: string;
  /** Where the money goes by the call itself, when a field names it: said with the result, whatever the field says by then. */
  to?: Address;
  phase: "checking" | "sent" | "mined" | "error";
  hash?: Hex;
  block?: bigint;
  ok?: boolean;
  message?: string;
  /** Payouts of this transaction that the token did not take: they wait in Core (`Pending`). */
  waits?: { token: TokenFacts; payee: Address; amount: bigint }[];
}

interface Net {
  client: PublicClient;
  rpc: string;
  core: Address;
  chainId: number;
  block: { number: bigint; timestamp: number };
  warn: string[];
}

interface HandRead {
  id: bigint;
  coreHand: CoreHand;
  stateAt: (now: number) => HandState;
  giveHash: Hex;
  token: TokenFacts;
}

interface PendingRead {
  token: TokenFacts;
  payee: Address;
  amount: bigint;
}

interface ThankRead {
  opened: OpenedLink;
  hand: HandRead;
  signedGive: SignedGive;
  setup?: AccountSetup;
  /** The account was set up by now (it had code at the check, or step 1 landed). */
  deployed: boolean;
  checkedAt: bigint;
  checkedThroughForwarder: boolean;
  gasLimit: number;
  shares: ShareRow[];
  /** Shares whose payee is Core, Tip or Signals: Core would pay them, and they would stay there. */
  locked: ReturnType<typeof lockedShares>;
}

const S = {
  lang: startLang(navigator.languages ?? [navigator.language]),
  rpc: config.chain.rpcUrls[0] ?? "",
  core: (config.cores.canonical ?? config.cores.trusted[0]?.core ?? "") as string,
  forwarder: (config.forwarder ?? "") as string,
  handInput: "",
  waitToken: (config.tokens[0]?.address ?? "") as string,
  waitPayee: "",
  waitTo: "",
  thankInput: "",
  reading: false,
  wallets: [] as FoundWallet[],
  wallet: undefined as FoundWallet | undefined,
  account: undefined as Address | undefined,
  walletError: undefined as string | undefined,
  tx: {} as Partial<Record<ActionKey, TxState>>,
  /** Which actions show their explorer form and calldata: kept across re-renders. */
  more: new Set<ActionKey>(),
};

const T = (key: WordKey | `core.${string}` | `link.${string}`, values?: Record<string, string | number>) => say(S.lang, key, values);
const root = document.getElementById("exit")!;

/* ------------------------------------------------- the fields and what was read from them */

/** What the page reads, and the fields each read is made from. */
const MADE_FROM = {
  net: ["rpc", "core"],
  hand: ["rpc", "core", "handInput"],
  pending: ["rpc", "core", "waitToken", "waitPayee"],
  thank: ["rpc", "core", "forwarder", "thankInput"],
} as const;
type Read = keyof typeof MADE_FROM;
type FieldKey = (typeof MADE_FROM)[Read][number] | "waitTo";
interface Reads {
  net: Net;
  hand: HandRead;
  pending: PendingRead;
  thank: ThankRead;
}
const reads: { [K in Read]?: { from: string; value?: Reads[K]; error?: string } } = {};

/** The fields a read is made from, as they stand now. */
const standing = (read: Read): string => JSON.stringify(MADE_FROM[read].map((key) => S[key].trim()));

/** What was read, while the fields it was made from stand as they did then. */
function current<K extends Read>(read: K): Reads[K] | undefined {
  const kept = reads[read];
  return kept?.from === standing(read) ? kept.value : undefined;
}

/** Why the last read made from the fields as they stand gave nothing. */
function errorOf(read: Read): string | undefined {
  const kept = reads[read];
  return kept?.from === standing(read) ? kept.error : undefined;
}

/** Keeps the outcome of a read begun when its fields were `from`; one they have left since is dropped. */
function keep<K extends Read>(read: K, from: string, outcome: { value?: Reads[K]; error?: string }): void {
  if (from === standing(read)) (reads as Record<Read, unknown>)[read] = { from, ...outcome };
}

/** Takes every field as it stands on the page, whether or not its change was heard. */
function takeFields(): void {
  for (const input of root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("[data-key]")) S[input.dataset.key as FieldKey] = input.value;
}

/** A field was typed into: every card is drawn anew from it, and a refusal of the words before it goes. */
function typed(): void {
  takeFields();
  for (const [key, tx] of Object.entries(S.tx)) if (tx.phase === "error" && !tx.hash) delete S.tx[key as ActionKey];
  redraw();
}

/** Clears the line of an action's last send, unless that send is still on its way. */
function forget(key: ActionKey): void {
  const phase = S.tx[key]?.phase;
  if (phase !== "checking" && phase !== "sent") delete S.tx[key];
}

/** An action's send made from the fields as they stand. */
function txOf(key: ActionKey, read: Read): TxState | undefined {
  const tx = S.tx[key];
  return tx?.from === standing(read) ? tx : undefined;
}

/* ------------------------------------------------------------- formatting */

function dateText(seconds: number): string {
  const locale = S.lang === "ru" ? "ru-RU" : "en-GB";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "medium" }).format(new Date(seconds * 1000));
}

function amountText(amount: bigint, token: TokenFacts): string {
  return unitsText(amount, token.decimals, token.symbol);
}

async function tokenFacts(client: PublicClient, address: Address): Promise<TokenFacts> {
  const known = config.tokens.find((token) => isAddressEqual(token.address, address));
  if (known) return { address, symbol: known.symbol, decimals: known.decimals };
  try {
    const [symbol, decimals] = await Promise.all([
      client.readContract({ address, abi: erc20Abi, functionName: "symbol" }),
      client.readContract({ address, abi: erc20Abi, functionName: "decimals" }),
    ]);
    return { address, symbol: symbol.slice(0, 16), decimals };
  } catch {
    return { address };
  }
}

/** One sentence for whatever went wrong: Core's refusal, a link that does not open, the wallet, the network. */
function sentenceOf(error: unknown): string {
  if (error instanceof WrongChain) return T("wallet.wrongChain", { got: error.walletChainId, want: error.wantedChainId });
  if (isUserRejection(error)) return T("wallet.rejected");
  if (error instanceof LinkError) return T(messageIdOf(error) as `link.${string}`);
  if (error instanceof Untrusted) return T("link.untrusted");
  if (error instanceof Changed) return T("tx.changed");
  const refusal = decodeCoreError(error);
  if (refusal) return `${T(`core.${refusal.name}`, { position: (refusal.position ?? 0) + 1 })} (${refusal.name})`;
  const text = error instanceof Error ? error.message : String(error);
  if (/fetch|network|HTTP request failed|timed? ?out|Failed to fetch/i.test(text)) return T("net.down");
  return text.split("\n")[0]!.slice(0, 240);
}

class Untrusted extends Error {}

/** The site's chain is left out of an address it wrote, as the canonical Core is (packages/sdk address.ts). */
function linkOptions() {
  return { canonicalCore: config.cores.canonical ? getAddress(config.cores.canonical) : null, siteChain: config.chain.id };
}
/** The call drawn is not the one the fields give any more. */
class Changed extends Error {}

/* ------------------------------------------------------------------ chain */

function needNet(): Net {
  const net = current("net");
  if (!net) throw new Error(T("net.down"));
  return net;
}

async function readChain(): Promise<void> {
  takeFields();
  const from = standing("net");
  const rpc = S.rpc.trim();
  const typedCore = S.core.trim();
  S.reading = true;
  keep("net", from, {});
  render();
  try {
    if (!/^https?:\/\/\S+$/.test(rpc)) throw new Error(T("net.down"));
    const client = createPublicClient({ transport: http(rpc, { retryCount: 1, timeout: 15_000 }) }) as PublicClient;
    const chainId = await client.getChainId();
    const latest = await client.getBlock({ blockTag: "latest" });
    if (!isAddress(typedCore, { strict: false })) throw new Error(T("net.notCore"));
    const core = getAddress(typedCore);
    const code = await client.getCode({ address: core });
    if (!code || code === "0x") throw new Error(T("net.notCore"));
    const domain = await client.readContract({ address: core, abi: CORE_ABI, functionName: "eip712Domain" }).catch(() => undefined);
    if (!domain || domain[1] !== "aHand" || domain[2] !== "core" || Number(domain[3]) !== chainId || !isAddressEqual(domain[4], core)) {
      throw new Error(T("net.notCore"));
    }
    const warn: string[] = [];
    if (chainId !== config.chain.id) warn.push(T("net.otherChain", { got: chainId, want: config.chain.id }));
    if (config.cores.canonical && !isAddressEqual(core, config.cores.canonical)) warn.push(T("net.otherCore", { built: config.cores.canonical }));
    keep("net", from, { value: { client, rpc, core, chainId, block: { number: latest.number, timestamp: Number(latest.timestamp) }, warn } });
  } catch (error) {
    keep("net", from, { error: sentenceOf(error) });
  }
  S.reading = false;
  render();
}

/** Keeps the network's clock fresh; a Hand whose state turns with it is shown again. */
async function tick(): Promise<void> {
  const net = current("net");
  if (!net) return;
  try {
    const latest = await net.client.getBlock({ blockTag: "latest" });
    if (current("net") !== net) return;
    const hand = current("hand");
    const before = hand?.stateAt(net.block.timestamp);
    net.block = { number: latest.number, timestamp: Number(latest.timestamp) };
    const time = document.querySelector<HTMLElement>("[data-testid='exit-time']");
    if (time) time.textContent = T("net.time", { block: String(net.block.number), date: dateText(net.block.timestamp) });
    if (hand && before !== hand.stateAt(net.block.timestamp)) render();
  } catch {
    // the next tick tries again; actions say "can't reach the network" themselves
  }
}

async function readHandById({ client, core }: Net, id: bigint): Promise<HandRead> {
  const { coreHand, stateAt } = await readHand(client, core, id);
  const giveHash = coreHand.closedAt !== 0 ? (await readThank(client, core, id)).giveHash : zeroHash;
  return { id, coreHand, stateAt, giveHash, token: await tokenFacts(client, coreHand.token) };
}

/** The network for a read made from the fields as they were (`from`); none when they changed while it was read: the read is then dropped. */
async function netFor(read: Read, from: string): Promise<Net | undefined> {
  if (!current("net")) await readChain();
  return standing(read) === from ? needNet() : undefined;
}

async function readHandAction(): Promise<void> {
  takeFields();
  const from = standing("hand");
  const text = S.handInput.trim();
  keep("hand", from, {});
  forget("refund");
  try {
    const asked = handAsked(text, linkOptions());
    if (!asked) throw new Error(T("hand.notHand"));
    if ("short" in asked) throw new Error(T("hand.short"));
    const net = await netFor("hand", from);
    if (!net) return;
    if ((asked.chainId !== undefined && asked.chainId !== net.chainId) || (asked.core && !isAddressEqual(asked.core, net.core))) throw new Untrusted();
    keep("hand", from, { value: await readHandById(net, asked.handId) });
    await tick();
  } catch (error) {
    keep("hand", from, { error: sentenceOf(error) });
  }
  render();
}

async function readWaiting(): Promise<void> {
  takeFields();
  const from = standing("pending");
  const token = addressOf(S.waitToken);
  const payee = addressOf(S.waitPayee);
  keep("pending", from, {});
  forget("withdraw");
  try {
    if (!token || !payee) throw new Error(T("wait.bad"));
    const net = await netFor("pending", from);
    if (!net) return;
    const { client, core } = net;
    const amount = await readPending(client, core, token, payee);
    keep("pending", from, { value: { token: await tokenFacts(client, token), payee, amount } });
  } catch (error) {
    keep("pending", from, { error: sentenceOf(error) });
  }
  render();
}

/* ------------------------------------------------------------------ thank */

async function openGive(): Promise<void> {
  takeFields();
  const from = standing("thank");
  const text = S.thankInput.trim();
  const typedForwarder = S.forwarder.trim();
  keep("thank", from, {});
  forget("setup");
  forget("thank");
  render();
  try {
    const net = await netFor("thank", from);
    if (!net) return;
    const core = net.core;
    const options = linkOptions();
    let read: HandRead | undefined;
    const getHand = async (head: LinkHead): Promise<Hand> => {
      if (head.chainId !== net.chainId || !isAddressEqual(head.core, core)) throw new Untrusted();
      read = await readHandById(net, head.handId);
      if (read.coreHand.openedAt === 0) throw new Error(T("core.NotRaised"));
      const { raiser, token, rootKey, payoutGasK, minClaimBps, dataHash } = read.coreHand;
      return { handId: head.handId, raiser, token, rootKey, payoutGasK, minClaimBps, dataHash };
    };
    const opened = text.includes("#") ? await openAddress(text, getHand, options) : await openLink(fromText(text), getHand, options);
    if (!opened.signedGive || !read) throw new Error(T("thank.notGive"));
    const hand = read;
    const state = hand.stateAt(net.block.timestamp);
    if (state !== "open") throw new Error(T("thank.notOpen", { id: String(hand.id), state: stateLine(hand, net.block.timestamp) }));

    const signedGive = opened.signedGive;
    const wrapped = unwrapErc6492(signedGive.giverSig);
    const signerCode = (await net.client.getCode({ address: signedGive.give.signer })) ?? "0x";
    const deployed = signerCode !== "0x";
    let setup: AccountSetup | undefined;
    if (wrapped) {
      if (!isAddress(typedForwarder, { strict: false })) {
        if (!deployed) throw new Error(T("thank.noForwarder"));
      } else {
        const forwarder = getAddress(typedForwarder);
        setup = { forwarder, factory: wrapped.factory, factoryData: wrapped.factoryData };
        if (!deployed) {
          const code = await net.client.getCode({ address: forwarder });
          if (!code || code === "0x") throw new Error(T("thank.noForwarderCode", { address: forwarder }));
        }
      }
    }
    keep("thank", from, { value: await judgeThank(net, opened, hand, signedGive, setup, deployed) });
  } catch (error) {
    keep("thank", from, { error: sentenceOf(error) });
  }
  render();
}

/**
 * Asks Core's checkGive (through the forwarder after the setup call while the account has no
 * code), and prices the thank at its worst, the account's own check included.
 */
async function judgeThank({ client, core, block }: Net, opened: OpenedLink, hand: HandRead, signedGive: SignedGive, setup: AccountSetup | undefined, deployed: boolean): Promise<ThankRead> {
  const inner: SignedGive = { ...signedGive, giverSig: unwrapErc6492(signedGive.giverSig)?.signature ?? signedGive.giverSig };
  const throughForwarder = !deployed && setup !== undefined;
  await checkGiveOnChain(client, core, hand.id, opened.signedShakes, throughForwarder ? signedGive : inner, throughForwarder ? setup : undefined);

  const giverCodeGas = await giverCodeGasOf(client, opened.domain, opened.hand, inner, throughForwarder ? setup : undefined);
  const gas = worstThankGas(opened.hand, opened.signedShakes, inner, { giverCodeGas });
  const shares = shareOf(hand.coreHand.reward, opened.signedShakes, signedGive.give);
  return {
    opened,
    hand,
    signedGive,
    setup,
    deployed,
    checkedAt: block.number,
    checkedThroughForwarder: throughForwarder,
    gasLimit: gas.gasLimit,
    shares,
    locked: lockedShares(shares, { core, raiser: hand.coreHand.raiser, token: hand.coreHand.token, tip: config.tip ?? undefined, signals: config.signals?.address }),
  };
}

/* ----------------------------------------------------------------- wallet */

async function pickWallet(wallet: FoundWallet): Promise<void> {
  S.walletError = undefined;
  try {
    S.account = await connectWallet(wallet);
    S.wallet = wallet;
  } catch (error) {
    S.walletError = sentenceOf(error);
  }
  render();
}

/** One of Core's calls as the fields and what was read give it: what a card draws and what a press sends. */
interface Action {
  key: ActionKey;
  /** The read it is built from. */
  read: Read;
  net: Net;
  call: Call;
  /** The destination, where a field names it. */
  to?: Address;
  label: string;
  gesture?: string;
  fn: string;
  fields: [string, unknown][];
  gasLimit?: number;
  enabled: boolean;
  why?: string;
  /** Reads the chain again once the call landed; `from`: the fields it was sent from. */
  after: (from: string) => Promise<void>;
  doneWords: string;
}

const ACTIONS: Record<ActionKey, () => Action | undefined> = { refund: refundAction, withdraw: withdrawAction, setup: setupAction, thank: thankAction };

/** Whether the fields on the page, taken now, and what was read still give the very call that was shown. */
function stands(shown: Action): boolean {
  takeFields();
  const now = ACTIONS[shown.key]();
  return now !== undefined && now.enabled && now.net.chainId === shown.net.chainId && now.call.to === shown.call.to && now.call.data === shown.call.data && now.gasLimit === shown.gasLimit;
}

/**
 * Sends a drawn call from the connected wallet, if the fields still give it, at the press and once
 * more before the wallet is asked: Core is asked first by eth_call (a refusal stops here
 * with its sentence), then the wallet signs and sends, and the receipt is read back from the RPC
 * this page reads, never from the wallet.
 */
async function send(shown: Action): Promise<void> {
  const wallet = S.wallet;
  const account = S.account;
  if (!wallet || !account) return;
  const { call, net, gasLimit } = shown;
  const same = stands(shown);
  const from = standing(shown.read);
  const tx: TxState = { from, ...(shown.to ? { to: shown.to } : {}), phase: "checking" };
  S.tx[shown.key] = tx;
  try {
    if (!same) throw new Changed();
    render();
    await ensureChain(wallet, net.chainId);
    const simulated = await simulate(net.client, call, account);
    if (!simulated.ok) {
      throw new Error(`${T(`core.${simulated.refusal.name}`, { position: (simulated.refusal.position ?? 0) + 1 })} (${simulated.refusal.name})`);
    }
    if (!stands(shown)) throw new Changed();
    const hash = await sendWithWallet(wallet, account, call, gasLimit === undefined ? undefined : BigInt(gasLimit));
    Object.assign(tx, { phase: "sent", hash });
    render();
    const receipt = await net.client.waitForTransactionReceipt({ hash, pollingInterval: Math.min(1_000, pollMsOf(config.chain)), timeout: 180_000 });
    const waits = parseEventLogs({ abi: CORE_ABI, eventName: "Pending", logs: receipt.logs }).filter((log) => isAddressEqual(log.address, net.core));
    Object.assign(tx, {
      phase: "mined",
      block: receipt.blockNumber,
      ok: receipt.status === "success",
      waits: await Promise.all(waits.map(async ({ args }) => ({ token: await tokenFacts(net.client, args.token), payee: args.payee, amount: args.amount }))),
    });
    // What waits is what to deliver next: the waiting card takes it while no payee stands in it yet.
    const first = tx.waits?.[0];
    if (first && S.waitPayee.trim() === "") Object.assign(S, { waitToken: first.token.address, waitPayee: first.payee });
    await tick();
    if (receipt.status === "success") await shown.after(from);
  } catch (error) {
    Object.assign(tx, { phase: "error", message: sentenceOf(error) });
  }
  render();
}

/* ------------------------------------------------------------------- view */

function stateLine(hand: HandRead, now: number): string {
  const state = hand.stateAt(now);
  const values = {
    left: span(Math.max(0, hand.coreHand.expiry - now)),
    date: dateText(state === "expired" ? hand.coreHand.expiry : hand.coreHand.closedAt),
  };
  return T(stateBadge(state), values);
}

const copyWords = () => ({ copy: T("copy"), copied: T("copied"), failed: T("copyFailed") });

function field(label: string, key: FieldKey, testId: string, extra: Record<string, unknown> = {}): HTMLElement {
  const input = h("input", {
    class: "x-input",
    value: S[key],
    "data-testid": testId,
    "data-key": key,
    spellcheck: "false",
    autocomplete: "off",
    autocapitalize: "off",
    ...extra,
    oninput: typed,
  });
  return h("label", { class: "x-field" }, h("span", {}, label), input);
}

function errorBox(message: string | undefined, testId: string, value?: string): Child {
  return message ? h("p", { class: "x-err", role: "alert", "data-testid": testId, "data-value": value }, message) : null;
}

/** The part of a card drawn from the fields: typing draws it anew and leaves the fields themselves alone. */
function drawn(card: string, ...children: Child[]): HTMLElement {
  return h("div", { class: "x-drawn", "data-drawn": card }, ...children);
}

function lockup(): HTMLElement {
  const hands = h(
    "span",
    {
      "aria-hidden": "true",
      style: `position:absolute;left:50%;bottom:${MARK_DESCENT_EM.toFixed(3)}em;transform:translateX(-50%);font-size:${MARK.emojiScale.toFixed(3)}em;line-height:1;font-family:var(--emoji);letter-spacing:0`,
    },
    "🙌",
  );
  return h(
    "span",
    {
      class: "x-brand",
      "aria-label": "aHand",
      style: `display:inline-flex;align-items:center;height:52px;font-size:34px;font-weight:${MARK.fontWeight};letter-spacing:${MARK.letterSpacing};line-height:1`,
    },
    "a",
    h("span", { style: "position:relative;display:inline-block" }, "H", hands),
    "and",
  );
}

/** How an action's send stands: asked, sent, in a block, or why it did not go. */
function txLines(key: ActionKey, read: Read, doneWords: string): Child[] {
  const tx = txOf(key, read);
  const where = tx?.to ? [h("br"), `${T("way.to")} ${tx.to}`] : null;
  if (tx?.phase === "checking") return [h("p", { class: "x-tx", "data-testid": `exit-${key}-tx`, "data-value": "checking" }, T("tx.checking"), where)];
  if (tx?.phase === "sent") return [h("p", { class: "x-tx", "data-testid": `exit-${key}-tx`, "data-value": "sent" }, T("tx.sent", { hash: tx.hash! }), where)];
  if (tx?.phase === "error") return [errorBox(tx.message, `exit-${key}-error`)];
  if (tx?.phase !== "mined") return [];
  return [
    h(
      "p",
      { class: "x-tx", "data-testid": `exit-${key}-tx`, "data-value": tx.ok ? "mined" : "reverted" },
      T("tx.sent", { hash: tx.hash! }),
      where,
      h("br"),
      T("tx.mined", { block: String(tx.block), status: T(tx.ok ? "tx.ok" : "tx.reverted") }),
    ),
    tx.ok && !tx.waits?.length ? h("p", { class: "x-done", role: "status", "data-testid": `exit-${key}-done` }, doneWords) : null,
    tx.ok && tx.waits?.length
      ? h(
          "p",
          { class: "x-line x-line--warn", role: "status", "data-testid": `exit-${key}-waits` },
          tx.waits.map((one) => T("tx.waits", { amount: amountText(one.amount, one.token), payee: one.payee })).join(" "),
        )
      : null,
  ];
}

/**
 * The three ways one call can be made: the wallet's button, a cast line, and the fields of a block
 * explorer's Write Contract form, with the raw calldata under them.
 */
function actionBlock(spec: Action): HTMLElement {
  const { net } = spec;
  const tx = txOf(spec.key, spec.read);
  const busy = tx?.phase === "checking" || tx?.phase === "sent";
  const canSend = spec.enabled && !!S.wallet && !!S.account && !busy;
  const why = !S.wallet ? T("wallet.needed") : spec.why;

  return h(
    "div",
    { class: "x-action", "data-action": spec.key },
    h(
      "div",
      { class: "x-way" },
      h("span", { class: "x-mono" }, `① ${T("way.wallet")}`),
      h(
        "button",
        { type: "button", class: "x-btn x-btn--amber", disabled: !canSend, "data-testid": `exit-${spec.key}-send`, onclick: () => void send(spec) },
        spec.gesture ? h("span", { class: "x-gesture", "aria-hidden": "true" }, spec.gesture) : null,
        spec.label,
      ),
      !canSend && why && !busy ? h("p", { class: "x-mono", style: "text-transform:none" }, why) : null,
      txLines(spec.key, spec.read, spec.doneWords),
    ),
    h(
      "div",
      { class: "x-way" },
      h("span", { class: "x-mono" }, `② ${T("way.cast")}`),
      codeBlock(castSend(spec.call, net.rpc, spec.gasLimit), `exit-${spec.key}-cast`, copyWords()),
      h("p", { class: "x-mono", style: "text-transform:none" }, T("way.castSign")),
    ),
    // The explorer's form and the raw calldata: exhaustive, so one tap away.
    h(
      "details",
      {
        class: "x-more",
        open: S.more.has(spec.key),
        ontoggle: (event: Event) => {
          if ((event.target as HTMLDetailsElement).open) S.more.add(spec.key);
          else S.more.delete(spec.key);
        },
      },
      h("summary", { "data-testid": `exit-${spec.key}-more` }, `③ ${T("way.explorer")} · ${T("way.calldata")}`),
      h(
        "div",
        { class: "x-way" },
        h("p", { class: "x-exact" }, `${spec.call.to} · ${T("way.explorerHow", { fn: spec.fn })}`),
        h(
          "dl",
          { class: "x-fields", "data-testid": `exit-${spec.key}-explorer` },
          spec.fields.map(([name, value]) => h("div", {}, h("dt", {}, name), h("dd", {}, codeBlock(explorerValue(value), `exit-${spec.key}-field-${name.split(" ")[0]}`, copyWords())))),
        ),
      ),
      h(
        "div",
        { class: "x-way" },
        h("span", { class: "x-mono" }, `${T("way.calldata")} · ${T("way.to")} ${spec.call.to} · chain ${net.chainId}`),
        codeBlock(spec.call.data, `exit-${spec.key}-calldata`, copyWords()),
      ),
    ),
  );
}

function card(num: string, title: string, gesture: string | undefined, testId: string, ...children: Child[]): HTMLElement {
  return h(
    "section",
    { class: "x-card", "data-testid": testId, "aria-labelledby": `${testId}-h` },
    h("h2", { id: `${testId}-h` }, h("span", { class: "x-num" }, num), title, gesture ? h("span", { class: "x-gesture", "aria-hidden": "true" }, gesture) : null),
    ...children,
  );
}

function fileNote(): Child {
  const serve = fileServe(location.href, SERVE_PORT);
  if (!serve) return null;
  return h(
    "section",
    { class: "x-card x-card--note", "data-testid": "exit-file-note" },
    h("p", { class: "x-say" }, T("file.title")),
    h("p", {}, T("file.body")),
    codeBlock(serve.command, "exit-file-command", copyWords()),
    h("p", { class: "x-mono" }, T("file.then")),
    codeBlock(serve.open, "exit-file-open", copyWords()),
  );
}

function netCard(): HTMLElement {
  const net = current("net");
  const walletRow: Child[] = [];
  if (S.account && S.wallet) {
    walletRow.push(h("p", { class: "x-line x-line--ok x-exact", "data-testid": "exit-wallet-account", "data-value": S.account }, T("wallet.connected", { account: `${S.account} · ${S.wallet.name}` })));
  } else if (S.wallets.length === 0) {
    walletRow.push(h("p", { class: "x-mono", style: "text-transform:none", "data-testid": "exit-wallet-none" }, T("wallet.none")));
  }
  if (!S.account) {
    walletRow.push(
      h(
        "div",
        { class: "x-wallets" },
        S.wallets.map((wallet) =>
          h(
            "button",
            { type: "button", class: "x-btn x-btn--quiet", "data-testid": "exit-wallet-connect", "data-value": wallet.name, onclick: () => void pickWallet(wallet) },
            wallet.icon ? h("img", { src: wallet.icon, alt: "" }) : null,
            T("wallet.connect", { name: wallet.name }),
          ),
        ),
      ),
    );
  }
  return card(
    "01",
    T("net.title"),
    undefined,
    "exit-net",
    field(T("net.rpc"), "rpc", "exit-rpc", { inputmode: "url" }),
    field(T("net.core"), "core", "exit-core"),
    field(T("net.forwarder"), "forwarder", "exit-forwarder"),
    h("button", { type: "button", class: "x-btn", "data-testid": "exit-read-chain", disabled: S.reading, onclick: () => void readChain() }, S.reading ? T("net.reading") : T("net.read")),
    drawn(
      "net",
      errorBox(errorOf("net"), "exit-net-error"),
      net
        ? h(
            "div",
            { class: "x-facts", "data-testid": "exit-net-facts", "data-chain": net.chainId },
            h("p", { class: "x-line x-line--ok x-mono" }, T("net.coreOk", { chain: net.chainId })),
            net.warn.map((warning) => h("p", { class: "x-line x-line--warn" }, warning)),
            h("p", { class: "x-line x-line--ok x-mono", "data-testid": "exit-time" }, T("net.time", { block: String(net.block.number), date: dateText(net.block.timestamp) })),
            h("p", { class: "x-mono", style: "text-transform:none" }, T("net.clock")),
          )
        : null,
    ),
    h("h3", {}, T("wallet.title")),
    walletRow,
    errorBox(S.walletError, "exit-wallet-error"),
  );
}

function handCard(): HTMLElement {
  const hand = current("hand");
  const net = current("net");
  const body: Child[] = [];
  if (hand && net) {
    const state = hand.stateAt(net.block.timestamp);
    const v = hand.coreHand;
    const rows: [string, string, string][] = [
      ["raiser", v.raiser, T("field.raiser")],
      ["expiry", String(v.expiry), `${dateText(v.expiry)} · ${T("field.expiry")}`],
      ["openedAt", String(v.openedAt), v.openedAt ? `${dateText(v.openedAt)} · ${T("field.openedAt")}` : T("state.missing")],
      ["closedAt", String(v.closedAt), v.closedAt ? dateText(v.closedAt) : T("field.closedAt")],
      ["token", v.token, `${hand.token.symbol ?? "?"} · ${T("field.token")}`],
      ["payoutGasK", String(v.payoutGasK), T("field.payoutGasK")],
      ["minClaimBps", String(v.minClaimBps), `${bpsText(v.minClaimBps)} · ${T("field.minClaimBps")}`],
      ["reward", String(v.reward), `${amountText(v.reward, hand.token)} · ${T("field.reward")}`],
      ["rootKey", v.rootKey, T("field.rootKey")],
      ["dataHash", v.dataHash, T("field.dataHash")],
    ];
    if (v.closedAt !== 0) rows.push(["giveHash", hand.giveHash, T("field.giveHash", { id: String(hand.id) })]);
    body.push(
      h("p", { class: `x-state x-state--${state}`, "data-testid": "exit-hand-state", "data-value": state }, stateLine(hand, net.block.timestamp)),
      h("p", { class: "x-mono" }, T("hand.fields", { id: String(hand.id), block: String(net.block.number) })),
      h(
        "table",
        { class: "x-table" },
        h(
          "tbody",
          {},
          rows.map(([name, value, meaning]) =>
            h("tr", { "data-testid": "exit-hand-field", "data-name": name }, h("th", { scope: "row" }, name), h("td", {}, h("span", { class: "x-exact" }, value), h("span", { class: "x-mean" }, meaning))),
          ),
        ),
      ),
      h("p", { class: "x-mono" }, T("hand.yourself")),
      codeBlock(castCall(net.core, HANDS_SIG, [String(hand.id)], net.rpc), "exit-hand-cast", copyWords()),
    );
  }
  return card(
    "02",
    T("hand.title"),
    "✋",
    "exit-hand",
    h(
      "div",
      { class: "x-row" },
      field(T("hand.number"), "handInput", "exit-hand-number", { placeholder: "12" }),
      h("button", { type: "button", class: "x-btn", "data-testid": "exit-hand-read", onclick: () => void readHandAction() }, T("hand.read")),
    ),
    drawn("hand", errorBox(errorOf("hand"), "exit-hand-error"), body),
  );
}

/** Whether an action's send landed and did what it was for. */
function landed(key: ActionKey, read: Read): boolean {
  const tx = txOf(key, read);
  return tx?.phase === "mined" && tx.ok === true;
}

function refundAction(): Action | undefined {
  const hand = current("hand");
  const net = current("net");
  if (!hand || !net) return undefined;
  const state = hand.stateAt(net.block.timestamp);
  if (state !== "expired" && state !== "open" && !landed("refund", "hand")) return undefined;
  return {
    key: "refund",
    read: "hand",
    net,
    call: refundCall(net.core, hand.id),
    label: T("refund.send"),
    fn: "refund",
    fields: [["handId (uint256)", hand.id]],
    enabled: state === "expired",
    why: state === "open" ? T("core.NotExpired") : undefined,
    after: async (from) => keep("hand", from, { value: await readHandById(net, hand.id) }),
    doneWords: T("refund.done"),
  };
}

function refundCard(): HTMLElement {
  const hand = current("hand");
  const net = current("net");
  const body: Child[] = [];
  if (!hand || !net) {
    body.push(h("p", { class: "x-mono", style: "text-transform:none" }, T("refund.pick")));
  } else {
    const state = hand.stateAt(net.block.timestamp);
    const sentence =
      state === "expired"
        ? T("refund.expired", { amount: amountText(hand.coreHand.reward, hand.token), raiser: hand.coreHand.raiser })
        : state === "open"
          ? T("refund.open", { date: dateText(hand.coreHand.expiry), left: span(hand.coreHand.expiry - net.block.timestamp) })
          : T("refund.closed");
    const action = refundAction();
    body.push(h("p", { class: "x-say", "data-testid": "exit-refund-say" }, sentence), action ? actionBlock(action) : null);
  }
  return card("03", T("refund.title"), undefined, "exit-refund", drawn("refund", ...body));
}

/** Where the waiting money goes: the payee with the field empty, the address in it, or why not there. */
function destination(net: Net, pending: PendingRead) {
  return destinationOf(S.waitTo, pending.payee, {
    cores: [net.core, ...config.cores.trusted.map(({ core }) => core)],
    token: pending.token.address,
    tip: config.tip ?? undefined,
    signals: config.signals?.address,
  });
}

function withdrawAction(): Action | undefined {
  const pending = current("pending");
  const net = current("net");
  if (!pending || !net || (pending.amount === 0n && !landed("withdraw", "pending"))) return undefined;
  const { to } = destination(net, pending);
  if (!to) return undefined;
  const elsewhere = !isAddressEqual(to, pending.payee);
  return {
    key: "withdraw",
    read: "pending",
    net,
    // All that waits, as read: anyone may deliver that to the payee.
    call: withdrawCall(net.core, pending.token.address, pending.payee, to, pending.amount),
    to,
    label: T("wait.send"),
    fn: "withdraw",
    fields: [
      ["token (address)", pending.token.address],
      ["payee (address)", pending.payee],
      ["to (address)", to],
      ["amount (uint256)", String(pending.amount)],
    ],
    enabled: pending.amount > 0n && (!elsewhere || (!!S.account && isAddressEqual(S.account, pending.payee))),
    why: elsewhere ? T("core.NotPayee") : undefined,
    after: async (from) => keep("pending", from, { value: { ...pending, amount: await readPending(net.client, net.core, pending.token.address, pending.payee) } }),
    doneWords: T("wait.done"),
  };
}

function waitCard(): HTMLElement {
  const pending = current("pending");
  const net = current("net");
  const body: Child[] = [];
  if (pending && net) {
    const amount = amountText(pending.amount, pending.token);
    body.push(
      h(
        "p",
        { class: "x-say x-exact", "data-testid": "exit-wait-amount", "data-value": String(pending.amount) },
        T("wait.amount", { token: pending.token.address, payee: pending.payee, amount: `${amount} (${pending.amount})` }),
      ),
      codeBlock(castCall(net.core, PENDING_SIG, [pending.token.address, pending.payee], net.rpc), "exit-wait-cast", copyWords()),
    );
    const action = withdrawAction();
    const { problem } = destination(net, pending);
    if (action) body.push(actionBlock(action));
    else if (pending.amount === 0n) body.push(h("p", { class: "x-mono", style: "text-transform:none" }, T("wait.nothing")));
    else if (problem) {
      const words = problem === "bad" ? T("wait.to.bad") : problem === "zero" ? T("core.ZeroDestination") : problem === "token" ? T("wait.to.token") : T("wait.to.locked", { contract: CONTRACT_NAME[problem] });
      body.push(errorBox(words, "exit-wait-to-error", problem), txLines("withdraw", "pending", T("wait.done")));
    }
  }
  const tokens = h(
    "datalist",
    { id: "exit-tokens" },
    config.tokens.map((token) => h("option", { value: token.address }, `${token.symbol} · ${token.label}`)),
  );
  return card(
    "04",
    T("wait.title"),
    undefined,
    "exit-wait",
    h("p", {}, T("wait.lead")),
    tokens,
    field(T("wait.token"), "waitToken", "exit-wait-token", { list: "exit-tokens" }),
    field(T("wait.payee"), "waitPayee", "exit-wait-payee", { placeholder: "0x…" }),
    field(T("wait.to"), "waitTo", "exit-wait-to", { placeholder: "0x…" }),
    h("button", { type: "button", class: "x-btn", "data-testid": "exit-wait-read", onclick: () => void readWaiting() }, T("wait.read")),
    drawn("wait", errorBox(errorOf("pending"), "exit-wait-error"), body),
  );
}

/** aHand's contracts by their own names, as this page shows them. */
const CONTRACT_NAME = { core: "AHandCore", tip: "AHandTip", signals: "AHandSignals" } as const;

function setupAction(): Action | undefined {
  const thank = current("thank");
  const net = current("net");
  if (!thank?.setup || !net || thank.deployed) return undefined;
  const { opened, hand, signedGive, setup } = thank;
  return {
    key: "setup",
    read: "thank",
    net,
    call: setupCall(setup),
    label: T("thank.step1.send"),
    fn: "aggregate3",
    fields: [["calls (tuple[])", [[setup.factory, false, setup.factoryData]]]],
    enabled: true,
    after: async (from) => keep("thank", from, { value: await judgeThank(net, opened, hand, signedGive, setup, true) }),
    doneWords: T("thank.step1.done"),
  };
}

function thankAction(): Action | undefined {
  const thank = current("thank");
  const net = current("net");
  if (!thank || !net) return undefined;
  const { opened, hand, signedGive } = thank;
  const give = signedGive.give;
  const ready = !thank.setup || thank.deployed;
  const isRaiser = !!S.account && isAddressEqual(S.account, hand.coreHand.raiser);
  const inner = unwrapErc6492(signedGive.giverSig)?.signature ?? signedGive.giverSig;
  return {
    key: "thank",
    read: "thank",
    net,
    call: thankCall(net.core, hand.id, opened.signedShakes, signedGive),
    label: T("thank.send"),
    gesture: "🙏",
    fn: "thank",
    gasLimit: thank.gasLimit,
    fields: [
      ["handId (uint256)", hand.id],
      ["signedShakes (tuple[])", opened.signedShakes.map(({ shake, keySig }) => [[shake.nextKey, shake.payee, shake.claimBps, shake.nextClaimBps, shake.dataHash], keySig])],
      ["signedGive (tuple)", [[give.signer, give.payee, give.claimBps, give.routeHash, give.dataHash], signedGive.keySig, inner]],
      ["dataHash (bytes32)", zeroHash],
    ],
    enabled: ready && isRaiser && thank.locked.length === 0,
    why: thank.locked.length > 0 ? T("thank.lockedWhy") : !ready ? T("thank.step2.wait") : !isRaiser ? T("wallet.notRaiser", { raiser: hand.coreHand.raiser }) : undefined,
    // The card above, where it shows the Hand just thanked.
    after: async () => {
      const above = standing("hand");
      if (current("hand")?.id === hand.id) keep("hand", above, { value: await readHandById(net, hand.id) });
    },
    doneWords: T("thank.done"),
  };
}

function thankCard(): HTMLElement {
  const thank = current("thank");
  const net = current("net");
  const body: Child[] = [];
  if (thank && net) {
    const { hand, signedGive } = thank;
    const give = signedGive.give;
    const wrapped = unwrapErc6492(signedGive.giverSig) !== undefined;
    const kind = wrapped ? T("thank.kind.wrapped") : isKeySignature(signedGive.giverSig) ? T("thank.kind.key") : T("thank.kind.code");
    const cost = costOf(BigInt(thank.gasLimit), config.prices);
    const rows = thank.shares.map((row) =>
      h(
        "tr",
        { class: row.role === "give" ? "x-you" : undefined, "data-testid": "exit-thank-share", "data-role": row.role, "data-amount": String(row.amount) },
        h("th", { scope: "row" }, row.role === "give" ? T("thank.giver") : T("thank.shake", { n: (row.position ?? 0) + 1 })),
        h(
          "td",
          {},
          h("span", { class: "x-exact" }, row.role === "shake" && isAddressEqual(row.payee, zeroAddress) ? T("thank.shakeNone") : row.payee),
          h("span", { class: "x-mean" }, bpsText(row.bps)),
        ),
        h("td", { class: "x-amount" }, amountText(row.amount, hand.token)),
      ),
    );
    body.push(
      h("p", { class: `x-state x-state--open` }, `#${hand.id} · ${stateLine(hand, net.block.timestamp)}`),
      h("h3", {}, T("thank.route", { reward: amountText(hand.coreHand.reward, hand.token) })),
      h("table", { class: "x-table", "data-testid": "exit-thank-route" }, h("colgroup", {}, h("col", { style: "width:26%" }), h("col"), h("col", { style: "width:30%" })), h("tbody", {}, rows)),
      h("p", { class: "x-exact" }, T("thank.signer", { signer: give.signer, kind })),
      h(
        "div",
        { class: "x-facts" },
        h("p", { class: "x-line x-line--ok x-mono", "data-testid": "exit-thank-core" }, T(thank.checkedThroughForwarder ? "thank.coreSetup" : "thank.core", { block: String(thank.checkedAt) })),
        h(
          "p",
          { class: "x-line x-line--ok x-mono", "data-testid": "exit-thank-gas", "data-value": thank.gasLimit },
          T("thank.gas", { gas: thank.gasLimit.toLocaleString("en-US").replaceAll(",", " "), base: cost.base.usd, eth: cost.ethereum.usd, date: config.prices.date }),
        ),
        thank.locked.map((row) =>
          h(
            "p",
            { class: "x-line x-line--bad", "data-testid": "exit-thank-locked", "data-value": row.payee },
            T("thank.locked", { share: row.role === "give" ? T("thank.giver") : T("thank.shake", { n: (row.position ?? 0) + 1 }), payee: row.payee, contract: CONTRACT_NAME[row.problem] }),
          ),
        ),
      ),
    );
    const setup = setupAction();
    const action = thankAction();
    if (setup) {
      body.push(h("h3", {}, T("thank.step1")), h("p", {}, T("thank.step1.body")), actionBlock(setup), h("h3", {}, T("thank.step2")));
    } else if (thank.setup && txOf("setup", "thank")?.phase === "mined") {
      body.push(h("h3", {}, T("thank.step1")), h("p", { class: "x-done", "data-testid": "exit-setup-done" }, T("thank.step1.done")), h("h3", {}, T("thank.step2")));
    }
    if (action) body.push(actionBlock(action));
  }
  const input = h("textarea", {
    class: "x-input",
    rows: 4,
    "data-testid": "exit-thank-input",
    "data-key": "thankInput",
    spellcheck: "false",
    autocomplete: "off",
    placeholder: "https://…/#…",
    oninput: typed,
  });
  input.value = S.thankInput;
  return card(
    "05",
    T("thank.title"),
    "🙏",
    "exit-thank",
    h("p", {}, T("thank.lead")),
    h("label", { class: "x-field" }, h("span", {}, T("thank.input")), input),
    h("button", { type: "button", class: "x-btn", "data-testid": "exit-thank-open", onclick: () => void openGive() }, T("thank.open")),
    drawn("thank", errorBox(errorOf("thank"), "exit-thank-error"), body),
  );
}

function footer(): HTMLElement {
  const deployment = config.deployment;
  return h(
    "footer",
    { class: "x-foot" },
    h("p", { class: "x-mono x-exact", style: "font-size:var(--fs-mono-sm)" }, T("foot.core", { core: config.cores.canonical ?? "—", chain: `${config.chain.id} · ${config.chain.name}` })),
    deployment?.commit ? h("p", { class: "x-mono" }, T("foot.build", { commit: deployment.commit.slice(0, 12) })) : null,
    h("p", { class: "x-mono", style: "text-transform:none" }, T("foot.script")),
  );
}

/** The whole page as the fields, the reads and the sends give it. */
function page(): HTMLElement {
  return h(
    "div",
    { class: "x-page" },
    h(
      "header",
      { class: "x-top" },
      lockup(),
      h("button", { type: "button", class: "x-lang", "data-testid": "exit-lang", lang: S.lang === "en" ? "ru" : "en", onclick: () => ((S.lang = S.lang === "en" ? "ru" : "en"), render()) }, T("lang.other")),
    ),
    h(
      "section",
      { class: "x-hero" },
      h("p", { class: "x-mono" }, T("kicker")),
      h("h1", {}, h("span", { class: "x-swipe" }, T("title"))),
      h("p", {}, T("lead")),
      h("div", { class: "x-ways", "aria-hidden": "true" }, h("span", { class: "x-chip x-chip--amber" }, `① ${T("way.wallet")}`), h("span", { class: "x-chip" }, `② ${T("way.cast")}`), h("span", { class: "x-chip x-chip--dashed" }, `③ ${T("way.explorer")}`)),
    ),
    fileNote(),
    netCard(),
    handCard(),
    refundCard(),
    waitCard(),
    thankCard(),
    footer(),
  );
}

/** Draws again what depends on the fields, around the fields: the one being typed in keeps its caret and its undo. */
function redraw(): void {
  const next = page();
  for (const part of root.querySelectorAll<HTMLElement>("[data-drawn]")) part.replaceWith(next.querySelector(`[data-drawn="${part.dataset.drawn}"]`)!);
}

function render(): void {
  // Keep the caret where it was: a re-render must not take a field from under the person typing.
  const active = document.activeElement as HTMLInputElement | null;
  const focusKey = active?.dataset?.key ?? active?.dataset?.testid;
  const caret = active && "selectionStart" in active ? [active.selectionStart, active.selectionEnd] : undefined;

  document.documentElement.lang = S.lang;
  root.replaceChildren(page());

  if (focusKey) {
    const again = root.querySelector<HTMLInputElement>(`[data-key="${focusKey}"], [data-testid="${focusKey}"]`);
    if (again) {
      again.focus();
      if (caret && "setSelectionRange" in again) {
        try {
          again.setSelectionRange(caret[0], caret[1]);
        } catch {
          // a field type without a caret
        }
      }
    }
  }
}

discoverWallets((wallets) => {
  S.wallets = wallets;
  render();
});
render();
void readChain();
setInterval(() => void tick(), POLL_MS);
