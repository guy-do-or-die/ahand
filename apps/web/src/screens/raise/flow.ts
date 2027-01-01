import { approveCall, chainNow, DescriptionTooLarge, describeHand, inboxSecretOf, postSecretOf, replyAddressOf, replySecretOf, keyOfSeed, newSeed, normalizeText, raiseCall, readHand, rootKeyOf, rootSeedOf, type Call, type CoreRefusal, type Described, type LinkOptions } from "@ahand/sdk";
import { messageIdOf, PUBLIC_PART_MAX_CHARS } from "@ahand/sdk/app";
import { erc20Abi, getAddress, isAddressEqual, type Address, type Hex, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";

import { answered } from "../../store/answered";
import { all, dropSeed, get, handKey, lockSeed, openSeed, ownerKey, put, remove, reserveNumber, stampSeed, takeDeviceStoreKey, type HandRecord, type Mode } from "../../store/db";
import { openKeptStore, ownKeyHere, repeatsOnDevice, unlock, unlockedFor, masterFor, type KeysSigner, type Unlocked, type UnlockOutcome } from "../../store/keys";
import { approvalProbe, raisedProbe } from "../../wallet/effects";
import { lookAgain, nonceWent } from "../../wallet/send";
import type { Intent, Probe, SendResult, StepInfo, TypedOutcome } from "../../wallet";
import { assertNewRoot, expiryFor, inboxKeyOf, MAX_DETAILS, MAX_TITLE, raisedIn, weigh, writeLinks, type Raised, type Weighed, type Written } from "./link";
import { watchKey } from "../../notify";
import type { ListKind } from "../../config/schema";
import type { ListSecrets } from "../../lists";

/** What the device keeps of a raise: the store's record (with `batchId` while a batch has no hash yet). */
export type RaiseRecord = HandRecord;

/**
 * The flow behind the raise swipe, in this order:
 * the words fit (their caps, and the address before `#`); the money is there; the keys confirmation (asked twice the first time an account raises on this
 * device, the verdict kept in `books`); the Hand number reserved before anything is derived; the
 * root seed and inbox secret derived (or, for an account whose confirmations differ, made fresh
 * and locked on the device before sending); the root key checked to be new on this device;
 * the description; the intent kept; then approve (skipped when not needed) and raise through
 * `useSend`, which tries the calls first; the raise's nonce kept before the wallet is asked, and its
 * hash, or the id of the batch that carries it, before waiting. From that moment the record is
 * never deleted here: only the chain's own answer ends it (a receipt, or its nonce gone to another
 * transaction with no `Raised` of its own). On the receipt: the Hand from its own `Raised` log, the
 * first link in the mode's shape.
 *
 * A raise whose wallet answer is lost, whose hash is replaced (a speed-up) or dropped is never
 * forgotten and never sent again: its record keeps the account, the nonce, the block, the root
 * key and the dataHash, and `resumeRaise` settles it by the nonce and the raise's own `Raised` log.
 * Found: it lands and its link is shown. Not found once the nonce moved on:
 * the record is marked dropped, the locked copy goes, and the form is free again.
 *
 * No React here: the screen passes its ports (the wallet's answers, the sender).
 */

export interface Draft {
  title: string;
  content: string;
  /** In the token's smallest units; zero is a hand with no reward. */
  reward: bigint;
  days: number;
  mode: Mode;
  minClaimBps: number;
  payoutGasK: number;
}

export interface RaiseContext {
  client: PublicClient;
  chainId: number;
  core: Address;
  token: Address;
  maxExpiryPeriod: number;
  site: string;
  options: LinkOptions;
  /** The kinds of open list a public Hand is offered to (config `lists`): a public raise also makes its key for each. */
  lists?: readonly ListKind[];
}

export type Step = "keys" | "allow" | "raise";

export interface Ports {
  raiser: Address;
  /** The account the wallet has connected now: a change stops the raise before the next send. */
  account(): Promise<Address | undefined>;
  /** The keys confirmation, through the wallet (store/keys.ts). */
  signKeys: KeysSigner;
  /** Whether the account's keys that are open are its latest (store/copies.ts `latestKeys`); not asked where nothing says. */
  latestKeys?: () => Promise<"latest" | "changed" | "jammed">;
  send(
    calls: readonly Call[],
    options: { onIntent: (intent: Intent) => Promise<void>; steps: readonly StepInfo[]; between: (step: number, of: number) => Promise<boolean>; after?: Intent },
  ): Promise<SendResult>;
  onStep(step: Step, of: number): void;
  /**
   * Gas is paid in USDC (wallet/state.ts `usdcGas`): the approve and the raise go as one step, and
   * the balance must hold the reward and `gasUsdc` (the screen's estimate), or the reward beside some ETH.
   */
  usdcGas?: { gasUsdc?: bigint };
  /** aHand pays the gas of this one, a Hand with no reward (wallet/freeop.ts): no money is asked for first, and the send says so if the person has to pay after all. */
  free?: boolean;
  /** The raise's hash or batch id is kept on the device: from here a reload resumes instead of sending again. */
  onSent(record: RaiseRecord): void;
}

/** A sentence for the screen: a catalogue id with its values, and what was not lost. */
export interface Problem {
  id: string;
  /** Money to write into the sentence, in the token's units. */
  amount?: bigint;
  /** Core's or the chain's own name for it, or what the wallet answered (wallet/said.ts), shown in mono. */
  code?: string;
  /** The raise was sent and may still land: a reload looks for it again. */
  pending?: boolean;
  /** Looking for it needs the account that sent it: the screen offers "Connect a wallet". */
  connect?: boolean;
  /** The cost in USDC that does not fit beside `amount` (gas paid in USDC), in the token's units. */
  gas?: bigint;
  /** The ETH (wei) the account lacks for the cost (gas paid in ETH). */
  eth?: bigint;
  /** Values for the sentence besides `amount` (counts and caps, account addresses, sizes). */
  values?: Record<string, string>;
  /** The sentence itself does not say it, so the band adds "Nothing was sent." */
  nothingSent?: boolean;
}

/** The sentence for words that do not fit: the same one under the field and in a refusal. */
export function problemOfWeight(weighed: Weighed): Problem | undefined {
  switch (weighed.over) {
    case "title":
      return { id: "raise.what.tooLong", values: { n: String(weighed.title), max: String(MAX_TITLE) } };
    case "details":
      return { id: "raise.details.tooLong", values: { n: String(weighed.details), max: String(MAX_DETAILS) } };
    case "address":
      return { id: "raise.who.tooLong" };
    default:
      return undefined;
  }
}

export interface Up {
  record: RaiseRecord;
  raised: Raised;
  /** The link, when this tab holds the seed (or the locked copy opened) and it could be written; undefined until rebuilt. */
  written?: Written;
  /** The seed waits in the locked copy until the raiser ticks "I saved the link". */
  locked: boolean;
  /**
   * The keys that sign this public Hand's entries in the configured open lists, one per kind
   * (`postSecretOf`, or fresh for an account whose confirmations differ). Only in memory, only in the
   * tab that raised it: never in the record, so a reload offers the Hand to no list again.
   */
  listSecrets?: ListSecrets;
}

/**
 * A failure may hand back the record still on its way, for the screen to settle (`resumeRaise`).
 * `past`: a dropped raise the raiser has raised again since, so it is no news. `found`: nothing was
 * sent, for `record`, the same Hand raised before and no longer waited for, came after all.
 */
export type Outcome = { ok: true; up: Up } | { ok: false; problem: Problem; record?: HandRecord; past?: boolean; found?: boolean };

/* ───────────────────────────────────────── the keys, in memory only ── */

type KeysVerdict = { ok: true; master?: Hex; /** What opened it, for a Hand whose keys are from an earlier turn. */ session?: Unlocked } | { ok: false; problem: Problem };

/** A keys confirmation that did not come: refused, on another network, or failed. */
function typedProblem(outcome: Extract<TypedOutcome | UnlockOutcome, { ok: false }>): Problem {
  const code = outcome.said ? { code: outcome.said } : {};
  if (outcome.reason === "rejected") return { id: "common.error.refused", ...code };
  if (outcome.reason === "wrong-network") return { id: "common.error.wrongNetwork", ...code };
  return { id: "common.error.unknown", ...code };
}

/**
 * The keys confirmation, through `store/keys.ts` (the one module /my uses too). Already given in
 * this tab: its master, without asking. An account this device knows answers differently each
 * time: no master and no question, its seeds are made fresh and its words sealed with the key the
 * device keeps for it, unless keys of its own open here (a passkey of this site or a key file,
 * store/keys.ts): then those are asked. Otherwise the account is asked, and a second time where
 * nothing has shown yet that it answers the same way each time. The screen asks nothing of its own
 * before that: the press that raises is the person's yes, and an account with a window of its own
 * shows the message there. `anew`: a new Hand's keys are to be made, so they are of the account's latest.
 */
async function keysOf(ctx: RaiseContext, ports: Pick<Ports, "raiser" | "signKeys" | "onStep" | "latestKeys">, anew: boolean): Promise<KeysVerdict> {
  const { raiser } = ports;
  let session = unlockedFor(ctx.chainId, ctx.core, raiser);
  if (!session || (anew && session.once)) {
    const repeats = await repeatsOnDevice(raiser);
    // An account whose answers differ is not asked, unless keys of its own open here (a passkey's answer).
    if (repeats === false && !(await ownKeyHere(ctx.chainId, ctx.core, raiser))) {
      // Nothing to derive, so nothing is asked; its words are sealed with the key this device keeps for it.
      await openKeptStore(ctx.chainId, ctx.core, raiser);
      return { ok: true };
    }
    ports.onStep("keys", 0);
    const outcome = await unlock(ctx.chainId, ctx.core, raiser, ports.signKeys, { sure: anew });
    if (!outcome.ok) return { ok: false, problem: typedProblem(outcome) };
    session = outcome.unlocked;
  }
  if (anew && session.master && ports.latestKeys) {
    const how = await ports.latestKeys();
    if (how !== "latest") return { ok: false, problem: { id: how === "jammed" ? "raise.error.keysJammed" : "raise.error.keysChanged" } };
    session = unlockedFor(ctx.chainId, ctx.core, raiser) ?? session;
  }
  return { ok: true, session, ...(session.master ? { master: session.master } : {}) };
}

/* ────────────────────────────────────── root keys this device used ── */

/**
 * Every root key this device's list stands for: read from `hands(id)` for raised Hands of this
 * Core, derived for this raiser's other numbers when their master is in memory.
 */
async function knownRootKeys(ctx: RaiseContext, raiser: Address, session: Unlocked | undefined): Promise<Address[]> {
  const records = await all("hands");
  const keys = await Promise.all(
    records.map(async (record): Promise<Address | undefined> => {
      if (record.handId && record.chainId === ctx.chainId && record.core.toLowerCase() === ctx.core.toLowerCase()) {
        const { coreHand } = await readHand(ctx.client, ctx.core, BigInt(record.handId));
        return coreHand.rootKey;
      }
      const master = session && record.raiser === raiser.toLowerCase() ? masterFor(session, record) : undefined;
      if (master) return rootKeyOf(master, record.book, record.n);
      return undefined;
    }),
  );
  return keys.filter((key): key is Address => key !== undefined);
}

/* ───────────────────────────────────────────────────── the raise ── */

function newIntent(): string {
  return crypto.randomUUID();
}

/**
 * A refusal or a failure before the raise was handed to the wallet, or a user operation the
 * bundler turned down before taking it: nothing is kept but the spent number. Never called once
 * the wallet gave back a hash or a batch id. Like every end of a raise, it is said after one wait
 * for the store at most (store/answered.ts); a store that answers later still lets go of it.
 */
async function forget(record: HandRecord): Promise<void> {
  await answered(
    dropSeed(record.intent)
      .catch(() => undefined)
      .then(() => remove("hands", record.intent)),
  );
}

/** The record of a raise that is over, and its locked copy gone. */
async function keepOver(record: HandRecord): Promise<void> {
  await put("hands", record).catch(() => undefined);
  await dropSeed(record.intent).catch(() => undefined);
}

/** Nothing from this raise left the account: the record says so, and the locked copy goes. */
async function markDropped(record: HandRecord): Promise<HandRecord> {
  let dropped: HandRecord = { ...record, status: "dropped" };
  const keep = async () => {
    if (await raisedSince(record)) dropped = { ...dropped, droppedSeen: true };
    await keepOver(dropped);
  };
  await answered(keep());
  return dropped;
}

/**
 * The locked copy is there from the moment the raise has left until its link is saved. Another tab
 * that followed this raise while it waited in the wallet's window may have called it dropped (its
 * nonce went to another transaction) and deleted the copy, and the person confirmed after that.
 */
async function keepSeed(record: HandRecord, seed: Hex): Promise<void> {
  if (record.inboxSecret === undefined || (await openSeed(record.intent).catch(() => undefined))) return;
  await lockSeed(record.intent, seed).catch(() => undefined);
}

/** The record of a raise that has left, and its locked copy with it. */
async function keepSent(record: HandRecord, seed: Hex | undefined): Promise<void> {
  await put("hands", record).catch(() => undefined);
  if (seed) await keepSeed(record, seed);
}

/** The probe of a raise's own effect: a `Raised` by this raiser with this root key and dataHash. */
export function probeOf(record: HandRecord): Probe | undefined {
  return record.rootKey && record.dataHash ? raisedProbe(record.core as Address, { rootKey: record.rootKey, dataHash: record.dataHash }) : undefined;
}

/** The send intent a record stands for: its hash when known, and the nonce to settle it without one. */
export function intentOf(record: HandRecord): Intent | undefined {
  if (record.userOp && record.from !== undefined) {
    return {
      kind: "userop",
      chainId: record.chainId,
      of: 1,
      action: "raise",
      from: record.from,
      ...record.userOp,
      ...(record.fromBlock !== undefined ? { fromBlock: record.fromBlock } : {}),
      ...(record.txHash ? { hash: record.txHash } : {}),
    };
  }
  if (!record.txHash && (record.from === undefined || record.nonce === undefined)) return undefined;
  return {
    kind: "tx",
    chainId: record.chainId,
    step: 0,
    of: 1,
    action: "raise",
    ...(record.txHash ? { hash: record.txHash } : {}),
    ...(record.from !== undefined ? { from: record.from } : {}),
    ...(record.nonce !== undefined ? { nonce: record.nonce } : {}),
    ...(record.fromBlock !== undefined ? { fromBlock: record.fromBlock } : {}),
  };
}

/** A short form of an account for a sentence. */
function short(address: Address): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * Too little USDC, gas paid in it too: a Hand with no reward is short of the cost alone, and a cost
 * not known (a raise the balance cannot pay for cannot be priced) is "a little more", never "$0".
 */
function shortOfUsdc(reward: bigint, gas: bigint): Problem {
  if (reward === 0n) return { id: "common.error.shortGas", gas };
  return gas > 0n ? { id: "raise.error.shortUsdc", amount: reward, gas } : { id: "raise.error.shortUsdcSome", amount: reward };
}

function problemOfRefusal(refusal: CoreRefusal | undefined): Problem {
  if (!refusal) return { id: "common.error.unknown" };
  const id = messageIdOf(refusal);
  return { id, code: refusal.name };
}

export async function raise(draft: Draft, ctx: RaiseContext, ports: Ports): Promise<Outcome> {
  const { client, core, token } = ctx;
  const { raiser } = ports;

  // 0. The words fit: the title and the details in their caps, and what the address shows before
  // `#` short enough for a server to take. Checked here too, whatever the screen let through.
  const tooMuch = problemOfWeight(weigh(draft, { site: ctx.site, chainId: ctx.chainId, core, options: ctx.options }));
  if (tooMuch) return { ok: false, problem: { ...tooMuch, nothingSent: true } };

  // 1. The money is there: the reward in the token and something to pay the cost with.
  let balance: bigint, allowance: bigint, eth: bigint;
  try {
    [balance, allowance, eth] = await Promise.all([
      client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [raiser] }),
      client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [raiser, core] }),
      client.getBalance({ address: raiser }),
    ]);
  } catch {
    return { ok: false, problem: { id: "common.error.offline" } };
  }
  if (ports.free && draft.reward === 0n) {
    // Nothing to have.
  } else if (ports.usdcGas) {
    const gas = ports.usdcGas.gasUsdc ?? 0n;
    // With some ETH the send itself says whether it covers the cost (wallet/send.ts).
    // The cost is named only when it is known: a raise the balance cannot pay for cannot be priced
    // either, and "$0 more for the cost" would say the cost is nothing.
    if (balance < draft.reward || (balance < draft.reward + gas && eth === 0n)) return { ok: false, problem: shortOfUsdc(draft.reward, gas) };
  } else if (balance < draft.reward) return { ok: false, problem: { id: "raise.error.short", amount: draft.reward } };
  // The reward is there, and only the cost has nothing to be paid with: the sentence names that alone.
  else if (eth === 0n) return { ok: false, problem: { id: "raise.error.noEth" } };

  // 2. The keys confirmation.
  let keys: KeysVerdict;
  try {
    keys = await keysOf(ctx, ports, true);
  } catch {
    return { ok: false, problem: { id: "raise.error.storage" } };
  }
  if (!keys.ok) return keys;

  // The same words raised a while ago, by a raise the raiser stopped waiting for: it is looked for
  // once more, or two Hands would stand with two rewards. Read here, for the keys open its words.
  // Other words are another Hand, which may well go up beside the first.
  let after: { intent: Intent; record: HandRecord } | undefined;
  const foundAgain = (before: HandRecord): Outcome => {
    notWaited.delete(before.intent);
    return { ok: false, problem: { id: "raise.error.lostSight", pending: true }, record: before, found: true };
  };
  for (const before of await sameOnItsWay(draft, ctx, raiser)) {
    // Not one this tab stopped waiting for: another tab has raised it since this form was opened, and it may still be asking there.
    // Nor one that came while this tab no longer looked, as "My hands" found it: its Hand is up.
    if (!notWaited.has(before.intent) || before.status === "up") return foundAgain(before);
    const intent = intentOf(before);
    if (!intent) continue;
    const seen = await lookAgain(client, intent, probeOf(before));
    if (seen === "found") return foundAgain(before);
    if (seen === "offline") return { ok: false, problem: { id: "common.error.offline" } };
    if (seen === "open" && !(passed.has(before.intent) && (await nonceWent(client, intent)))) after = { intent, record: before };
  }

  // 3. The Hand number, reserved before anything is derived; never given back.
  let book: Hex, n: number;
  try {
    ({ book, n } = await reserveNumber(raiser));
  } catch {
    return { ok: false, problem: { id: "raise.error.storage" } };
  }

  // 4. The root seed and the inbox secret.
  const locked = keys.master === undefined;
  const seed = keys.master ? await rootSeedOf(keys.master, book, n) : newSeed();
  const secret = keys.master ? await inboxSecretOf(keys.master, book, n) : generatePrivateKey();
  // The reply key, made the same way: its address goes into the description (`reply.a1`).
  const replySecret = keys.master ? await replySecretOf(keys.master, book, n) : generatePrivateKey();
  const reply = replyAddressOf(replySecret);
  const rootKey = privateKeyToAddress(keyOfSeed(seed));
  // A public Hand's keys for the open lists, made the same way; kept in memory only.
  const listSecrets: ListSecrets = {};
  if (draft.mode === "public") for (const kind of ctx.lists ?? []) listSecrets[kind] = keys.master ? await postSecretOf(keys.master, book, n, kind) : generatePrivateKey();

  // 5. New on this device.
  try {
    assertNewRoot(rootKey, await knownRootKeys(ctx, raiser, keys.session));
  } catch (error) {
    return { ok: false, problem: { id: error instanceof Error && /link key/.test(error.message) ? "raise.error.reused" : "common.error.offline" } };
  }

  // 6. The description, with a fresh salt for unlisted and hidden and the Hand's inbox.
  const title = normalizeText(draft.title);
  const content = draft.content.trim() ? normalizeText(draft.content) : undefined;
  let described: Described;
  try {
    described = describeHand({ mode: draft.mode, title, ...(content ? { content } : {}), inbox: inboxKeyOf(secret), reply }, { publicPartMaxChars: PUBLIC_PART_MAX_CHARS });
  } catch (error) {
    if (error instanceof DescriptionTooLarge) return { ok: false, problem: { id: "raise.error.tooLarge", values: { bytes: String(error.chars), max: String(error.max) } } };
    throw error;
  }

  // 7. The intent, kept before anything is sent; for a signer that does not repeat, the locked copy too.
  let record: RaiseRecord = {
    intent: newIntent(),
    raiser: raiser.toLowerCase(),
    chainId: ctx.chainId,
    core: core.toLowerCase(),
    book,
    n,
    mode: draft.mode,
    title,
    ...(content ? { content } : {}),
    ...(described.salt ? { salt: described.salt } : {}),
    ...(locked ? { inboxSecret: secret, replySecret } : {}),
    ...(!locked && keys.session?.turn !== undefined ? { turn: keys.session.turn } : {}),
    rootKey,
    dataHash: described.dataHash,
    status: "intent",
  };
  try {
    await put("hands", record);
    if (locked) await lockSeed(record.intent, seed);
  } catch {
    await forget(record);
    return { ok: false, problem: { id: "raise.error.storage" } };
  }

  // 8. The calls: approve when needed, then raise, with the expiry by the network's clock.
  let now: { timestamp: number };
  try {
    now = await chainNow(client);
  } catch {
    await forget(record);
    return { ok: false, problem: { id: "common.error.offline" } };
  }
  // The locked copy carries the chain's time, so the sweep (sweep.ts) can bound its life.
  if (locked) await stampSeed(record.intent, "lockedAt", now.timestamp).catch(() => undefined);
  const expiry = expiryFor(now.timestamp, draft.days, ctx.maxExpiryPeriod);
  const calls: Call[] = [];
  const steps: StepInfo[] = [];
  if (draft.reward > 0n && allowance < draft.reward) {
    calls.push(approveCall(token, core, draft.reward));
    steps.push({ action: "approve", probe: approvalProbe(token, core) });
  }
  calls.push(
    raiseCall(core, { token, reward: draft.reward, expiry, rootKey, payoutGasK: draft.payoutGasK, minClaimBps: draft.minClaimBps, dataHash: described.dataHash }),
  );
  steps.push({ action: "raise", probe: raisedProbe(core, { rootKey, dataHash: described.dataHash }) });
  const twoSteps = calls.length > 1;

  // the account that answers must still be the raiser, before each send.
  let changedTo: Address | undefined;
  const sameAccount = async (): Promise<boolean> => {
    const now = await ports.account().catch(() => undefined);
    if (now && !isAddressEqual(now, raiser)) {
      changedTo = now;
      return false;
    }
    return true;
  };
  if (!(await sameAccount())) {
    await forget(record);
    return { ok: false, problem: { id: "raise.error.accountChanged", values: { was: short(raiser), now: short(changedTo!) } } };
  }
  ports.onStep(twoSteps && !ports.usdcGas ? "allow" : "raise", ports.usdcGas ? 1 : calls.length);

  // The raise itself is in the wallet's hands: it gave back the raise's hash, or the id of the batch
  // that carries it. From here on the record and the locked copy stay until the chain answers.
  let handed = false;
  // A user operation signed and about to be handed to the bundler: kept by its hash, though the
  // bundler may still turn it down before taking it (then nothing of it ever leaves the account).
  let opKept = false;
  const result = await ports.send(calls, {
    steps,
    between: () => sameAccount(),
    ...(after ? { after: after.intent } : {}),
    onIntent: async (intent) => {
      if (intent.kind !== "userop" && record.userOp) {
        // The bundler turned the operation down and the raise goes the ETH way: the record no
        // longer stands for that operation, and only what the wallet answers now counts.
        const { userOp: _turnedDown, ...rest } = record;
        record = { ...rest, status: "intent" };
        opKept = false;
        await put("hands", record).catch(() => undefined);
      }
      const last = intent.kind !== "tx" || intent.step === intent.of - 1;
      if (!last) {
        if (intent.hash) ports.onStep("raise", intent.of);
        return;
      }
      const batchId = intent.kind === "batch" ? intent.id : undefined;
      if (intent.kind === "userop" && !intent.hash) {
        // The operation is signed and its hash known: from here a reload follows it by that hash.
        const { opHash, opNonce, bundler, entryPoint } = intent;
        if (!opKept) ports.onStep("raise", 1);
        opKept = true;
        record = { ...record, status: "sent", userOp: { opHash, opNonce, bundler, entryPoint }, ...(intent.from ? { from: intent.from } : {}), ...(intent.fromBlock !== undefined ? { fromBlock: intent.fromBlock } : {}) };
        await put("hands", record).catch(() => undefined);
        ports.onSent(record);
        return;
      }
      if (!intent.hash && !batchId) {
        // The wallet is about to be asked for the raise: from here a reload settles it by its nonce.
        record = {
          ...record,
          status: "asked",
          ...(intent.from ? { from: intent.from } : {}),
          ...(intent.nonce !== undefined ? { nonce: intent.nonce } : {}),
          ...(intent.fromBlock !== undefined ? { fromBlock: intent.fromBlock } : {}),
        };
        await put("hands", record);
        return;
      }
      // One batch, or one user operation, is one step on screen, whatever it carries.
      if (intent.kind !== "tx" && !handed && !opKept) ports.onStep("raise", 1);
      handed = true;
      record = { ...record, status: "sent", ...(batchId ? { batchId } : {}), ...(intent.hash ? { txHash: intent.hash } : {}) };
      // Kept before anything is waited for. If the device refuses the write now or says nothing, this
      // tab still follows the raise to its receipt; only a reload would lose sight of it.
      await answered(keepSent(record, seed));
      ports.onSent(record);
    },
  });

  if (after && !result.ok && result.reason === "stopped" && result.intent === after.intent) {
    // The nonce of the raise let go of went after that look, and nothing was asked of the wallet: it may be its own Hand that is up.
    await forget(record);
    passed.add(after.record.intent);
    return foundAgain(after.record);
  }
  if (!result.ok) {
    // Whether the raise itself may have left: the wallet gave back its hash or its batch's id, or
    // its answer is not known. Only the chain's own answer ends such a raise: a receipt that says
    // "reverted", or its nonce gone to another transaction with no `Raised` of its own ("dropped").
    // A stop, a lost connection or the wallet's own word that a batch failed do not: the record
    // waits and a reload looks again. A user operation kept by its hash counts as asked: a bundler
    // that turned it down before taking it (short of USDC, a refusal, an error) sent nothing, and
    // such a raise ends here as one that never left, not as one still on its way.
    const mayHaveLeft = result.reason === "unknown" || result.reason === "stopped" || result.reason === "dropped" || result.reason === "reverted";
    const raiseLeft = handed || ((record.status === "asked" || opKept) && mayHaveLeft);
    // What the wallet answered, when the failure is its own: kept with every sentence below, for the lens.
    const said = result.said ? { code: result.said } : {};
    if (raiseLeft) {
      if (result.reason === "reverted") {
        record = { ...record, status: "reverted" };
        await answered(keepOver(record));
        return { ok: false, problem: { ...problemOfRefusal(result.refusal), id: result.refusal ? messageIdOf(result.refusal) : "raise.error.reverted" } };
      }
      if (result.reason === "dropped") {
        await markDropped(record);
        return { ok: false, problem: { id: "raise.error.dropped" } };
      }
      if (result.reason === "unknown") return { ok: false, problem: { id: "raise.error.unknown", pending: true, ...said }, record };
      return { ok: false, problem: { id: "raise.error.lostSight", pending: true }, record };
    }
    await forget(record);
    // the permission step went (its hash is in `sent`) and the raise did not.
    const allowSent = twoSteps && result.sent.length > 0;
    if (changedTo) {
      const values = { was: short(raiser), now: short(changedTo) };
      return { ok: false, problem: { id: allowSent ? "raise.error.accountChangedAllow" : "raise.error.accountChanged", values } };
    }
    if (twoSteps && result.step === 0 && (result.reason === "unknown" || result.reason === "dropped")) {
      return { ok: false, problem: { id: result.reason === "unknown" ? "raise.error.allowUnknown" : "raise.error.allowDropped", ...said } };
    }
    if (allowSent) {
      const code = result.reason === "refused" ? result.refusal.name : (result.said ?? result.reason.toUpperCase());
      return { ok: false, problem: { id: "raise.error.allowSent", code } };
    }
    switch (result.reason) {
      case "refused":
        return { ok: false, problem: problemOfRefusal(result.refusal) };
      case "rejected":
        return { ok: false, problem: { id: "common.error.refused", ...said } };
      case "short-gas":
        return { ok: false, problem: shortOfUsdc(draft.reward, result.gas) };
      case "not-free":
        return { ok: false, problem: { id: "common.error.notFree" } };
      case "short-eth":
        return { ok: false, problem: { id: "common.error.shortEth", eth: result.need - result.have } };
      case "cannot-send":
        return { ok: false, problem: { id: "raise.error.cannotSend", ...said } };
      case "offline":
        return { ok: false, problem: { id: "common.error.offline" } };
      case "wrong-network":
        return { ok: false, problem: { id: "common.error.wrongNetwork" } };
      case "failed-check":
        // The chain refused it with an error that is not Core's (balances were checked first): said as such, never as "you need more".
        return { ok: false, problem: { id: "common.error.unknown", code: result.message } };
      default:
        return { ok: false, problem: { id: "common.error.unknown", ...("message" in result ? { code: result.said ?? result.message } : {}) } };
    }
  }

  // A receipt this raise's Hand cannot be read from ends nothing: the raise is on its record, and a reload reads it anew.
  const up = await landed(record, result.receipt, ctx, { seed, described, listSecrets }).catch((): Outcome => ({ ok: false, problem: { id: "raise.error.lostSight", pending: true }, record }));
  // Inside a Farcaster client the raiser may be told of an answer: the client is asked once to add the app.
  if (up.ok) void watchKey("raiser", secret, { ask: true });
  return up;
}

/**
 * A Hand's first link, or nothing when it cannot be written now, whatever the reason: the Hand is
 * in the contract with its reward all the same, so its screen says so and offers the link again.
 */
async function linkOf(ctx: RaiseContext, raised: Raised, seed: Hex, described: Described): Promise<{ written?: Written }> {
  try {
    return { written: await writeLinks({ site: ctx.site, chainId: ctx.chainId, core: ctx.core, hand: raised.hand, seed, described, options: ctx.options }) };
  } catch {
    return {};
  }
}

/**
 * The receipt is in: the Hand from its own `Raised` log, checked against what was sent, and its
 * link. The record says "up" only after that: a tab reloaded meanwhile finds the raise still on
 * its way, follows it and shows its Hand, and does not open on an empty form.
 */
async function landed(
  sent: RaiseRecord,
  receipt: { logs: Parameters<typeof raisedIn>[0]["logs"]; transactionHash?: Hex },
  ctx: RaiseContext,
  made: { seed: Hex; described: Described; listSecrets: ListSecrets } | undefined,
): Promise<Outcome> {
  // After a reload the seed may be locked away, but the record keeps the root key it was sent with.
  const rootKey = made ? privateKeyToAddress(keyOfSeed(made.seed)) : (sent.rootKey as Address | undefined);
  // A batch may land beside other accounts' calls in one transaction: the Hand is this raiser's own.
  const raised = raisedIn(receipt, ctx.core, { raiser: sent.raiser as Address, ...(rootKey ? { rootKey } : {}) });
  if (made && rootKey) {
    if (!isAddressEqual(raised.hand.rootKey, rootKey) || raised.hand.dataHash !== made.described.dataHash) {
      return { ok: false, problem: { id: "raise.error.otherTerms" } };
    }
  }
  const txHash = (receipt as { transactionHash?: Hex }).transactionHash;
  const record: RaiseRecord = {
    ...sent,
    status: "up",
    handId: raised.hand.handId.toString(),
    hand: handKey(ctx.chainId, ctx.core, raised.hand.handId),
    ...(txHash ? { txHash } : {}),
  };
  const link = made ? await linkOf(ctx, raised, made.seed, made.described) : {};
  await answered(keepSent(record, made?.seed));
  const locked = record.inboxSecret !== undefined;
  return { ok: true, up: { record, raised, ...link, locked, ...(made && Object.keys(made.listSecrets).length > 0 ? { listSecrets: made.listSecrets } : {}) } };
}

/* ─────────────────────────────────────────── after a reload ── */

/** Whether a record stands for a raise that may be on its way: sent with a hash or a batch id, or asked with a nonce. */
export function onItsWay(record: HandRecord): boolean {
  return (record.status === "sent" && (record.txHash !== undefined || record.batchId !== undefined || record.userOp !== undefined)) || (record.status === "asked" && record.nonce !== undefined);
}

/** Raises this tab stopped waiting for ("Stop waiting"): hidden from /raise until this tab checks again. */
const notWaited = new Set<string>();
/** Of them, those whose nonce was found used at a later press: followed again, and once let go of again nothing of them can come any more, if that nonce went in a block (`nonceWent`). */
const passed = new Set<string>();

/** "Stop waiting": sends nothing, cancels nothing; /raise opens on the form until a reload checks again, or until the same Hand is raised anew (`sameOnItsWay`). */
export function stopWaiting(record: HandRecord): void {
  notWaited.add(record.intent);
}

/** Whether this tab was told to stop waiting for that raise. */
export function stoppedWaiting(record: HandRecord): boolean {
  return notWaited.has(record.intent);
}

/** This account's raises of the same words that may still come, let go of here or sent from another tab; and those let go of here that are up since. */
async function sameOnItsWay(draft: Draft, ctx: RaiseContext, raiser: Address): Promise<HandRecord[]> {
  const content = draft.content.trim() ? normalizeText(draft.content) : undefined;
  const records = await all("hands").catch((): HandRecord[] => []);
  return records.filter(
    (record) =>
      (onItsWay(record) || (record.status === "up" && notWaited.has(record.intent))) &&
      record.chainId === ctx.chainId &&
      record.core === ctx.core.toLowerCase() &&
      record.raiser === raiser.toLowerCase() &&
      record.title === normalizeText(draft.title) &&
      record.content === content,
  );
}

/** Whether this account has raised again since `record` was asked for: that later raise is up, or on its way. */
async function raisedSince(record: HandRecord): Promise<boolean> {
  const { fromBlock } = record;
  if (fromBlock === undefined) return false;
  const records = await all("hands").catch(() => []);
  return records.some(
    (other) =>
      other.intent !== record.intent &&
      other.chainId === record.chainId &&
      other.core === record.core &&
      other.raiser === record.raiser &&
      other.fromBlock !== undefined &&
      other.fromBlock >= fromBlock &&
      (other.status === "up" || onItsWay(other)),
  );
}

/** Raises this device kept that are still on their way, or up and waiting for "I saved the link". */
export async function unfinished(ctx: RaiseContext): Promise<RaiseRecord | undefined> {
  const records: RaiseRecord[] = await all("hands");
  const here = records.filter((record) => record.chainId === ctx.chainId && record.core === ctx.core.toLowerCase());
  const sent = here.find((record) => onItsWay(record) && !notWaited.has(record.intent));
  if (sent) return sent;
  for (const record of here) {
    if (record.status === "up" && record.inboxSecret !== undefined && (await openSeed(record.intent))) return record;
  }
  return undefined;
}

/** The last raise of this device found dropped that /raise has not yet been past: said once more on opening. */
export async function lastDropped(ctx: RaiseContext): Promise<HandRecord | undefined> {
  const records = await all("hands");
  return records
    .filter((record) => record.chainId === ctx.chainId && record.core === ctx.core.toLowerCase() && record.status === "dropped" && !record.droppedSeen)
    .sort((a, b) => (b.fromBlock ?? 0) - (a.fromBlock ?? 0))[0];
}

/** A new raise begins: the dropped ones are no longer news. */
export async function droppedSeen(ctx: RaiseContext): Promise<void> {
  const records = await all("hands");
  for (const record of records) {
    if (record.chainId === ctx.chainId && record.core === ctx.core.toLowerCase() && record.status === "dropped" && !record.droppedSeen) await put("hands", { ...record, droppedSeen: true });
  }
}

/** The description again, from what the device kept: the same salt and inbox give the same dataHash. */
function describedAgain(record: HandRecord, secret: Hex, replySecret?: Hex): Described {
  return describeHand({
    mode: record.mode,
    title: record.title,
    ...(record.content ? { content: record.content } : {}),
    ...(record.salt ? { salt: record.salt } : {}),
    inbox: inboxKeyOf(secret),
    ...(replySecret ? { reply: replyAddressOf(replySecret) } : {}),
  }, { publicPartMaxChars: PUBLIC_PART_MAX_CHARS });
}

/** Watches a kept intent and sends nothing (`useSend().resume`); a batch's hash, once the wallet names it, comes through `onIntent`. */
export type Follow = (intent: Intent, options: { onIntent: (intent: Intent) => Promise<void>; probe?: Probe }) => Promise<SendResult>;

/**
 * A pending raise found after a reload, or one whose answer was unknown: followed by its stored
 * hash, or settled by its nonce and its own `Raised` log, and never sent again. A batch whose hash
 * was not known yet is asked for by its id, from the wallet that holds it: that needs the raiser's
 * account connected (`connected`), which after a reload may still be on its way back (or not
 * come back at all: a wallet locked or another device), so the first answer may be "connect it". Landed (under its hash or a replacement's): the link comes back from
 * the locked copy, or, for an account that repeats, after one confirmation (`rebuild`). Dropped:
 * the record says so, the locked copy goes, and /raise is free again.
 */
export async function resumeRaise(record: RaiseRecord, ctx: RaiseContext, follow: Follow, connected?: Address): Promise<Outcome> {
  if (record.status === "up" && record.handId) {
    const { coreHand, hand } = await readHand(ctx.client, ctx.core, BigInt(record.handId));
    const raised = { hand, reward: coreHand.reward, expiry: coreHand.expiry };
    // An account that repeats keeps no locked copy: its link is rebuilt (`rebuild`).
    if (record.inboxSecret === undefined) return { ok: true, up: { record, raised, locked: false } };
    return fromLockedCopy(record, raised, ctx);
  }
  let intent: Intent | undefined;
  if (!record.txHash && record.batchId) {
    if (!connected) return { ok: false, problem: { id: "raise.error.connectToLook", pending: true, connect: true } };
    if (connected.toLowerCase() !== record.raiser) {
      return { ok: false, problem: { id: "raise.error.otherAccount", pending: true, connect: true, code: getAddress(record.raiser) } };
    }
    // With the account, its nonce and the block, so its `Raised` is looked for when the wallet no longer knows the batch.
    const { from, nonce, fromBlock } = record;
    intent = {
      kind: "batch",
      chainId: ctx.chainId,
      id: record.batchId,
      of: 1,
      action: "raise",
      ...(from !== undefined ? { from } : {}),
      ...(nonce !== undefined ? { nonce } : {}),
      ...(fromBlock !== undefined ? { fromBlock } : {}),
    };
  } else intent = intentOf(record);
  if (!intent) return { ok: false, problem: { id: "common.error.unknown" } };

  let kept = record;
  const probe = probeOf(record);
  const result = await follow(intent, {
    onIntent: async (found) => {
      if (!found.hash || kept.txHash) return;
      kept = { ...kept, txHash: found.hash };
      await answered(put("hands", kept));
    },
    ...(probe ? { probe } : {}),
  });
  if (!result.ok) {
    if (result.reason === "reverted") {
      await answered(keepOver({ ...kept, status: "reverted" }));
      return { ok: false, problem: { id: "raise.error.reverted" } };
    }
    // A batch's own word is its wallet's: with none in to ask, a nonce used by something else does not say that it was dropped.
    // One the wallet has called failed comes back without its id (wallet/send.ts `followBatch`): there is nobody left to ask.
    const askWallet = result.reason === "dropped" && !kept.txHash && result.intent.kind === "batch" && result.intent.id !== undefined;
    if (result.reason === "needs-wallet" || askWallet) return { ok: false, problem: { id: "raise.error.connectToLook", pending: true, connect: true } };
    if (result.reason === "dropped") {
      const { droppedSeen: past } = await markDropped(kept);
      return { ok: false, problem: { id: "raise.error.dropped" }, ...(past ? { past } : {}) };
    }
    return { ok: false, problem: { id: "raise.error.lostSight", pending: true }, record: kept };
  }
  const up = await landed(kept, result.receipt, ctx, undefined);
  if (!up.ok || kept.inboxSecret === undefined) return up;
  return fromLockedCopy(up.up.record, up.up.raised, ctx);
}

/** The locked copy's seed, and the record with its words open. */
async function openCopy(kept: RaiseRecord): Promise<{ seed?: Hex; record: RaiseRecord }> {
  const seed = await openSeed(kept.intent);
  // The Hand's words are sealed for its account (store/db.ts). An account with a locked copy has
  // no key of its own to derive: this device keeps its store key beside the copy, and opens the
  // words with it as it opens the seed, with nobody in.
  if (seed && kept.sealed && (await takeDeviceStoreKey(ownerKey(kept.chainId, kept.core, kept.raiser)).catch(() => false))) {
    return { seed, record: ((await get("hands", kept.intent).catch(() => undefined)) as RaiseRecord | undefined) ?? kept };
  }
  return { ...(seed ? { seed } : {}), record: kept };
}

async function fromLockedCopy(kept: RaiseRecord, raised: Raised, ctx: RaiseContext): Promise<Outcome> {
  const copy = await answered(openCopy(kept));
  // A store that fails or says nothing does not mean the copy is lost: the Hand is up, and its link can be asked for again.
  if (!copy) return { ok: true, up: { record: kept, raised, locked: true } };
  const { seed, record } = copy;
  if (!seed || record.inboxSecret === undefined) return { ok: false, problem: { id: "raise.error.copyLost" } };
  const described = describedAgain(record, record.inboxSecret, record.replySecret);
  if (described.dataHash !== raised.hand.dataHash || !isAddressEqual(privateKeyToAddress(keyOfSeed(seed)), raised.hand.rootKey)) {
    return { ok: false, problem: { id: "raise.error.otherTerms" } };
  }
  return { ok: true, up: { record, raised, ...(await linkOf(ctx, raised, seed, described)), locked: true } };
}

/**
 * The link of a raised Hand once more: from the locked copy where there is one, else, for an
 * account that repeats, rebuilt after its keys confirmation. Without `written` it did not come.
 */
export async function rebuild(up: Up, ctx: RaiseContext, ports: Pick<Ports, "raiser" | "signKeys" | "onStep">): Promise<Outcome> {
  if (up.locked) {
    const again = await fromLockedCopy(up.record, up.raised, ctx);
    return again.ok ? { ok: true, up: { ...up, ...again.up } } : again;
  }
  const keys = await keysOf(ctx, ports, false);
  if (!keys.ok) return keys;
  const master = keys.session && masterFor(keys.session, up.record);
  if (!master) return { ok: false, problem: { id: "raise.error.copyLost" } };
  const { raised } = up;
  // The record was read before the confirmation, when its words were still sealed: read it again.
  const record = ((await answered(get("hands", up.record.intent))) as RaiseRecord | undefined) ?? up.record;
  const seed = await rootSeedOf(master, record.book, record.n);
  let described = describedAgain(record, await inboxSecretOf(master, record.book, record.n), await replySecretOf(master, record.book, record.n));
  // A Hand raised before reply keys names none.
  if (described.dataHash !== raised.hand.dataHash) described = describedAgain(record, await inboxSecretOf(master, record.book, record.n));
  if (described.dataHash !== raised.hand.dataHash || !isAddressEqual(privateKeyToAddress(keyOfSeed(seed)), raised.hand.rootKey)) {
    return { ok: false, problem: { id: "raise.error.otherTerms" } };
  }
  return { ok: true, up: { ...up, record, ...(await linkOf(ctx, raised, seed, described)) } };
}

/** "I saved the link": the locked copy is deleted. */
export async function saved(record: HandRecord): Promise<void> {
  await dropSeed(record.intent);
}
