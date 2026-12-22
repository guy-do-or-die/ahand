import { decodeErrorResult, encodeFunctionData, hashTypedData, pad, parseEventLogs, recoverAddress, zeroAddress, zeroHash, type Address, type Hex } from "viem";
import { privateKeyToAccount, privateKeyToAddress } from "viem/accounts";

import {
  AUTHOR_NAME,
  BPS,
  CORE_ABI,
  CURVE_ORDER,
  LONGEST_ROUTE,
  LinkError,
  Refusal,
  SIGNALS_ABI,
  TIP_ABI,
  TX_BYTES_LIMIT,
  answerData,
  approveCall,
  askSigner,
  askingSideOf,
  dataSuffix,
  authorTypedData,
  checkGive,
  checkGiveOnChain,
  checkReply,
  checkReplyOnChain,
  checkRoute,
  checkRouteOnChain,
  collectRecord,
  dataHashOf,
  decodeCoreError,
  decodeSignalsError,
  describeHand,
  digest,
  domain,
  domainSeparator,
  donationCalls,
  donationCounts,
  donationOf,
  downCalls,
  downGiverCall,
  downRaiserCall,
  downWindowAt,
  encodeAddressed,
  encodeGive,
  encodeLive,
  extendCall,
  firstFailure,
  forCore,
  fromText,
  fundCalls,
  giveHash,
  giverCodeGasOf,
  giverDownPrice,
  handLogs,
  handOf,
  isDataOf,
  keyOfSeed,
  marginOf,
  mintGiveCall,
  mintRaiseCall,
  mintShakeCall,
  mintThankCall,
  namesAuthor,
  openLink,
  packAttachments,
  passportOf,
  raiseCalls,
  raiserDownBase,
  raiserDownTakes,
  readAccountSignals,
  readAsker,
  readDescription,
  readDescriptionOf,
  readDonation,
  readDonees,
  readDownWindow,
  readDowns,
  readHand,
  readHandDowns,
  readLimits,
  readPending,
  readRaiseMinted,
  readRaiserDownedBy,
  readRoom,
  readShakeMinted,
  readThank,
  readThankedGiver,
  receiptOf,
  refundCall,
  rootOf,
  routeHash,
  routeOf,
  runSteps,
  setupCall,
  shake as passOn,
  shakeHash,
  shakerTypedData,
  signReply,
  signalsListOf,
  signalsReplyOf,
  simulate,
  thankCalls,
  thankInputOf,
  tipCall,
  toDigits,
  toText,
  withdrawCall,
  worstThankGas,
  type Attachments,
  type Call,
  type DownPayment,
  type DownPrice,
  type Eip712Domain,
  type Give,
  type Hand,
  type HandState,
  type LinkOptions,
  type Shake,
  type SignedGive,
  type SignedShake,
  type Statement,
} from "../../src/index.js";
import { Chance } from "./chance.js";
import { BLOCK_GAS, ERC20, FIRST_SECOND, type Person, type Sent, type Stage, type Token } from "./stage.js";

/**
 * One life of the campaign (campaign.test.ts): a few Hands, raised and answered and thanked and
 * downed at random, in good order and in bad. Before each call the SDK says what will come of it,
 * then the contracts are asked, and the two answers must be the same: the refusal's name and
 * position, who gets how much, the gas, what a link gives back, what a reader reads.
 *
 * What the SDK has no function for (the order of Core's refusals of a raise, what a token does with
 * a blocked payee) is written out here, from the contracts' own words.
 */

/** Where the SDK and the contracts disagreed. */
export interface Mismatch {
  seed: string;
  life: number;
  step: number;
  what: string;
  said: string;
  was: string;
  detail: string;
}

/** How many cases of each kind ran, and how each ended: a run that is refused everything is seen. */
export class Tally {
  readonly cases = new Map<string, Map<string, number>>();
  /** The closest a thank came to the gas the SDK counted for it, as a share of it. */
  nearestGas = 0;

  note(kind: string, end: string): void {
    const ends = this.cases.get(kind) ?? new Map<string, number>();
    this.cases.set(kind, ends);
    ends.set(end, (ends.get(end) ?? 0) + 1);
  }

  count(kind: string, end?: string): number {
    const ends = this.cases.get(kind);
    if (!ends) return 0;
    return end === undefined ? [...ends.values()].reduce((sum, some) => sum + some, 0) : (ends.get(end) ?? 0);
  }

  toString(): string {
    return [...this.cases]
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([kind, ends]) => {
        const sorted = [...ends].sort(([, a], [, b]) => b - a);
        return `${kind}: ${this.count(kind)}  ${sorted.map(([end, times]) => `${end} ${times}`).join(", ")}`;
      })
      .join("\n");
  }
}

/** Who an amount goes to, in the contracts' order. */
export interface Share {
  payee: Address;
  amount: bigint;
}

/** Another reckoning of the same shares (an application's own), held to the contracts beside the SDK's. */
export interface OtherReckoning {
  thank?: (reward: bigint, signedShakes: readonly SignedShake[], give: Give) => Share[];
  tip?: (amount: bigint, signedShakes: readonly SignedShake[], give: Give, at: { tipper: Address; tip: Address; core: Address }) => Share[];
  /** The least a giver is told at a place on the route. */
  least?: (reward: bigint, claimBps: number) => bigint;
}

export interface Plan {
  seed: string;
  life: number;
  steps: number;
  /** Steps left out, to find the shortest life that still shows a mismatch. */
  skip?: ReadonlySet<number>;
  other?: OtherReckoning;
}

class Differs extends Error {
  constructor(
    readonly what: string,
    readonly said: string,
    readonly was: string,
    readonly detail: string,
  ) {
    super(what);
  }
}

const plain = (value: unknown): string =>
  JSON.stringify(value, (_, inner: unknown) => (typeof inner === "bigint" || typeof inner === "number" ? `${inner}` : inner instanceof Uint8Array ? toText(inner) : inner)) ?? "nothing";
const lower = (address: Address): Address => address.toLowerCase() as Address;
const same = (a: Address, b: Address) => a.toLowerCase() === b.toLowerCase();
const spoken = ({ name, position }: { name: string; position?: number | undefined }) => (position === undefined ? name : `${name}(${position})`);

/** The revert data somewhere inside what viem threw. */
function revertOf(error: unknown): Hex {
  for (let node = error as { data?: unknown; cause?: unknown } | undefined; node; node = node.cause as typeof node) {
    const data = typeof node.data === "object" && node.data ? (node.data as { data?: unknown }).data : node.data;
    if (typeof data === "string" && data.startsWith("0x")) return data as Hex;
  }
  return "0x";
}

interface Route {
  /** The seeds of the link keys, the Hand's root first and the one that signs the Give last. */
  seeds: Hex[];
  signedShakes: SignedShake[];
  signedGive: SignedGive;
  giver: Person;
}

interface Raised {
  id: bigint;
  hand: Hand;
  token: Token;
  reward: bigint;
  expiry: number;
  closedAt: number;
  state: "open" | "thanked" | "refunded";
  seed: Hex;
  block: bigint;
  /** The whole root list, where the Hand has data. */
  list?: Statement[];
  linkPart?: Attachments;
  publicPart?: Uint8Array;
  words?: { title: string; content?: string };
  replyKey?: Hex;
  author?: Person;
  routes: Route[];
  thanked?: Route;
  minted: { raise: boolean; give: boolean; asker?: Address; shakes: Set<string> };
  donated: Set<"asking" | "giving">;
  downs: { againstRaiser: bigint; againstGiver: boolean; by: Set<string>; made: number };
}

interface Sums {
  counted: bigint;
  downed: bigint;
  raise: bigint;
  shake: bigint;
  give: bigint;
  thank: bigint;
}

/** A route and a Give before they are signed, so that a break can come before the signatures or after. */
interface Draft {
  domain: Eip712Domain;
  /** The terms the signatures are made over. */
  hand: Hand;
  shakes: Shake[];
  keys: Hex[];
  give: Give;
  giver: Person;
  after: ((signed: { signedShakes: SignedShake[]; signedGive: SignedGive }) => void)[];
}

const DAY = 86_400;
const MOST_UINT16 = 65_535;

class Life {
  private now = FIRST_SECOND;
  private step = 0;
  private chance: Chance;
  private readonly hands: Raised[] = [];
  private readonly sums = new Map<string, Sums>();
  private readonly blocked = new Set<string>();
  private readonly turned = new Set<string>();
  private readonly listed: { account: Address; listed: boolean }[];
  private measure: Token;
  private accountIsThere = false;
  private readonly chain: Eip712Domain;
  private maxExpiryPeriod = 0;

  constructor(
    private readonly stage: Stage,
    private readonly plan: Plan,
    private readonly tally: Tally,
  ) {
    this.chance = new Chance(`${plan.seed}/${plan.life}/start`);
    this.chain = domain(stage.chain.chainId, stage.core);
    this.measure = stage.tokens[0]!;
    this.listed = stage.donees.map((account, at) => ({ account, listed: at !== 3 }));
  }

  private get client() {
    return this.stage.client;
  }

  /* ------------------------------------------------------------- the life */

  async run(): Promise<Mismatch | undefined> {
    const { seed, life, steps, skip } = this.plan;
    const generator = Object.getOwnPropertyDescriptor(globalThis.crypto, "getRandomValues");
    // Everything the SDK draws for itself (seeds, salts) repeats with the life as well.
    Object.defineProperty(globalThis.crypto, "getRandomValues", { configurable: true, value: (bytes: Uint8Array) => this.chance.fill(bytes) });
    try {
      await this.stage.begin();
      this.maxExpiryPeriod = (await readLimits(this.client, this.stage.core)).maxExpiryPeriod;
      await this.start();
      for (this.step = 1; this.step <= steps; ++this.step) {
        this.chance = new Chance(`${seed}/${life}/${this.step}`);
        if (!skip?.has(this.step)) await this.once();
      }
      return undefined;
    } catch (error) {
      if (error instanceof Differs) return { seed, life, step: this.step, what: error.what, said: error.said, was: error.was, detail: error.detail };
      throw Object.assign(new Error(`seed ${seed}, life ${life}, step ${this.step}: ${(error as Error).message}`), { cause: error });
    } finally {
      if (generator) Object.defineProperty(globalThis.crypto, "getRandomValues", generator);
      else delete (globalThis.crypto as { getRandomValues?: unknown }).getRandomValues;
    }
  }

  private async start(): Promise<void> {
    const { stage, chance } = this;
    const [, blocks] = stage.tokens;
    const answersFalse = stage.tokens.find(({ kind }) => kind === "answers-false")!;
    const some = [...stage.strangers, ...stage.people.map(({ address }) => address), stage.donees[1]!];
    for (let left = chance.int(1, 4); left > 0; --left) {
      const account = chance.pick(some);
      this.blocked.add(lower(account));
      await stage.must(stage.owner, { to: blocks!.address, data: encodeFunctionData({ abi: ERC20, functionName: "setBlocked", args: [account, true] }) }, this.now);
      await stage.must(stage.owner, { to: answersFalse.address, data: encodeFunctionData({ abi: ERC20, functionName: "setRefuses", args: [account, true] }) }, this.now);
    }
    if (chance.often(0.45)) {
      this.measure = chance.pick(stage.tokens.filter(({ kind }) => kind !== "no-code"));
      await stage.must(stage.owner, { to: stage.signals, data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "setMeasure", args: [this.measure.address] }) }, this.now);
    }
    await stage.spends(chance.weighted([[2, chance.int(1_000, 60_000)], [3, chance.int(60_000, 260_000)]]));
  }

  private async once(): Promise<void> {
    const { chance } = this;
    if (this.hands.length === 0) return this.raise();
    const answered = this.hands.some((raised) => this.isOpen(raised) && raised.routes.length > 0);
    const measured = this.hands.some(({ state, token }) => state === "thanked" && token === this.measure);
    const thanked = this.hands.some(({ state }) => state === "thanked");
    const step = chance.weighted<() => Promise<void>>([
      [this.hands.length < 3 || !this.hands.some((raised) => this.isOpen(raised)) ? 3 : 0.4, () => this.raise()],
      [4, () => this.answer()],
      [1, () => this.fund()],
      [1, () => this.extend()],
      [answered ? 5 : 0.4, () => this.thank()],
      [1.5, () => this.refund()],
      [answered ? 3.5 : 0.1, () => this.tip()],
      [2, () => this.withdraw()],
      [thanked ? 3 : 0.3, () => this.mint()],
      [measured ? 4 : 0.3, () => this.donate()],
      [3, () => this.downRaiser()],
      [measured ? 2.5 : 0.2, () => this.downGiver()],
      [0.8, () => this.wait()],
      [0.4, () => this.tokenTurns()],
      [0.4, () => this.listChanges()],
      [1.5, () => this.read()],
    ]);
    return step();
  }

  /* ----------------------------------------------------------- comparing */

  private held(what: string, said: unknown, was: unknown, detail: unknown = {}): void {
    const [a, b] = [plain(said), plain(was)];
    if (a.toLowerCase() !== b.toLowerCase()) throw new Differs(what, a, b, plain(detail));
  }

  /** The error a refused call names, in the SDK's words; "token" for anything no contract of ours says. */
  private named(to: Address, { output, stopped }: { output: Hex; stopped?: string | undefined }): string {
    // A reward past 128 bits: Signals refuses it by an error of a library, which its ABI does not list.
    if (same(to, this.stage.signals)) return output === "0x93dafdf1" ? "SafeCastOverflow" : (decodeSignalsError({ data: output }) ?? "token");
    const refusal = decodeCoreError({ data: output });
    if (refusal) return spoken(refusal);
    if (same(to, this.stage.tip)) {
      try {
        const errorName: string = decodeErrorResult({ abi: TIP_ABI, data: output }).errorName;
        if (errorName !== "Error" && errorName !== "Panic") return errorName;
      } catch {
        // Not one of Tip's.
      }
    }
    return output === "0x" && stopped && /gas/i.test(stopped) ? "out of gas" : "token";
  }

  /** Sends one call after the SDK said how it ends, and holds the end to it. */
  private async attempt(kind: string, from: Address, call: Call, said: string, options: { at?: number; gas?: number; detail?: unknown; ask?: boolean } = {}): Promise<Sent> {
    const at = options.at ?? this.now;
    const detail = { from, at, ...(options.detail as object | undefined) };
    // The SDK's own question before a call is sent, where the second asked is the second it runs in.
    if (options.ask && at === this.now && said !== "out of gas" && this.chance.often(0.4)) {
      await this.stage.rpc("evm_setNextBlockTimestamp", [at]); // the estimate asks the next block
      const answer = await simulate(this.client, call, from).then(
        (result) => (result.ok ? "ok" : spoken(result.refusal)),
        // What is no error of Core's is thrown as it came: Tip's and Signals' own names are inside it.
        (error: unknown) => (/revert/i.test(String((error as Error).message)) ? this.named(call.to, { output: revertOf(error) }) : Promise.reject(error as Error)),
      );
      this.held(`${kind}, asked before it is sent`, said, answer, detail);
      this.tally.note("asked before sending", answer === "ok" ? "ok" : "refused");
    }
    const sent = await this.stage.send(from, call, at, options.gas);
    this.now = at;
    const was = sent.ok ? "ok" : this.named(call.to, sent);
    this.tally.note(kind, was.replace(/\(\d+\)$/, ""));
    this.held(kind, said, was, { ...detail, output: sent.output, stopped: sent.stopped });
    return sent;
  }

  /* ------------------------------------------------------------- choices */

  /** The second the next call runs in: often this one, sometimes the very edge of a Hand's time. */
  private when(raised?: Raised): number {
    const { chance } = this;
    if (raised && chance.often(0.08)) {
      const edge = chance.pick([raised.expiry - 1, raised.expiry, raised.expiry + 1]);
      if (edge >= this.now && edge < this.now + 400 * DAY) return edge;
    }
    return this.now + chance.weighted([[4, 0], [3, 1], [3, chance.int(2, 90)]]);
  }

  private person(): Person {
    return this.chance.weighted(this.stage.people.map((person) => [person.kind === "silent" ? 0.25 : person.kind === "key" ? 2 : 1.2, person] as const));
  }

  /** Whoever calls a contract: an account that is not there yet calls nothing, so another does in its place. */
  private caller(wanted: Address = this.person().address): Address {
    const later = this.stage.people.find(({ kind }) => kind === "undeployed")!;
    return !this.accountIsThere && same(wanted, later.address) ? this.stage.people[0]!.address : wanted;
  }

  private payee(raised?: Raised): Address {
    const { chance, stage } = this;
    return chance.weighted<() => Address>([
      [5, () => chance.pick(stage.strangers)],
      [4, () => this.person().address],
      [raised?.token.kind === "calls-payees" ? 6 : 0.6, () => chance.pick(stage.hooks.slice(0, 3)).address],
      [0.5, () => stage.core],
      [0.4, () => stage.tip],
      [0.4, () => stage.signals],
      [0.5, () => raised?.token.address ?? stage.tokens[0]!.address],
      [0.6, () => raised?.hand.raiser ?? stage.owner],
      [0.5, () => chance.pick(stage.donees)],
    ])();
  }

  private isOpen({ state, expiry }: Raised): boolean {
    return state === "open" && expiry > this.now;
  }

  private someHand(prefer: (raised: Raised) => boolean = () => true): Raised {
    const good = this.hands.filter(prefer);
    return this.chance.pick(good.length > 0 && this.chance.often(0.9) ? good : this.hands);
  }

  private rewardIn(token: Token): bigint {
    const { chance } = this;
    const whole = 10n ** BigInt(token.decimals);
    return chance.weighted<() => bigint>([
      [1, () => 0n],
      [2, () => BigInt(chance.pick([1, 2, 99, 100, 101, 199, 9_999, 10_000, 10_001]))],
      [4, () => BigInt(chance.int(1, 5_000)) * whole],
      [3, () => (BigInt(chance.int(1, 500_000)) * whole) / 100n + BigInt(chance.int(0, 1))],
      [2, () => chance.amount(40)],
      [1.5, () => chance.amount(90)],
      [0.5, () => chance.amount(200)],
    ])();
  }

  /* -------------------------------------------------------------- tokens */

  /** What a token takes on top of an amount, or out of it. */
  private fee({ kind, address }: Token, amount: bigint): { sender: bigint; receiver: bigint } {
    const on = !kind.startsWith("late") || this.turned.has(lower(address));
    if (on && kind.endsWith("sender-fee")) return { sender: amount / 10n, receiver: 0n };
    if (on && kind.endsWith("receiver-fee")) return { sender: 0n, receiver: amount / 100n };
    return { sender: 0n, receiver: 0n };
  }

  /**
   * How a transfer that must be exact ends. `measured`: whose balances are looked at. Undefined for
   * a payee that spends gas of its own, which only the gas decides.
   */
  private moves(token: Token, to: Address, amount: bigint, has: bigint, measured: "sender" | "both", from: Address, call: "transfer" | "transferFrom"): string | undefined {
    const { sender, receiver } = this.fee(token, amount);
    if (token.kind === "no-code") return "token";
    if (token.kind === "answers-false" && call === "transfer" && this.blocked.has(lower(to))) return "SafeERC20FailedOperation";
    if (token.kind === "blocks" && this.blocked.has(lower(to))) return "token";
    if (has < amount + sender) return "token";
    if (token.kind === "calls-payees") {
      const hook = this.stage.hooks.find(({ address }) => same(address, to));
      if (hook?.does === "burns") return "token";
      if (hook?.does === "gives-back" && amount >= 2n) return "InexactTransfer";
      if (hook?.does === "spends") return undefined;
    }
    if (sender > 0n || same(from, to) || (measured === "both" && receiver > 0n)) return "InexactTransfer";
    return "ok";
  }

  private async balance(token: Token, who: Address): Promise<bigint> {
    return token.kind === "no-code" ? 0n : (await this.stage.balances(token.address, [who]))[0]!;
  }

  private async allowed(token: Token, from: Address, spender: Address): Promise<bigint> {
    if (token.kind === "no-code") return 0n;
    return this.client.readContract({ address: token.address, abi: ERC20, functionName: "allowance", args: [from, spender] });
  }

  /** Core takes `amount` from `from`, or says why not. */
  private async takesIn(token: Token, from: Address, amount: bigint): Promise<string> {
    const [has, allowed] = await Promise.all([this.balance(token, from), this.allowed(token, from, this.stage.core)]);
    if (allowed < amount) return "token";
    const end = this.moves(token, this.stage.core, amount, has, "both", from, "transferFrom");
    return end ?? "ok";
  }

  /* --------------------------------------------------------- raise and on */

  private describe(): Pick<Raised, "list" | "linkPart" | "publicPart" | "words" | "replyKey" | "author"> & { dataHash: Hex } {
    const { chance, stage } = this;
    const replyKey = chance.hex(32);
    const reply = privateKeyToAddress(replyKey);
    if (chance.often(0.25)) return { dataHash: zeroHash };
    if (chance.often(0.6)) {
      const mode = chance.pick(["public", "unlisted", "hidden"] as const);
      const title = chance.pick(["Who can fix a 1978 Vespa?", "Нужен переводчик\r\nна два часа", "Cafe\u0301 at noon", " x "]);
      const content = chance.often(0.6) ? "In the old town.\r\nCome by five." : undefined;
      const made = describeHand({ mode, title, content, ...(chance.often(0.85) ? { reply } : {}), ...(chance.often(0.3) ? { inbox: chance.hex(32) } : {}) });
      const root = [...(made.publicPart?.statements ?? []), ...(made.linkPart?.statements ?? [])].find((list) => isDataOf(made.dataHash, list))!;
      return {
        dataHash: made.dataHash,
        list: root,
        ...(made.linkPart ? { linkPart: made.linkPart } : {}),
        ...(made.publicPart ? { publicPart: packAttachments(made.publicPart) } : {}),
        words: { title, ...(content === undefined ? {} : { content }) },
        ...(root.some(({ name }) => name === "reply.a1") ? { replyKey } : {}),
      };
    }
    // Any other list: names that sort in odd places, an author, a reply key that may be no address.
    const names = ["a", "author.2", "authoq", "имя", "reply.a", "reply.a1.", "z".repeat(32), "~", "\u{1f91d}"].filter(() => chance.often(0.4));
    const list: Statement[] = names.map((name) => ({ name, value: chance.often(0.1) ? zeroHash : chance.hex(32) }));
    let author: Person | undefined;
    if (chance.often(0.6)) {
      author = chance.pick(stage.people);
      list.push({ name: "author", value: chance.weighted([[8, pad(author.address, { size: 32 })], [1, chance.hex(32)], [0.5, zeroHash]]) });
    }
    if (chance.often(0.7)) list.push({ name: "reply.a1", value: chance.weighted([[8, pad(reply, { size: 32 })], [1, chance.hex(32)], [0.5, zeroHash]]) });
    if (list.length === 0) return { dataHash: chance.hex(32) };
    return { dataHash: dataHashOf(list), list, linkPart: { statements: [list] }, replyKey, ...(author ? { author } : {}) };
  }

  private async raise(): Promise<void> {
    const { chance, stage } = this;
    const from = this.caller();
    const token = chance.often(0.55) ? this.measure : chance.weighted(stage.tokens.map((one) => [one.kind === "calls-payees" ? 5 : one.kind === "no-code" ? 0.4 : 1, one] as const));
    const at = this.when();
    const seed = chance.hex(16);
    const { dataHash, ...told } = this.describe();
    const terms = {
      token: token.address,
      reward: this.rewardIn(token),
      expiry: at + chance.weighted([[0.5, 0], [0.3, -1], [0.6, 1], [1, chance.int(2, 200)], [8, chance.int(1, 180) * DAY], [1, this.maxExpiryPeriod], [0.5, this.maxExpiryPeriod + 1]]),
      rootKey: chance.often(0.02) ? zeroAddress : privateKeyToAddress(keyOfSeed(seed)),
      payoutGasK: chance.weighted([[1, 0], [1, 1], [1, 40], [3, 100], [4, 250], [1, 1_000], [0.5, MOST_UINT16]]),
      minClaimBps: chance.weighted([[3, 7_000], [2, 0], [1, 1], [1, 5_000], [1, 9_999], [1, BPS], [0.5, BPS + 1], [1, chance.int(0, BPS)]]),
      dataHash,
    };
    const { calls } = raiseCalls(stage.core, terms, { allowance: await this.allowed(token, from, stage.core) });
    for (const call of calls.slice(0, -1)) if (token.kind !== "no-code" && !chance.often(0.06)) await stage.must(from, call, this.now);

    const said =
      terms.expiry <= at ? "ExpiryTooEarly"
      : terms.expiry > at + this.maxExpiryPeriod ? "ExpiryTooLate"
      : terms.rootKey === zeroAddress ? "ZeroRootKey"
      : terms.minClaimBps > BPS ? "MinClaimTooHigh"
      : terms.reward === 0n ? "ok"
      : await this.takesIn(token, from, terms.reward);
    const sent = await this.attempt("raise", from, calls.at(-1)!, said, { at, detail: terms, ask: true });
    if (!sent.ok) return;

    const id = await this.client.readContract({ address: stage.core, abi: CORE_ABI, functionName: "handsCount" });
    const hand: Hand = { handId: id, raiser: from, token: token.address, rootKey: terms.rootKey, payoutGasK: terms.payoutGasK, minClaimBps: terms.minClaimBps, dataHash };
    const raised: Raised = {
      id, hand, token, seed, reward: terms.reward, expiry: terms.expiry, closedAt: 0, state: "open", block: sent.blockNumber, ...told, routes: [],
      minted: { raise: false, give: false, shakes: new Set() }, donated: new Set(), downs: { againstRaiser: 0n, againstGiver: false, by: new Set(), made: 0 },
    };
    this.hands.push(raised);
    await this.stands(raised);
  }

  /** The Hand as the SDK reads it is the Hand as it went. */
  private async stands(raised: Raised): Promise<void> {
    const { coreHand, hand, stateAt } = await readHand(this.client, this.stage.core, raised.id);
    const { id, reward, expiry, closedAt, state } = raised;
    this.held("a Hand read back", { ...raised.hand, handId: id, reward, expiry, closedAt }, { ...handOf(coreHand), reward: coreHand.reward, expiry: coreHand.expiry, closedAt: coreHand.closedAt });
    this.held("a Hand's terms read back", raised.hand, hand);
    for (const at of [this.now, expiry - 1, expiry]) this.held("a Hand's state", state === "open" ? (at >= expiry ? "expired" : "open") : state, stateAt(at), { id, at });
  }

  /** What stops an act on a Hand before anything else of it is looked at. */
  private async gate(id: bigint, from: Address, at: number): Promise<string | undefined> {
    const { stateAt, coreHand } = await readHand(this.client, this.stage.core, id);
    const state: HandState = stateAt(at);
    if (state !== "open" && state !== "expired") return "NotOpen";
    if (!same(coreHand.raiser, from)) return "NotRaiser";
    return state === "expired" ? "Expired" : undefined;
  }

  private actor(raised: Raised): Address {
    return this.chance.often(0.92) ? raised.hand.raiser : this.caller();
  }

  private async fund(): Promise<void> {
    const { chance, stage } = this;
    const raised = this.someHand((one) => this.isOpen(one));
    const id = chance.often(0.03) ? 9_999n : raised.id;
    const from = this.actor(raised);
    const at = this.when(raised);
    const amount = this.rewardIn(raised.token);
    const { calls } = fundCalls(stage.core, raised.token.address, id, amount, { allowance: await this.allowed(raised.token, from, stage.core) });
    for (const call of calls.slice(0, -1)) if (raised.token.kind !== "no-code" && !chance.often(0.06)) await stage.must(from, call, this.now);
    const said = (await this.gate(id, from, at)) ?? (amount === 0n ? "ok" : await this.takesIn(raised.token, from, amount));
    const sent = await this.attempt("fund", from, calls.at(-1)!, said, { at, detail: { id, amount }, ask: true });
    if (!sent.ok) return;
    raised.reward += amount;
    await this.stands(raised);
  }

  private async extend(): Promise<void> {
    const { chance } = this;
    const raised = this.someHand((one) => this.isOpen(one));
    const from = this.actor(raised);
    const at = this.when(raised);
    const expiry = chance.weighted([[1, raised.expiry], [2, raised.expiry + 1], [4, raised.expiry + chance.int(1, 100) * DAY], [2, at + this.maxExpiryPeriod], [1, at + this.maxExpiryPeriod + 1]]);
    const said = (await this.gate(raised.id, from, at)) ?? (expiry <= raised.expiry ? "ExpiryTooEarly" : expiry > at + this.maxExpiryPeriod ? "ExpiryTooLate" : "ok");
    const sent = await this.attempt("extend", from, extendCall(this.stage.core, raised.id, expiry), said, { at, detail: { id: raised.id, expiry }, ask: true });
    if (!sent.ok) return;
    raised.expiry = expiry;
    await this.stands(raised);
  }

  private async refund(): Promise<void> {
    const { stage } = this;
    const raised = this.someHand(({ state, expiry }) => state === "open" && expiry < this.now + 30 * DAY);
    const at = this.when(raised);
    const { stateAt } = await readHand(this.client, stage.core, raised.id);
    const state = stateAt(at);
    const said = state === "open" ? "NotExpired" : state === "expired" ? "ok" : "NotOpen";
    const { raiser } = raised.hand;
    const [had, waited] = await Promise.all([this.balance(raised.token, raiser), readPending(this.client, stage.core, raised.token.address, raiser)]);
    const sent = await this.attempt("refund", this.caller(), refundCall(stage.core, raised.id), said, { at, detail: { id: raised.id }, ask: true });
    if (!sent.ok) return;
    raised.state = "refunded";
    raised.closedAt = at;
    await this.stands(raised);
    const receipt = receiptOf(await handLogs(this.client, stage.core, raised.id, { fromBlock: sent.blockNumber }));
    this.held("a refund's receipt", { closedBy: "refund", amount: raised.reward }, { closedBy: receipt.closedBy, amount: receipt.rows[0]!.amount });
    const paid = receipt.rows.some(({ eventName }) => eventName === "Paid");
    const back = paid ? raised.reward - this.fee(raised.token, raised.reward).receiver : 0n;
    this.held("what came back", { back, waits: paid ? 0n : raised.reward }, {
      back: (await this.balance(raised.token, raiser)) - had,
      waits: (await readPending(this.client, stage.core, raised.token.address, raiser)) - waited,
    }, { id: raised.id });
  }

  private async withdraw(): Promise<void> {
    const { chance, stage } = this;
    const raised = this.someHand(({ state, token: { kind } }) => state !== "open" && (kind !== "plain" || this.chance.often(0.2)));
    const { token } = raised;
    // Most often someone something waits for.
    const some = [...stage.strangers, ...stage.people.map(({ address }) => address), ...stage.hooks.map(({ address }) => address), stage.core, stage.tip, stage.signals];
    const sums = await Promise.all(some.map((who) => readPending(this.client, stage.core, token.address, who)));
    const waited = some.filter((_, at) => sums[at]! > 0n);
    if (waited.length === 0 && chance.often(0.75)) return;
    const payee = waited.length > 0 && chance.often(0.95) ? chance.pick(waited) : this.payee(raised);
    const waiting = await readPending(this.client, stage.core, token.address, payee);
    const to = chance.weighted([[5, payee], [4, this.payee(raised)], [0.4, zeroAddress as Address]]);
    const from = this.caller(chance.often(0.75) ? payee : undefined);
    const asked = chance.weighted([[4, waiting], [2, waiting / 2n], [1, 1n], [1, waiting + 1n], [0.4, 0n], [1, chance.amount(40)]]);
    const amount = asked > waiting ? waiting : asked;
    const has = await this.balance(token, stage.core);
    const said =
      !same(to, payee) && !same(from, payee) ? "NotPayee"
      : to === zeroAddress ? "ZeroDestination"
      : waiting === 0n ? "NothingPending"
      : asked === 0n ? "ZeroAmount"
      : (this.moves(token, to, amount, has, "sender", stage.core, "transfer") ?? "ok");
    const had = await this.balance(token, to);
    const sent = await this.attempt("withdraw", from, withdrawCall(stage.core, token.address, payee, to, asked), said, { detail: { token: token.name, payee, to, asked, waiting }, ask: true });
    if (!sent.ok) return;
    this.held("what a withdraw left", { waits: waiting - amount, came: amount - this.fee(token, amount).receiver }, {
      waits: await readPending(this.client, stage.core, token.address, payee),
      came: (await this.balance(token, to)) - had,
    }, { token: token.name, payee, to, asked });
  }

  /* ----------------------------------------------- a route and what ends it */

  private terms(raised: Raised, shakes: number): { shakes: Shake[]; seeds: Hex[]; last?: Address } {
    const { chance } = this;
    const seeds = [raised.seed, ...Array.from({ length: shakes }, () => chance.hex(16))];
    const made: Shake[] = [];
    // The dearest route: every payee burns all the gas it is given, and none is met twice.
    const worst = raised.token.kind === "calls-payees" && shakes < this.stage.burners.length && chance.often(0.4);
    let claimBps = BPS;
    for (let position = 0; position < shakes; ++position) {
      const room = Math.max(0, claimBps - raised.hand.minClaimBps);
      const margin = Math.min(claimBps, chance.weighted([[2.5, 0], [2, 1], [4, chance.int(0, Math.min(room, 1_500))], [1, room], [1, chance.int(0, room)], [0.15, room + 1]]));
      const nobody = margin === 0 && (worst || chance.often(0.75));
      made.push({
        nextKey: privateKeyToAddress(keyOfSeed(seeds[position + 1]!)),
        payee: nobody ? zeroAddress : worst ? this.stage.burners[position]! : this.payee(raised),
        claimBps,
        nextClaimBps: claimBps - margin,
        dataHash: chance.often(0.2) ? chance.hex(32) : zeroHash,
      });
      claimBps -= margin;
    }
    return { shakes: made, seeds, ...(worst ? { last: this.stage.burners[shakes]! } : {}) };
  }

  private async signed(draft: Draft): Promise<{ signedShakes: SignedShake[]; signedGive: SignedGive }> {
    const { hand, shakes, keys, give, giver } = draft;
    const separator = domainSeparator(draft.domain);
    const signedShakes: SignedShake[] = [];
    for (const [position, shake] of shakes.entries()) {
      signedShakes.push({ shake, keySig: await privateKeyToAccount(keys[position] ?? keys[0]!).sign({ hash: digest(separator, shakeHash(hand, shake)) }) });
    }
    const hash = digest(separator, giveHash(hand, give));
    const signed = {
      signedShakes,
      signedGive: { give, keySig: await privateKeyToAccount(keys[shakes.length] ?? keys[0]!).sign({ hash }), giverSig: await this.stage.sign(giver, hash) },
    };
    for (const change of draft.after) change(signed);
    return signed;
  }

  private draft(raised: Raised, shakes: Shake[], seeds: Hex[], giver: Person, last?: Address): Draft {
    const { chance } = this;
    const give: Give = {
      signer: giver.address,
      payee: last ?? (chance.often(0.6) ? giver.address : this.payee(raised)),
      claimBps: shakes.at(-1)?.nextClaimBps ?? BPS,
      routeHash: routeHash(raised.hand, shakes),
      dataHash: chance.often(0.6) ? answerData("I can, tomorrow at ten.", chance.hex(32)).dataHash : zeroHash,
    };
    return { domain: this.chain, hand: raised.hand, shakes, keys: seeds.map(keyOfSeed), give, giver, after: [] };
  }

  private async answer(length?: number): Promise<void> {
    const { chance } = this;
    const raised = this.someHand((one) => this.isOpen(one));
    const count = length ?? chance.weighted([[2, 0], [9, chance.int(1, 4)], [2.5, chance.int(5, 12)], [0.35, chance.int(13, 40)]]);
    const { shakes, seeds, last } = this.terms(raised, count);
    const giver = this.person();
    const draft = this.draft(raised, shakes, seeds, giver, last);
    const route: Route = { ...(await this.signed(draft)), seeds, giver };
    const end = await this.judged(raised, route, "a route and its Give");
    if (end === "ok" || !end.startsWith("InvalidGiverSig")) await this.links(raised, route);
    if (end === "ok") raised.routes.push(route);
    for (let left = count > 12 ? 1 : chance.int(2, 5); left > 0; --left) {
      const { broken, what } = await this.broken(raised, draft);
      await this.judged(raised, { ...broken, seeds, giver }, "a broken route or Give", what);
    }
  }

  /** One to three things wrong with a route or its Give, some before it is signed and some after. */
  private async broken(raised: Raised, whole: Draft): Promise<{ broken: { signedShakes: SignedShake[]; signedGive: SignedGive }; what: string[] }> {
    const { chance, stage } = this;
    const draft: Draft = { ...whole, hand: { ...whole.hand }, shakes: whole.shakes.map((shake) => ({ ...shake })), keys: [...whole.keys], give: { ...whole.give }, after: [] };
    const what: string[] = [];
    const some = () => (draft.shakes.length === 0 ? undefined : chance.int(0, draft.shakes.length - 1));
    const badSignature = (signature: Hex): Hex => {
      const [r, s, v] = [signature.slice(2, 66), BigInt(`0x${signature.slice(66, 130) || "0"}`), signature.slice(130, 132)];
      const word = (value: bigint) => value.toString(16).padStart(64, "0");
      return chance.pick<() => Hex>([
        () => `0x${r}${word(CURVE_ORDER - s)}${v === "1b" ? "1c" : "1b"}`, // the higher s: the same signer
        () => `0x${r}${word(s)}${v === "1b" ? "00" : "01"}`, // v from 0
        () => `0x${r}${word(v === "1c" ? s | (1n << 255n) : s)}`, // ERC-2098
        () => `0x${r}${word(s)}${v === "1b" ? "1c" : "1b"}`, // the other v
        () => `0x${r}${word(s)}${chance.pick(["1d", "ff", "02"])}`,
        () => `0x${r}${word(s ^ 1n)}${v}`,
        () => `0x${word(0n)}${word(s)}${v}`,
        () => `0x${r}${word(0n)}${v}`,
        () => `0x${word(CURVE_ORDER)}${word(s)}${v}`,
        () => `0x${"ff".repeat(32)}${word(s)}${v}`,
        () => `0x${signature.slice(2, -2)}`,
        () => `${signature}00`,
        () => "0x",
        () => chance.hex(65),
        () => `0x${"00".repeat(65)}`,
      ])();
    };
    const change = (kinds: readonly (readonly [number, () => void])[]) => chance.weighted(kinds);
    for (let left = chance.weighted([[6, 1], [2, 2], [1, 3]]); left > 0; --left) {
      change([
        [2, () => { const at = some(); if (at === undefined) return; what.push(`claim of Shake ${at}`); draft.shakes[at]!.claimBps = Math.max(0, Math.min(MOST_UINT16, draft.shakes[at]!.claimBps + chance.pick([-1, 1]))); }],
        [2, () => { const at = some(); if (at === undefined) return; what.push(`next claim of Shake ${at}`); draft.shakes[at]!.nextClaimBps = chance.pick([Math.min(MOST_UINT16, draft.shakes[at]!.claimBps + 1), MOST_UINT16, 0, Math.max(0, draft.shakes[at]!.nextClaimBps - 1)]); }],
        [2, () => { const at = some(); if (at === undefined) return; what.push(`no payee of Shake ${at}`); draft.shakes[at]!.payee = zeroAddress; }],
        [1, () => { const at = some(); if (at === undefined) return; what.push(`Shake ${at} left out`); draft.shakes.splice(at, 1); if (chance.often(0.5)) draft.keys.splice(at, 1); }],
        [1, () => { const at = some(); if (at === undefined) return; what.push(`Shake ${at} twice`); draft.shakes.splice(at, 0, { ...draft.shakes[at]! }); if (chance.often(0.5)) draft.keys.splice(at, 0, draft.keys[at]!); }],
        [1, () => { if (draft.shakes.length < 2) return; what.push("two Shakes in the other order"); [draft.shakes[0], draft.shakes[1]] = [draft.shakes[1]!, draft.shakes[0]!]; }],
        [1, () => { const at = some(); if (at === undefined) return; what.push(`next key of Shake ${at}`); draft.shakes[at]!.nextKey = chance.often(0.3) ? zeroAddress : privateKeyToAddress(chance.hex(32)); }],
        [1.5, () => { const at = chance.int(0, draft.keys.length - 1); what.push(`another key at ${at}`); draft.keys[at] = chance.hex(32); }],
        [1, () => { what.push("the raiser gives"); draft.give.signer = raised.hand.raiser; }],
        [1, () => { what.push("another signer"); draft.give.signer = this.person().address; }],
        [1, () => { what.push("no payee of the Give"); draft.give.payee = zeroAddress; }],
        [2, () => { what.push("claim of the Give"); draft.give.claimBps = chance.pick([Math.max(0, draft.give.claimBps - 1), Math.min(MOST_UINT16, draft.give.claimBps + 1), MOST_UINT16, 0]); }],
        [1, () => { what.push("route of the Give"); draft.give.routeHash = chance.pick([zeroHash, chance.hex(32)]); }],
        [1.5, () => {
          what.push("signed over other terms");
          const other = chance.pick<Partial<Hand>>([{ handId: raised.id + 1n }, { minClaimBps: 0 }, { payoutGasK: 7 }, { dataHash: chance.hex(32) }, { token: stage.tip }, { raiser: stage.tip }, { rootKey: stage.tip }]);
          draft.hand = { ...draft.hand, ...other };
        }],
        [0.7, () => { what.push("signed for another Core"); draft.domain = chance.pick([domain(1, stage.core), domain(stage.chain.chainId, stage.tip), { ...this.chain, version: "signals" }]); }],
        [3, () => { const at = some(); if (at === undefined) return; what.push(`signature of Shake ${at}`); draft.after.push(({ signedShakes }) => { if (signedShakes[at]) signedShakes[at] = { ...signedShakes[at]!, keySig: badSignature(signedShakes[at]!.keySig) }; }); }],
        [2, () => { what.push("the link key's signature of the Give"); draft.after.push(({ signedGive }) => { signedGive.keySig = badSignature(signedGive.keySig); }); }],
        [3, () => { what.push("the giver's signature"); draft.after.push(({ signedGive }) => { signedGive.giverSig = badSignature(signedGive.giverSig); }); }],
      ])();
    }
    // Half the time the Give names the route as it now is, so that a later check is the one that refuses.
    if (chance.often(0.5) && !what.includes("route of the Give")) draft.give.routeHash = routeHash(raised.hand, draft.shakes);
    return { broken: await this.signed(draft), what };
  }

  /** What the SDK says of a route and its Give without sending anything. */
  private async judge(raised: Raised, signedShakes: readonly SignedShake[], signedGive: SignedGive): Promise<{ end: string; hash?: Hex }> {
    try {
      return { end: "ok", hash: await checkGive(this.chain, raised.hand, signedShakes, signedGive, (...asked) => this.ask(...asked)) };
    } catch (error) {
      if (error instanceof Refusal) return { end: error.message };
      throw error;
    }
  }

  private async core(data: Hex): Promise<{ end: string; result?: Hex }> {
    try {
      return { end: "ok", result: await this.stage.rpc<Hex>("eth_call", [{ to: this.stage.core, data, gas: "0x1c9c380" }, "latest"]) };
    } catch (error) {
      const { data } = error as { data?: Hex };
      if (typeof data !== "string") throw error; // a node that did not answer, not a contract that refused
      return { end: this.named(this.stage.core, { output: data }) };
    }
  }

  /**
   * `askSigner`, less the one difference known: to a key with a delegation it says yes to the key's
   * own signature in another form (the higher s, a `v` from 0), and Core says no.
   */
  private async ask(signer: Address, hash: Hex, signature: Hex): Promise<boolean> {
    const yes = await askSigner(this.client)(signer, hash, signature);
    const delegated = this.stage.people.some(({ kind, address }) => kind === "delegated" && same(address, signer));
    if (!yes || !delegated || !same(await recoverAddress({ hash, signature }).catch(() => zeroAddress), signer)) return yes;
    this.tally.note("a delegated key's signature in another form", "yes to the SDK, no to Core");
    return false;
  }

  /** The SDK's word on a route and its Give, held to Core's: each way the SDK has of asking. */
  private async judged(raised: Raised, route: Route, kind: string, what?: string[]): Promise<string> {
    const { client, chain } = this;
    const { signedShakes, signedGive, giver } = route;
    const { hand } = raised;
    const detail = { what, hand, signedShakes, signedGive, giver: giver.kind };
    const refused = (error: unknown): string => {
      if (error instanceof Refusal) return error.message;
      const refusal = decodeCoreError(error);
      if (refusal) return spoken(refusal);
      throw error;
    };

    // As the bytes stand. An account that is not there yet wraps its signature, which only the call the SDK writes unwraps.
    const args = [raised.id, signedShakes, signedGive] as const;
    const core = await this.core(encodeFunctionData({ abi: CORE_ABI, functionName: "checkGive", args }));
    if (giver.kind !== "undeployed") {
      const said = await this.judge(raised, signedShakes, signedGive);
      this.held(kind, said, { end: core.end, ...(core.result ? { hash: core.result } : {}) }, detail);
      const steps = firstFailure(await runSteps(chain, hand, signedShakes, signedGive, (...asked) => this.ask(...asked)));
      this.held(`${kind}, step by step`, steps ? spoken({ name: steps.check, position: steps.position }) : "ok", core.end, detail);
    }

    // As the SDK writes them for Core.
    const written = forCore(signedShakes, signedGive);
    const setup = giver.kind === "undeployed" && !this.accountIsThere ? giver.setup : undefined;
    const said = await this.judge(raised, written.signedShakes, { ...written.signedGive, ...(setup ? { giverSig: signedGive.giverSig } : {}) });
    const onChain = await checkGiveOnChain(client, this.stage.core, raised.id, signedShakes, signedGive, setup).then(() => "ok", refused);
    this.held(`${kind}, as written for Core`, said.end, onChain, detail);
    this.tally.note(kind, onChain.replace(/\(\d+\)$/, ""));

    const offline = await checkRoute(chain, hand, written.signedShakes).then(plain, refused);
    this.held(`${kind}, the route alone`, offline, await checkRouteOnChain(client, this.stage.core, raised.id, signedShakes).then(plain, refused), detail);

    // As a link: what it refuses Core refuses with the same name; what it writes gives the same route back.
    const options: LinkOptions = { canonicalCore: this.stage.core };
    try {
      const link = await encodeGive({ domain: chain, hand, signedShakes, signedGive }, options);
      const opened = await openLink(link, async () => hand, options);
      this.held("a Give link", { signedShakes, signedGive }, { signedShakes: opened.signedShakes, signedGive: opened.signedGive }, detail);
      if (giver.kind !== "undeployed" && core.end !== "InvalidGiverSig") this.held("a Give link that was written", "ok", core.end, detail);
      this.tally.note("a Give as a link", "written");
    } catch (error) {
      if (!(error instanceof LinkError)) throw error;
      const { refusal } = error;
      if (refusal) this.held("why a link was not written", spoken(refusal), refusal.position === undefined ? core.end.replace(/\(\d+\)$/, "") : core.end, { ...detail, error: error.message });
      else if (core.end === "ok") this.held("why a link was not written", error.message, core.end, detail);
      this.tally.note("a Give as a link", refusal ? refusal.name : `${error.code}, no error of Core's named`);
    }
    return onChain;
  }

  private async links(raised: Raised, route: Route): Promise<void> {
    const { chance, chain, stage } = this;
    const { hand } = raised;
    const { signedShakes, seeds } = route;
    const options: LinkOptions = { canonicalCore: chance.often(0.5) ? stage.core : null, ...(raised.publicPart ? { publicPart: raised.publicPart } : {}) };
    const getHand = async () => (await readHand(this.client, stage.core, raised.id)).hand;
    const attachments = raised.linkPart;
    const base = { domain: chain, hand, signedShakes, ...(attachments ? { attachments } : {}) };
    const left = signedShakes.at(-1)?.shake.nextClaimBps ?? BPS;
    let live: Uint8Array;
    try {
      live = await encodeLive({ ...base, seed: seeds.at(-1)! }, options);
    } catch (error) {
      this.held("why a live link was not written", error instanceof LinkError ? error.refusal?.name : String(error), left < hand.minClaimBps ? "BelowMinClaim" : "nothing is wrong", { hand, signedShakes });
      this.tally.note("a live link", "BelowMinClaim");
      return;
    }
    const opened = await openLink(fromText(chance.often(0.5) ? toText(live) : toDigits(live)), getHand, options);
    this.held("a live link", { signedShakes, seed: seeds.at(-1), end: await checkRouteOnChain(this.client, stage.core, raised.id, signedShakes) }, { signedShakes: opened.signedShakes, seed: opened.seed, end: opened.end }, { hand });
    if (raised.words) {
      const words = readDescription(opened);
      const form = (text?: string) => text?.normalize("NFC").replaceAll("\r\n", "\n");
      this.held("a Hand's words", ["attached", form(raised.words.title), form(raised.words.content)], [words.status, words.title, words.content]);
    }
    this.tally.note("a live link", "opened");

    const addressed = await openLink(await encodeAddressed(base, options), getHand, options);
    this.held("an addressed link", { signedShakes, secret: undefined }, { signedShakes: addressed.signedShakes, secret: addressed.linkKey }, { hand });

    // Passed on by the SDK itself: Core takes the longer route too.
    if (signedShakes.length > 12) return;
    const keeps = chance.int(0, Math.max(0, left - hand.minClaimBps));
    const { link } = await passOn(opened, { payee: this.payee(raised), nextClaimBps: left - keeps }, options);
    const next = await openLink(link, getHand, options);
    const { lastKey, claimBps } = await checkRouteOnChain(this.client, stage.core, raised.id, next.signedShakes);
    this.held("a link passed on", { lastKey: privateKeyToAddress(next.linkKey!), claimBps: left - keeps }, { lastKey, claimBps }, { hand });
    this.tally.note("a live link", "passed on");
  }

  /* --------------------------------------------------------------- thank */

  private shares(amount: bigint, signedShakes: readonly SignedShake[], give: Give): Share[] {
    let rest = amount;
    const shares = signedShakes.map(({ shake }) => {
      const margin = marginOf(amount, shake.claimBps, shake.nextClaimBps);
      rest -= margin;
      return { payee: shake.payee, amount: margin };
    });
    return [...shares, { payee: give.payee, amount: rest }];
  }

  private async someRoute(raised: Raised): Promise<Route | undefined> {
    const { chance } = this;
    const from = raised.routes.length > 0 && chance.often(0.95) ? raised : this.hands.find(({ routes }) => routes.length > 0);
    if (!from) return undefined;
    const route = chance.pick(from.routes);
    if (!chance.often(0.08)) return route;
    const { broken } = await this.broken(raised, { domain: this.chain, hand: raised.hand, shakes: route.signedShakes.map(({ shake }) => shake), keys: route.seeds.map(keyOfSeed), give: route.signedGive.give, giver: route.giver, after: [] });
    return { ...route, ...broken };
  }

  private async thank(): Promise<void> {
    const { chance, stage, client, chain } = this;
    const raised = this.someHand((one) => this.isOpen(one) && one.routes.length > 0);
    const route = await this.someRoute(raised);
    if (!route) return;
    const { signedShakes, signedGive, giver } = route;
    const from = this.actor(raised);
    const at = this.when(raised);
    const stated = chance.often(0.4) ? chance.hex(32) : undefined;
    const setup = giver.kind === "undeployed" && !this.accountIsThere ? giver.setup : undefined;
    const written = forCore(signedShakes, signedGive);
    const judged = await this.judge(raised, written.signedShakes, { ...written.signedGive, ...(setup ? { giverSig: signedGive.giverSig } : {}) });
    const said = (await this.gate(raised.id, from, at)) ?? judged.end;

    const calls = thankCalls(stage.core, raised.id, signedShakes, signedGive, { ...(setup ? { setup } : {}), ...(stated ? { dataHash: stated } : {}) }).calls;
    const suffix = chance.often(0.3) ? dataSuffix(["ahand"]) : undefined;
    const call: Call = { ...calls.at(-1)!, ...(suffix ? { data: `${calls.at(-1)!.data}${suffix.slice(2)}` as Hex } : {}) };
    const detail = { id: raised.id, hand: raised.hand, reward: raised.reward, token: raised.token.name, signedShakes, signedGive, giver: giver.kind };
    let gas: number | undefined;
    if (said === "ok") {
      const giverCodeGas = await giverCodeGasOf(client, chain, raised.hand, written.signedGive, setup);
      const worst = worstThankGas(raised.hand, written.signedShakes, written.signedGive, { giverCodeGas, ...(stated ? { dataHash: stated } : {}), ...(suffix ? { dataSuffix: suffix } : {}) });
      this.tally.note("a thank for one transaction", worst.fits ? "fits" : "does not fit");
      if (worst.gasLimit > BLOCK_GAS) return; // more than this chain's block holds
      gas = worst.gasLimit;
    }
    if (setup) {
      await stage.must(this.caller(), setupCall(setup), this.now);
      this.accountIsThere = true;
    }

    const shares = this.shares(raised.reward, signedShakes, signedGive.give);
    const payees = [...new Map([...shares.filter(({ amount }) => amount > 0n).map(({ payee }) => payee), stage.core].map((who) => [lower(who), who])).values()];
    const before = await this.standing(raised.token, payees);
    // What the payouts come to with gas to spare: with the gas the SDK counted they must be the same.
    const spare =
      gas !== undefined && gas < BLOCK_GAS / 1.2
        ? await stage.aside(async () => {
            const sent = await stage.send(from, call, at, BLOCK_GAS);
            return sent.ok ? this.payouts(raised.id, sent.blockNumber) : [];
          })
        : undefined;
    const sent = await this.attempt("thank", from, call, said, { at, detail, ...(gas === undefined ? {} : { gas }), ask: raised.token.kind !== "calls-payees" && giver.kind !== "silent" });
    if (!sent.ok) return;
    if (gas !== undefined) this.tally.nearestGas = Math.max(this.tally.nearestGas, sent.gasUsed / gas);
    raised.state = "thanked";
    raised.closedAt = at;
    raised.thanked = { ...route, signedShakes: written.signedShakes, signedGive: written.signedGive };
    await this.stands(raised);

    const logs = await handLogs(client, stage.core, raised.id, { fromBlock: sent.blockNumber });
    const receipt = receiptOf(logs);
    const named = receipt.rows.filter(({ eventName }) => eventName === "Shaken" || eventName === "Given").map(({ payee, amount }) => ({ payee, amount }));
    this.held("who gets how much", shares, named, detail);
    const other = this.plan.other?.thank?.(raised.reward, signedShakes, signedGive.give);
    if (other) this.held("who gets how much, by the application", other, named, detail);
    const least = this.plan.other?.least;
    if (least) {
      const gets = shares.at(-1)!.amount;
      for (const promised of [least(raised.reward, signedGive.give.claimBps)]) if (gets < promised) this.held("the least a giver was told", promised, gets, detail);
    }
    const payouts = await this.payouts(raised.id, sent.blockNumber);
    if (spare) this.held("the payouts with the gas the SDK counted", spare, payouts, { ...detail, gas });
    // A payout goes through where the token takes it and the Hand gives it gas enough.
    if (raised.hand.payoutGasK >= 100) {
      let has = before.get(lower(stage.core))!.has;
      for (const { eventName, payee, amount } of payouts) {
        const end = this.moves(raised.token, payee, amount, has, "sender", stage.core, "transfer");
        if (end !== undefined) this.held("whether a payout went through", end === "ok" ? "Paid" : "Pending", eventName, { ...detail, payee, amount, end });
        if (eventName === "Paid") has -= amount;
      }
    }
    const after = await this.standing(raised.token, payees);
    for (const payee of payees) {
      const [was, is] = [before.get(lower(payee))!, after.get(lower(payee))!];
      let [came, waits] = [0n, 0n];
      for (const row of payouts) {
        if (same(row.payee, payee)) row.eventName === "Paid" ? (came += row.amount - this.fee(raised.token, row.amount).receiver) : (waits += row.amount);
        if (same(payee, stage.core) && row.eventName === "Paid") came -= row.amount;
      }
      this.held("what a payee has after a thank", { came, waits }, { came: is.has - was.has, waits: is.waits - was.waits }, { ...detail, payee });
    }

    this.held("what a thank left", { giveHash: judged.hash, dataHash: stated ?? zeroHash }, await readThank(client, stage.core, raised.id));
    this.held("whom a thank names", { giveHash: judged.hash, giver: signedGive.give.signer, claimBps: signedGive.give.claimBps, shakesCount: signedShakes.length }, await readThankedGiver(client, stage.core, raised.id));
    this.held("a thank read back from its input", { signedShakes: written.signedShakes, signedGive: written.signedGive }, thankInputOf(call.data, raised.hand, judged.hash!), detail);
  }

  private async payouts(id: bigint, fromBlock: bigint): Promise<{ eventName: string; payee: Address; amount: bigint }[]> {
    const rows = receiptOf(await handLogs(this.client, this.stage.core, id, { fromBlock })).rows;
    return rows.filter(({ eventName }) => eventName === "Paid" || eventName === "Pending").map(({ eventName, payee, amount }) => ({ eventName, payee: payee!, amount: amount! }));
  }

  private async standing(token: Token, who: readonly Address[]): Promise<Map<string, { has: bigint; waits: bigint }>> {
    const has = token.kind === "no-code" ? who.map(() => 0n) : await this.stage.balances(token.address, who);
    const waits = await Promise.all(who.map((payee) => readPending(this.client, this.stage.core, token.address, payee)));
    return new Map(who.map((payee, at) => [lower(payee), { has: has[at]!, waits: waits[at]! }]));
  }

  /* ----------------------------------------------------------------- tip */

  private async tip(): Promise<void> {
    const { chance, stage } = this;
    const raised = this.someHand(({ routes }) => routes.length > 0);
    const route = await this.someRoute(raised);
    if (!route) return;
    const { token } = raised;
    const { signedShakes, signedGive, giver } = route;
    const from = this.caller();
    const amount = this.rewardIn(token);
    const enough = !chance.often(0.06);
    if (token.kind !== "no-code") await stage.must(from, approveCall(token.address, stage.tip, enough ? amount : amount / 2n), this.now);
    let allowed = await this.allowed(token, from, stage.tip);
    let has = await this.balance(token, from);

    const written = forCore(signedShakes, signedGive);
    let said = (await this.judge(raised, written.signedShakes, written.signedGive)).end;
    const stays = (payee: Address) => [from, stage.tip, stage.core].some((one) => same(one, payee));
    const shares = this.shares(amount, signedShakes, signedGive.give).filter((share) => share.amount > 0n && !stays(share.payee));
    const paid = shares.reduce((sum, share) => sum + share.amount, 0n);
    let inexact = false;
    if (said === "ok" && paid === 0n) said = "NothingPaid";
    if (said === "ok" && token.kind === "no-code") said = "token";
    for (const share of said === "ok" ? shares : []) {
      const { sender, receiver } = this.fee(token, share.amount);
      const end = allowed < share.amount ? "token" : (this.moves({ ...token, kind: token.kind.endsWith("fee") ? "plain" : token.kind }, share.payee, share.amount, has - sender, "both", from, "transferFrom") ?? "ok");
      if (end !== "ok" || receiver > 0n) {
        said = end === "ok" ? "InexactTransfer" : end;
        break;
      }
      inexact ||= sender > 0n;
      allowed -= share.amount;
      has -= share.amount + sender;
    }
    // The tipper is measured last, once for the whole tip.
    if (said === "ok" && inexact) said = "InexactTransfer";

    const who = [...new Map([...shares.map(({ payee }) => payee), from].map((one) => [lower(one), one])).values()];
    const before = await this.standing(token, who);
    const detail = { id: raised.id, token: token.name, amount, signedShakes, signedGive, giver: giver.kind };
    const sent = await this.attempt("tip", from, tipCall(stage.tip, raised.id, signedShakes, signedGive, amount), said, { at: this.when(raised), detail, ask: token.kind !== "calls-payees" });
    if (!sent.ok) return;
    const after = await this.standing(token, who);
    for (const one of who) {
      const came = shares.reduce((sum, { payee, amount: share }) => (same(payee, one) ? sum + share : sum), 0n) - (same(one, from) ? paid : 0n);
      this.held("what a tip moved", came, after.get(lower(one))!.has - before.get(lower(one))!.has, { ...detail, who: one });
    }
    const { logs } = await this.client.getTransactionReceipt({ hash: sent.hash });
    const said_ = parseEventLogs({ abi: TIP_ABI, logs });
    const rows = said_.flatMap((log) => (log.eventName === "Tipped" ? [] : [{ payee: log.args.payee, amount: log.args.amount }]));
    this.held("whom a tip names", { paid, shares }, { paid: said_[0]?.eventName === "Tipped" ? said_[0].args.amount : undefined, shares: rows }, detail);
    const other = this.plan.other?.tip?.(amount, signedShakes, signedGive.give, { tipper: from, tip: stage.tip, core: stage.core });
    if (other) this.held("whom a tip names, by the application", other.filter((share) => share.amount > 0n), rows, detail);
  }

  /* ------------------------------------------------------------- Signals */

  private sumsOf(account: Address): Sums {
    const sums = this.sums.get(lower(account)) ?? { counted: 0n, downed: 0n, raise: 0n, shake: 0n, give: 0n, thank: 0n };
    this.sums.set(lower(account), sums);
    return sums;
  }

  private async holds(...accounts: Address[]): Promise<void> {
    for (const account of accounts) {
      const { counted, downed, raise, shake, give, thank } = this.sumsOf(account);
      this.held("what an account holds in Signals", { counted, downed, raise, shake, give, thank, up: rootOf(counted), down: rootOf(downed) }, await readAccountSignals(this.client, this.stage.signals, account), { account });
    }
  }

  /** A Give to show Signals: the thanked one, or sometimes another. */
  private shown(raised: Raised): Give {
    const { chance } = this;
    const route = raised.thanked ?? raised.routes[0] ?? this.hands.find(({ routes }) => routes.length > 0)?.routes[0];
    const give = route?.signedGive.give ?? { signer: this.person().address, payee: this.payee(), claimBps: BPS, routeHash: zeroHash, dataHash: zeroHash };
    return chance.often(0.06) ? { ...give, claimBps: give.claimBps ^ 1 } : give;
  }

  private async isThanked(raised: Raised, give: Give): Promise<boolean> {
    return (await readThank(this.client, this.stage.core, raised.id)).giveHash === giveHash(raised.hand, give);
  }

  /** A consent as Signals judges it: the account's own key, or its code; an account that is not there has neither. */
  private consents(account: Address, by: Person | undefined, whole: boolean): boolean {
    if (!by || !whole || !same(by.address, account) || by.kind === "silent") return false;
    return by.kind !== "undeployed" || this.accountIsThere;
  }

  private async mint(): Promise<void> {
    const { chance, stage, client } = this;
    const raised = this.someHand(({ state }) => state === "thanked");
    const { minted, hand } = raised;
    const from = this.caller();
    const signals = { chainId: stage.chain.chainId, signals: stage.signals };
    const which = chance.pick(["raise", "give", "thank", "thank by its author", "shake", "shake"] as const);
    if (which === "raise") {
      const id = chance.often(0.1) ? 9_999n : raised.id;
      const said = (await readRaiseMinted(client, stage.signals, id)) ? "AlreadyMinted" : id === raised.id ? "ok" : "NotRaised";
      const sent = await this.attempt("mint a raise", from, mintRaiseCall(stage.signals, id), said, { detail: { id } });
      if (!sent.ok) return;
      minted.raise = true;
      this.sumsOf(hand.raiser).raise += 1n;
      return this.holds(hand.raiser);
    }
    const give = this.shown(raised);
    const known = await this.isThanked(raised, give);
    if (which === "give") {
      const said = minted.give ? "AlreadyMinted" : known ? "ok" : "InvalidGive";
      const sent = await this.attempt("mint a give", from, mintGiveCall(stage.signals, raised.id, give), said, { detail: { id: raised.id, give } });
      if (!sent.ok) return;
      minted.give = true;
      this.sumsOf(give.signer).give += 1n;
      return this.holds(give.signer);
    }
    if (which === "shake") {
      const shakes = (raised.thanked?.signedShakes ?? []).map(({ shake }) => shake);
      const position = chance.often(0.08) ? shakes.length : chance.int(0, Math.max(0, shakes.length - 1));
      const cut = shakes.length > 0 && chance.often(0.06);
      const route = cut ? shakes.slice(0, -1) : shakes;
      const shaker = route[position]?.payee;
      const by = stage.people.find(({ address }) => shaker !== undefined && same(address, shaker));
      const whole = !chance.often(0.12);
      const asked = shaker === undefined ? undefined : hashTypedData(shakerTypedData(signals, hand, { account: shaker, position: whole ? position : position + 1, nextKey: route[position]!.nextKey }));
      const consent = by && asked ? await stage.sign(by, asked, { wrap: false }) : "0x";
      const sender = this.caller(shaker !== undefined && chance.often(0.4) ? shaker : from);
      const said =
        !known ? "InvalidGive"
        : position >= route.length || routeHash(hand, route) !== give.routeHash ? "InvalidRoute"
        : shaker === zeroAddress || same(shaker!, hand.raiser) ? "NoShaker"
        : (await readShakeMinted(client, stage.signals, raised.id, shaker!)) ? "AlreadyMinted"
        : same(sender, shaker!) || this.consents(shaker!, by, whole) ? "ok"
        : "NoConsent";
      if (sender === zeroAddress) return;
      const sent = await this.attempt("mint a shake", sender, mintShakeCall(stage.signals, raised.id, give, route, position, consent), said, { detail: { id: raised.id, position, shaker, by: by?.kind, whole } });
      if (!sent.ok) return;
      this.sumsOf(shaker!).shake += 1n;
      minted.shakes.add(lower(shaker!));
      return this.holds(shaker!);
    }

    const statements = raised.list && chance.often(0.1) ? raised.list.slice(1) : (raised.list ?? []);
    const list = signalsListOf(statements);
    const isData = isDataOf(hand.dataHash, statements);
    if (which === "thank") {
      const said =
        minted.asker ? "AlreadyMinted"
        : !known ? "InvalidGive"
        : hand.dataHash !== zeroHash && !isData ? "NotTheData"
        : hand.dataHash !== zeroHash && namesAuthor(list) ? "AuthorNamed"
        : "ok";
      const sent = await this.attempt("mint a thank", from, mintThankCall(stage.signals, raised.id, give, list), said, { detail: { id: raised.id, list } });
      if (sent.ok) await this.askerIs(raised, hand.raiser, give.signer);
      return;
    }
    const value = list.values[list.names.indexOf(AUTHOR_NAME)];
    const named = value !== undefined && /^0x0{24}/.test(value) && value !== zeroHash ? (`0x${value.slice(26)}` as Address) : undefined;
    const whole = !chance.often(0.12);
    const asked = hashTypedData(authorTypedData(signals, whole ? hand : { ...hand, handId: raised.id + 1n }));
    const consent = raised.author ? await stage.sign(raised.author, asked, { wrap: false }) : "0x";
    const sender = this.caller(named && chance.often(0.4) ? named : from);
    const said =
      minted.asker ? "AlreadyMinted"
      : !known ? "InvalidGive"
      : !isData ? "NotTheData"
      : value === undefined ? "NoAuthor"
      : named === undefined ? "NotAnAddress"
      : !same(sender, named) && !this.consents(named, raised.author, whole) ? "NoConsent"
      : same(named, give.signer) ? "AuthorIsGiver"
      : "ok";
    const data = encodeFunctionData({ abi: SIGNALS_ABI, functionName: "mintThankByAuthor", args: [raised.id, give, list.names, list.values, consent] });
    const sent = await this.attempt("mint a thank by its author", sender, { to: stage.signals, data }, said, { detail: { id: raised.id, list, author: raised.author?.kind, whole } });
    if (sent.ok) await this.askerIs(raised, named!, give.signer);
  }

  private async askerIs(raised: Raised, asker: Address, giver: Address): Promise<void> {
    raised.minted.asker = asker;
    this.sumsOf(asker).thank += 1n;
    if (!raised.minted.give) this.sumsOf(giver).give += 1n;
    raised.minted.give = true;
    await this.holds(asker, giver);
    this.held("who asked", asker, await readAsker(this.client, this.stage.signals, raised.id));
  }

  /** The measure leaves `from` for a donee exactly, or why not. */
  private async pays(from: Address, to: Address, amount: bigint): Promise<string> {
    const [has, allowed] = await Promise.all([this.balance(this.measure, from), this.allowed(this.measure, from, this.stage.signals)]);
    if (allowed < amount) return "token";
    return this.moves(this.measure, to, amount, has, "both", from, "transferFrom") ?? "ok";
  }

  private async donate(): Promise<void> {
    const { chance, stage, client } = this;
    const raised = this.someHand(({ state, token }) => state === "thanked" && token === this.measure);
    const give = this.shown(raised);
    const known = await this.isThanked(raised, give);
    const asker = askingSideOf(raised.hand, await readAsker(client, stage.signals, raised.id));
    const from = this.caller(chance.weighted([[5, asker ?? raised.hand.raiser], [5, give.signer], [1, this.person().address]]));
    const side = same(from, give.signer) ? "giving" : "asking";
    const doneeId = chance.weighted([[5, 1], [3, 2], [2, 3], [0.5, 4], [0.3, 0], [0.3, 77]]);
    const donee = this.listed[doneeId - 1];
    const amount = donationOf(raised.reward);
    // The mint first, where the SDK says it is needed and the raiser can make it.
    const inOrder = donationCalls({
      measure: raised.token.address, signals: stage.signals, handId: raised.id, give, doneeId: BigInt(doneeId), reward: raised.reward,
      allowance: await this.allowed(raised.token, from, stage.signals),
    });
    const short = chance.often(0.05) && amount > 0n;
    for (const { step, call } of inOrder) if (step === "approve" && raised.token.kind !== "no-code") await stage.must(from, short ? approveCall(raised.token.address, stage.signals, amount - 1n) : call, this.now);

    const { donation } = await readDonation(client, stage.signals, raised.id, side);
    let said: string;
    if (donation) said = "AlreadyDonated";
    else if (!known) said = "InvalidGive";
    else if (raised.token !== this.measure) said = "TokenNotMeasure";
    else if (side === "asking" && !asker) said = "AskerNotRecorded";
    else if (side === "asking" && !same(asker!, from)) said = "NotADonor";
    else if (!donee?.listed) said = "UnlistedDonee";
    else if (same(donee.account, raised.hand.raiser)) said = "DoneeIsRaiser";
    else if (side === "asking" && same(donee.account, asker!)) said = "DoneeIsAsker";
    else if (same(donee.account, give.signer)) said = "DoneeIsGiver";
    else if (amount === 0n) said = "NoReward";
    else said = await this.pays(from, donee.account, amount);
    // Signals keeps what reached a donee in 128 bits, which the SDK does not look at.
    if (said === "ok" && (amount * 1_000_000n) / 10n ** BigInt(this.measure.decimals) >= 1n << 128n) said = "SafeCastOverflow";

    const had = donee ? await this.balance(this.measure, donee.account) : 0n;
    const detail = { id: raised.id, reward: raised.reward, amount, side, doneeId, measure: this.measure.name };
    const sent = await this.attempt("donate", from, inOrder.at(-1)!.call, said, { detail });
    if (!sent.ok) return;
    raised.donated.add(side);
    const counts = donationCounts(amount, this.measure.decimals, side);
    this.sumsOf(give.signer).counted += counts.giving;
    this.held("what reached a donee", amount, (await this.balance(this.measure, donee!.account)) - had, detail);
    this.held("a donation read back", { doneeId, reached: (amount * 1_000_000n) / 10n ** BigInt(this.measure.decimals) }, (await readDonation(client, stage.signals, raised.id, side)).donation, detail);
    if (side === "asking") {
      this.sumsOf(asker!).counted += counts.asking;
      if (raised.minted.asker) await this.holds(asker!, give.signer);
      else await this.askerIs(raised, asker!, give.signer);
      return;
    }
    if (!raised.minted.give) this.sumsOf(give.signer).give += 1n;
    raised.minted.give = true;
    await this.holds(give.signer);
  }

  private async paidBy(from: Address, marked: Address, takes: DownPrice, payment: DownPayment): Promise<string> {
    if (payment.byCounted) return this.sumsOf(from).counted < takes.weight ? "NotEnoughCounted" : "ok";
    const donee = this.listed[Number(payment.doneeId) - 1];
    if (!donee?.listed) return "UnlistedDonee";
    if (same(donee.account, marked) || same(donee.account, from)) return "DoneeInvolved";
    return this.pays(from, donee.account, takes.amount);
  }

  private payment(from: Address): DownPayment {
    const { chance } = this;
    if (chance.often(this.sumsOf(from).counted > 0n ? 0.5 : 0.1)) return { byCounted: true };
    return { byCounted: false, doneeId: BigInt(chance.weighted([[5, 1], [3, 2], [2, 3], [0.5, 4]])) };
  }

  /** Sends a Down after its approval and holds what it took and marked to what the SDK said it would. */
  private async down(kind: string, raised: Raised, from: Address, marked: Address, call: Call, said: string, takes: DownPrice | undefined, base: bigint, payment: DownPayment, at: number, detail: object): Promise<void> {
    const { stage, client } = this;
    const donee = payment.byCounted ? undefined : this.listed[Number(payment.doneeId) - 1];
    const had = donee ? await this.balance(this.measure, donee.account) : 0n;
    const sent = await this.attempt(kind, from, call, said, { at, detail: { id: raised.id, takes, payment, measure: this.measure.name, ...detail } });
    if (!sent.ok) return;
    this.sumsOf(marked).downed += takes!.weight;
    if (payment.byCounted) this.sumsOf(from).counted -= takes!.weight;
    else this.held("what a Down paid", takes!.amount, (await this.balance(this.measure, donee!.account)) - had, detail);
    raised.downs.made += 1;
    await this.holds(marked, from);
    const logs = await readDowns(client, stage.signals, raised.id, { fromBlock: raised.block });
    this.held("how many Downs a Hand has", raised.downs.made, logs.length);
    const { amount, weight, base: priced, byCounted, doneeId, to } = logs.at(-1)!;
    this.held("a Down read back", { ...takes, base, byCounted: payment.byCounted, doneeId: payment.byCounted ? 0n : payment.doneeId, to: marked }, { amount, weight, base: priced, byCounted, doneeId, to }, detail);
  }

  private async approveDown(raised: Raised, from: Address, takes: DownPrice | undefined, payment: DownPayment, call: Call): Promise<void> {
    if (!takes || raised.token.kind === "no-code") return;
    for (const one of downCalls({ measure: this.measure.address, signals: this.stage.signals, amount: takes.amount, payment, down: call }).slice(0, -1)) {
      if (!this.chance.often(0.04)) await this.stage.must(from, one, this.now);
    }
  }

  /** A second a Down is made in: mostly when its Hand has ended, sometimes at the edges of the thirty days. */
  private whenEnded(raised: Raised): number {
    const { chance } = this;
    const end = raised.closedAt !== 0 && raised.closedAt < raised.expiry ? raised.closedAt : raised.expiry;
    if (end > this.now && chance.often(0.6)) return end + chance.weighted([[2, 0], [3, 5], [1, -1]]);
    if (end <= this.now && chance.often(0.15)) return Math.max(this.now, end + 30 * DAY + chance.pick([0, 1]));
    return this.now + chance.pick([0, 0, 1]);
  }

  private async downRaiser(): Promise<void> {
    const { chance, stage, client } = this;
    const raised = this.someHand(({ replyKey, token, expiry, closedAt }) => replyKey !== undefined && token === this.measure && (closedAt !== 0 ? Math.min(closedAt, expiry) + 30 * DAY > this.now : expiry < this.now + 60 * DAY && expiry + 30 * DAY > this.now));
    const { hand } = raised;
    const at = this.whenEnded(raised);
    const from = this.caller(chance.weighted([[9, this.person().address], [0.7, hand.raiser], [0.7, raised.thanked?.signedGive.give.signer ?? hand.raiser]]));
    const reward = chance.weighted([[5, raised.reward], [2, raised.reward / 2n], [2, raised.reward / 3n], [0.5, raised.reward + 1n], [0.4, 0n], [1, chance.amount(40)]]);
    const fields = { chainId: stage.chain.chainId, signals: stage.signals, handId: raised.id, giver: from, reward, dataHash: hand.dataHash };
    const wrong = chance.weighted([[12, "nothing"], [0.5, "key"], [0.5, "giver"], [0.5, "reward"], [0.5, "form"], [0.5, "list"]] as const);
    let sig: Hex = await signReply(wrong === "key" || !raised.replyKey ? chance.hex(32) : raised.replyKey, { ...fields, ...(wrong === "giver" ? { giver: stage.tip } : {}), ...(wrong === "reward" ? { reward: reward + 1n } : {}) });
    if (wrong === "form") sig = chance.pick<Hex>([sig.slice(0, -2) as Hex, `${sig.slice(0, 130)}${sig.endsWith("1b") ? "00" : "01"}` as Hex, "0x", `0x${"00".repeat(65)}`]);
    const statements = wrong === "list" ? (raised.list ?? []).slice(1) : (raised.list ?? []);
    const reply = signalsReplyOf({ reward, sig, statements });

    // The reply alone, as a giver's application judges it before it says anything.
    const key = readDescriptionOf(hand, { statements: [statements], texts: [] }).reply;
    const thankedGiver = await readThankedGiver(client, stage.core, raised.id);
    const judged =
      !isDataOf(hand.dataHash, statements) ? "NotTheData"
      : key === undefined ? "NoReplyKey"
      : !(await checkReply(key, fields, sig)) ? "NotReplied"
      : reward > raised.reward ? "ImpossibleReward"
      : same(from, hand.raiser) || (thankedGiver && same(from, thankedGiver.giver)) ? "CannotDownRaiser"
      : (await readRaiserDownedBy(client, stage.signals, raised.id, from)) ? "AlreadyDowned"
      : "ok";
    const asked = await checkReplyOnChain(client, { signals: stage.signals, handId: raised.id, giver: from }, reply);
    const detail = { hand, reward: raised.reward, reply, wrong, from, at };
    this.held("a signed reply", judged, asked.ok ? "ok" : asked.error, detail);
    this.tally.note("a signed reply", judged);

    const byWhole = chance.often(0.4);
    const { room, taken } = await readRoom(client, { signals: stage.signals, core: stage.core, handId: raised.id });
    const base = raiserDownBase(reward, raised.reward, byWhole);
    const takes = raiserDownTakes(base, room, this.measure.decimals);
    const payment = this.payment(from);
    const call = downRaiserCall(stage.signals, raised.id, reply, { payment, textHash: chance.hex(32), byWhole });
    if (judged === "ok") await this.approveDown(raised, from, takes, payment, call);
    const window = downWindowAt(raised, at);
    const said =
      window === "missing" || window === "before" ? "NotEnded"
      : window === "late" ? "DownTooLate"
      : raised.token !== this.measure ? "TokenNotMeasure"
      : judged !== "ok" ? judged
      : room === 0n ? "NoRoom"
      : !takes ? "ZeroDown"
      : taken + takes.amount >= 1n << 128n ? "SafeCastOverflow"
      : await this.paidBy(from, hand.raiser, takes, payment);
    const made = raised.downs.made;
    await this.down("a Down on a raiser", raised, from, hand.raiser, call, said, takes, base, payment, at, { ...detail, byWhole, room });
    if (raised.downs.made === made) return;
    raised.downs.againstRaiser += takes!.amount;
    raised.downs.by.add(lower(from));
    this.held("what Downs took of a Hand", { againstRaiser: raised.downs.againstRaiser, againstGiver: raised.downs.againstGiver }, await readHandDowns(client, stage.signals, raised.id));
  }

  private async downGiver(): Promise<void> {
    const { chance, stage, client } = this;
    const raised = this.someHand(({ state, token }) => state === "thanked" && token === this.measure);
    const give = this.shown(raised);
    const known = await this.isThanked(raised, give);
    const at = this.whenEnded(raised);
    const asker = askingSideOf(raised.hand, await readAsker(client, stage.signals, raised.id));
    const from = this.caller(chance.often(0.88) ? (asker ?? raised.hand.raiser) : undefined);
    const takes = giverDownPrice(raised.reward, this.measure.decimals);
    const payment = this.payment(from);
    const call = downGiverCall(stage.signals, raised.id, give, { payment, textHash: zeroHash });
    if (known) await this.approveDown(raised, from, takes, payment, call);
    const window = downWindowAt(raised, at);
    const { againstGiver } = await readHandDowns(client, stage.signals, raised.id);
    const said =
      !known ? "InvalidGive"
      : !asker ? "AskerNotRecorded"
      : !same(asker, from) ? "NotAsker"
      : raised.token !== this.measure ? "TokenNotMeasure"
      : window === "before" || window === "missing" ? "NotEnded"
      : window === "late" ? "DownTooLate"
      : againstGiver ? "AlreadyDowned"
      : !takes ? "ZeroDown"
      : await this.paidBy(from, give.signer, takes, payment);
    const made = raised.downs.made;
    await this.down("a Down on a giver", raised, from, give.signer, call, said, takes, raised.reward, payment, at, { reward: raised.reward });
    if (raised.downs.made !== made) raised.downs.againstGiver = true;
  }

  /* ------------------------------------------------- time, tokens, readers */

  private async wait(): Promise<void> {
    const { chance } = this;
    const raised = this.someHand();
    const at = chance.pick([this.now + chance.int(1, 20) * DAY, raised.expiry - 1, raised.expiry, raised.expiry + 30 * DAY]);
    if (at <= this.now || at > this.now + 230 * DAY) return;
    await this.stage.rpc("evm_setNextBlockTimestamp", [at]);
    await this.stage.rpc("evm_mine", []);
    this.now = at;
  }

  /** A token that takes a fee from now on, or stops: Core's payouts change with it. */
  private async tokenTurns(): Promise<void> {
    const token = this.chance.pick(this.stage.tokens.filter(({ kind }) => kind.startsWith("late")));
    const on = !this.turned.has(lower(token.address));
    await this.stage.must(this.stage.owner, { to: token.address, data: encodeFunctionData({ abi: ERC20, functionName: "setFeeOn", args: [on] }) }, this.now);
    if (on) this.turned.add(lower(token.address));
    else this.turned.delete(lower(token.address));
  }

  private async listChanges(): Promise<void> {
    const { chance, stage } = this;
    if (chance.often(0.5) && this.listed.filter(({ listed }) => listed).length > 1) {
      const at = this.listed.findIndex(({ listed }) => listed);
      await stage.must(stage.owner, { to: stage.signals, data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "removeDonee", args: [BigInt(at + 1)] }) }, this.now);
      this.listed[at]!.listed = false;
    } else {
      const account = chance.pick([...stage.donees, this.person().address]);
      await stage.must(stage.owner, { to: stage.signals, data: encodeFunctionData({ abi: SIGNALS_ABI, functionName: "addDonee", args: [account] }) }, this.now);
      this.listed.push({ account, listed: true });
    }
    this.held("the donees", this.listed.flatMap(({ account, listed }, at) => (listed ? [{ doneeId: at + 1, account }] : [])), await readDonees(this.client, stage.signals));
  }

  private async read(): Promise<void> {
    const { stage, client } = this;
    const raised = this.someHand(({ state }) => state !== "open");
    await this.stands(raised);
    this.held("a number no Hand has", "missing", (await readHand(client, stage.core, 9_999n)).stateAt(this.now));
    this.held("the seconds a Down is taken in", (() => {
      const end = raised.closedAt !== 0 && raised.closedAt < raised.expiry ? raised.closedAt : raised.expiry;
      return { end, windowEnd: end + 30 * DAY };
    })(), await readDownWindow(client, stage.core, raised.id));
    const record = await collectRecord(client, stage.core, raised.id, { readBetween: true });
    const { factory, salt, initcodeHash } = stage.chain;
    const checks = await passportOf(record, { coreBuild: { factory, salt, initcodeHash } });
    this.held("a passport's checks that fail", [], checks.filter(({ verdict }) => verdict === false).map(({ id, expected, actual }) => ({ id, expected, actual })), { hand: raised.hand, state: raised.state, token: raised.token.name });
    if (raised.thanked) {
      const back = routeOf(record);
      this.held("a route read back from the events", { shakes: raised.thanked.signedShakes.map(({ shake }) => shake), give: raised.thanked.signedGive.give }, { shakes: back?.shakes, give: back?.give });
    }
    this.tally.note("a passport", raised.state);
  }

  /* ----------------------------------------------------- the longest route */

  /** The longest route the SDK writes, signed and sent as a real transaction; two Shakes more no transaction carries. */
  async longest(): Promise<void> {
    const { stage, chain, client } = this;
    const raiser = stage.people[0]!;
    const seed = this.chance.hex(16);
    const token = stage.tokens[0]!;
    const terms = { token: token.address, reward: 1_000_003n, expiry: this.now + DAY, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK: 0, minClaimBps: 0, dataHash: zeroHash };
    for (const call of raiseCalls(stage.core, terms).calls) await stage.must(raiser.address, call, this.now);
    const id = await client.readContract({ address: stage.core, abi: CORE_ABI, functionName: "handsCount" });
    const hand: Hand = { handId: id, raiser: raiser.address, token: token.address, rootKey: terms.rootKey, payoutGasK: 0, minClaimBps: 0, dataHash: zeroHash };
    const seeds = [seed, ...Array.from({ length: LONGEST_ROUTE + 2 }, () => this.chance.hex(16))];
    const all: Shake[] = seeds.slice(1).map((next, at) => ({ nextKey: privateKeyToAddress(keyOfSeed(next)), payee: stage.strangers[at % 4]!, claimBps: BPS - at, nextClaimBps: BPS - at - 1, dataHash: this.chance.hex(32) }));
    for (const shakes of [all, all.slice(0, LONGEST_ROUTE)]) {
      const giver = stage.people[1]!;
      const give: Give = { signer: giver.address, payee: giver.address, claimBps: shakes.at(-1)!.nextClaimBps, routeHash: routeHash(hand, shakes), dataHash: this.chance.hex(32) };
      const { signedShakes, signedGive } = await this.signed({ domain: chain, hand, shakes, keys: seeds.map(keyOfSeed), give, giver, after: [] });
      const call = thankCalls(stage.core, id, signedShakes, signedGive).calls[0]!;
      const worst = worstThankGas(hand, signedShakes, signedGive);
      const raw = await privateKeyToAccount(raiser.key).signTransaction({
        type: "eip1559", chainId: chain.chainId, nonce: await client.getTransactionCount({ address: raiser.address }), to: stage.core, data: call.data, gas: BigInt(worst.gasLimit), maxFeePerGas: 10n ** 10n, maxPriorityFeePerGas: 1n,
      });
      const bytes = (raw.length - 2) / 2;
      const carried = shakes.length <= LONGEST_ROUTE;
      this.held("whether a transaction carries the route", carried, bytes <= TX_BYTES_LIMIT, { shakes: shakes.length, bytes });
      if (!carried) {
        this.held("whether the SDK says it fits", false, worst.fits, { shakes: shakes.length });
        await encodeGive({ domain: chain, hand, signedShakes, signedGive }, { canonicalCore: stage.core }).then(
          () => this.held("a link of a route too long", "refused", "written"),
          (error: unknown) => this.held("a link of a route too long", "too-long", (error as LinkError).code),
        );
        continue;
      }
      const link = await encodeGive({ domain: chain, hand, signedShakes, signedGive }, { canonicalCore: stage.core });
      this.held("the longest route as a link", signedShakes, (await openLink(fromText(toText(link)), async () => hand, { canonicalCore: stage.core })).signedShakes);
      const hash = await stage.rpc<Hex>("eth_sendRawTransaction", [raw]);
      const { status, gasUsed, blockNumber } = await client.waitForTransactionReceipt({ hash, pollingInterval: 50 });
      this.held("the longest route thanked", "success", status, { gasUsed, gasLimit: worst.gasLimit });
      this.tally.nearestGas = Math.max(this.tally.nearestGas, Number(gasUsed) / worst.gasLimit);
      const rows = receiptOf(await handLogs(client, stage.core, id, { fromBlock: blockNumber })).rows.filter(({ eventName }) => eventName === "Shaken" || eventName === "Given");
      this.held("who gets how much on the longest route", this.shares(terms.reward, signedShakes, give), rows.map(({ payee, amount }) => ({ payee, amount })));
      this.tally.note("the longest route", `${shakes.length} Shakes thanked`);
    }
  }
}

/** Plays one life; a mismatch is where it stopped. */
export function live(stage: Stage, plan: Plan, tally = new Tally()): Promise<Mismatch | undefined> {
  return new Life(stage, plan, tally).run();
}

/** Plays the life of the longest route. */
export async function longestRoute(stage: Stage, plan: Omit<Plan, "steps">, tally: Tally): Promise<Mismatch | undefined> {
  await stage.begin();
  const life = new Life(stage, { ...plan, steps: 0 }, tally);
  try {
    await life.longest();
    return undefined;
  } catch (error) {
    if (!(error instanceof Differs)) throw error;
    return { seed: plan.seed, life: plan.life, step: 0, what: error.what, said: error.said, was: error.was, detail: error.detail };
  }
}

/** The shortest life that still shows the same mismatch: steps are left out one by one while it does. */
export async function shortest(stage: Stage, plan: Plan, found: Mismatch): Promise<{ found: Mismatch; steps: number[] }> {
  const skip = new Set<number>();
  let last = found;
  for (let step = found.step - 1; step >= 1; --step) {
    const again = await live(stage, { ...plan, steps: found.step, skip: new Set([...skip, step]) }).catch(() => undefined);
    if (again?.what !== found.what || again.step !== found.step) continue;
    skip.add(step);
    last = again;
  }
  return { found: last, steps: Array.from({ length: found.step }, (_, at) => at + 1).filter((step) => !skip.has(step)) };
}
