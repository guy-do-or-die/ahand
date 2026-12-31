import {
  checkGiveOnChain,
  decodeCoreError,
  getHandFor,
  giveHash,
  giverCodeGasOf,
  judgeGive,
  openAddress,
  peekLink,
  fromText,
  readThank,
  routeKeys,
  seenGiveOf,
  worstThankGas,
  type AccountSetup,
  type CoreRefusal,
  type GiveVerdict,
  type Hand,
  type LinkHead,
  type OpenedAddress,
  type SeenGive,
  type SignedGive,
  type SignedShake,
  type ThankGas,
} from "@ahand/sdk";
import { zeroHash, type Address, type PublicClient } from "viem";

import { config, DATA_SUFFIX } from "../../config";
import { otherNetwork } from "../hand/useHeld";
import { CLIENTS, giveOnChain, type GiveOnChain } from "../../chain";
import { answerOf, isNetworkError } from "../../chain/errors";
import { LINK_OPTIONS } from "../../chain/paths";
import { answered } from "../../store/answered";
import { deviceClock, forHand, get, handKey, put, type InboxRecord } from "../../store/db";
import type { Intent } from "../../wallet";
import { failureOf, type CheckFailure } from "./failure";
import { keepCopy } from "../my/inbox";
import { droppedMargins, type DroppedMargin } from "./model";

/**
 * Steps 1 to 3 and 5 of the thank, in this order and
 * nothing called an answer before step 2 passes:
 *
 *   1. the address is opened against the Hand Core keeps (`openAddress` with `getHandFor`, which
 *      fails closed for any chain or Core this build does not read);
 *   2. Core's own `checkGive` by `eth_call`. A giver signature wrapped per ERC-6492 is unwrapped:
 *      an account that has code by now is asked with its inner signature; one that has none is
 *      asked through the forwarder with its setup counted in, and the thank then needs the setup
 *      step. With no forwarder configured, the screen says so and stops;
 *   3. the Give is recorded in this device's inbox with its first-seen time, then judged against
 *      the Gives already seen for this Hand;
 *   5. the worst gas of the thank must fit one transaction.
 *
 * Payees (step 4) and the prediction (step 6) depend on the reward, which is read on every block,
 * so the screen works them out from `model.ts` as it renders.
 */

export { LINK_OPTIONS };

/** A thank intent kept beside the Give in the device's inbox: the hash is stored before anything is waited for. */
export interface ThankRecord extends InboxRecord {
  thank?: Intent;
}

export type { CheckFailure } from "./failure";

export interface Checked {
  /** The give address, exactly as it is kept in the inbox: it holds no secret by its format. */
  address: string;
  opened: OpenedAddress;
  hand: Hand;
  signedShakes: SignedShake[];
  /** The Give as the link carries it (an ERC-6492 wrapper stays wrapped here). */
  signedGive: SignedGive;
  /** The Give as Core takes it: the inner signature of a wrapper. */
  coreGive: SignedGive;
  giveHash: `0x${string}`;
  /** Set when the giver's account has no code yet: the thank sends its setup first. */
  setup?: AccountSetup;
  /** The wrapper's factory, when the signature came wrapped (set up by now or not). */
  wrapped?: { factory: Address; factoryData: `0x${string}`; deployed: boolean };
  /** The block Core's answer was read at. */
  checkedAt: bigint;
  verdict: GiveVerdict;
  dropped: DroppedMargin[];
  /** When this device first saw this Give (the device's clock, labelled so). */
  firstSeen: number;
  /** When this device first saw the earlier Give(s) the verdict compares with. */
  earlierSeen?: number;
  gas: ThankGas;
  record: ThankRecord;
}

export type CheckResult = { ok: true; checked: Checked } | { ok: false; failure: CheckFailure };

/** The whole address to open: what was pasted, or a bare link written after this site's own address. */
export function addressOfText(text: string, origin: string): string {
  const trimmed = text.trim();
  return trimmed.includes("#") ? trimmed : `${origin.replace(/\/+$/, "")}/#${trimmed}`;
}

/** Whether a fragment reads as a give link, without the network. */
export function isGiveFragment(fragment: string): boolean {
  try {
    return peekLink(fromText(fragment), LINK_OPTIONS).kind === "give";
  } catch {
    return false;
  }
}

function cachedGetHand(): (head: LinkHead) => Promise<Hand> {
  const get = getHandFor(CLIENTS, config.cores.trusted);
  const cache = new Map<string, Promise<Hand>>();
  return (head) => {
    const key = `${head.chainId}:${head.core.toLowerCase()}:${head.handId}`;
    let hand = cache.get(key);
    if (!hand) {
      hand = get(head);
      cache.set(key, hand);
      hand.catch(() => cache.delete(key));
    }
    return hand;
  };
}

/** Opens a kept give link: a whole address, or the bare link text a relay or a paste left. */
function openKept(giveLink: string, getHand: (head: LinkHead) => Promise<Hand>): Promise<OpenedAddress> {
  return openAddress(addressOfText(giveLink, config.site), getHand, LINK_OPTIONS);
}

/**
 * The other Gives this device holds for the Hand, opened again from their give links. Every
 * record of the incoming Give itself is left out, whatever id it was kept under (its giveHash, or
 * a message id on a device that kept relay copies so): it is the same Give, not an
 * earlier one. Their first-seen times are returned in `self`, so the earliest one stands.
 */
async function earlierGives(records: ThankRecord[], incoming: `0x${string}`, getHand: (head: LinkHead) => Promise<Hand>) {
  const out: { seen: SeenGive; keys: Address[]; signedShakes: SignedShake[]; firstSeen: number }[] = [];
  const self: number[] = [];
  for (const record of records) {
    if (record.id === incoming) {
      self.push(record.firstSeen);
      continue;
    }
    try {
      const opened = await openKept(record.giveLink, getHand);
      if (!opened.signedGive) continue;
      if (giveHash(opened.hand, opened.signedGive.give) === incoming) {
        self.push(record.firstSeen);
        continue;
      }
      out.push({
        seen: seenGiveOf(opened.domain, opened.hand, opened.signedShakes, opened.signedGive),
        keys: routeKeys(opened.hand, opened.signedShakes),
        signedShakes: opened.signedShakes,
        firstSeen: record.firstSeen,
      });
    } catch {
      // A kept link that no longer opens (the build's Core changed) says nothing about this Give.
    }
  }
  return { earlier: out, self };
}

/**
 * What the device's store says, or `none` when it fails. One that stays silent (store/answered.ts)
 * is waited for while the answer could still be thanked: it alone knows of an earlier answer this
 * one replaced. Once the Hand is `over` nothing is left to judge, and its receipt is on the chain.
 */
async function keptHere<T>(work: Promise<T>, none: T, over: () => Promise<boolean>): Promise<T> {
  const said = work.catch(() => none);
  return (await answered(said)) ?? ((await over()) ? none : said);
}

/**
 * Steps 1, 2, 3 and 5. `client` is the build chain's public client; `getHand` reads a Hand's
 * terms (the build's trusted Cores by default; tests pass their own). `tip`: a tip may go to an
 * answer already thanked, and only the store knows of one on its way, so it is waited for.
 */
export async function checkThank(text: string, origin: string, client: PublicClient, getHand: (head: LinkHead) => Promise<Hand> = cachedGetHand(), tip = false): Promise<CheckResult> {
  const address = addressOfText(text, origin);

  // 1. Open.
  let opened: OpenedAddress;
  try {
    opened = await openAddress(address, getHand, LINK_OPTIONS);
  } catch (error) {
    const mark = address.indexOf("#");
    const refused = otherNetwork(error, { before: address.slice(0, mark), fragment: address.slice(mark + 1) });
    return { ok: false, failure: { ...failureOf(error), ...(refused ? { refused } : {}) } };
  }
  if (!opened.signedGive) return { ok: false, failure: { kind: "not-give", messageId: "thank.error.notGive" } };
  const { hand, signedShakes, signedGive } = opened;
  const core = opened.head.core;

  // 2. Core's checkGive, whatever form the giver's signature has.
  let asked: GiveOnChain;
  try {
    asked = await giveOnChain({ client, core, handId: hand.handId, signedShakes, signedGive, forwarder: config.forwarder });
  } catch (error) {
    return { ok: false, failure: failureOf(error) };
  }
  if (!asked.ok) return { ok: false, failure: { kind: "no-forwarder", messageId: "thank.error.noForwarder" } };
  const { coreGive, setup, wrapped, block: checkedAt } = asked;

  // 3. The inbox, then the verdict.
  const id = giveHash(hand, signedGive.give);
  const key = handKey(opened.head.chainId, core, hand.handId);
  const over = async () => !tip && readThank(client, core, hand.handId).then(({ giveHash: thanked }) => thanked !== zeroHash, () => false);
  // Storage closed (a private window): every Give is judged as the first one.
  const records = await keptHere(forHand("inbox", key) as Promise<ThankRecord[]>, [], over);
  // Written once: a record already kept for this copy (from the relay, or an earlier paste) keeps
  // its time. A copy of the same Give with other signatures, kept first, never stands in its place.
  const fresh = { hand: key, giveLink: address, firstSeen: deviceClock(), routeKeys: routeKeys(hand, signedShakes) };
  // The list lives on this device only; without storage the thank still works.
  const record = await keptHere<ThankRecord>(keepCopy(fresh, opened, getHand), { id, ...fresh }, over);
  const { earlier, self } = await earlierGives(records, id, getHand);
  const incoming = seenGiveOf(opened.domain, hand, signedShakes, signedGive);
  const judged = judgeGive(
    earlier.map((e) => e.seen),
    incoming,
  );
  const dropped = droppedMargins(judged.dropped, earlier);
  const earlierSeen = earlier.length ? Math.min(...earlier.map((e) => e.firstSeen)) : undefined;
  // The Give's own first sight on this device: the earliest of its copies.
  const firstSeen = Math.min(record.firstSeen, ...self);

  // 5. The worst gas must fit one transaction.
  // What the giver's code adds is asked from the chain as Core will ask it; if the chain cannot
  // tell, the fit is counted as for a key (Core's own answer has already passed).
  const giverCodeGas = await giverCodeGasOf(client, opened.domain, hand, coreGive, setup).catch(() => 0);
  // The suffix the wallet appends (the Builder Code) is paid for too.
  const gas = worstThankGas(hand, signedShakes, coreGive, { ...(giverCodeGas ? { giverCodeGas } : {}), ...(DATA_SUFFIX ? { dataSuffix: DATA_SUFFIX } : {}) });

  return {
    ok: true,
    checked: {
      address,
      opened,
      hand,
      signedShakes,
      signedGive,
      coreGive,
      giveHash: id,
      ...(setup ? { setup } : {}),
      ...(wrapped ? { wrapped } : {}),
      checkedAt,
      verdict: judged.verdict,
      dropped,
      firstSeen,
      ...(earlierSeen !== undefined ? { earlierSeen } : {}),
      gas,
      record,
    },
  };
}

/**
 * Keeps the thank's intent beside the Give before anything is waited for (and clears it): on this
 * page at once, and on the device, which is waited for as any send waits for it (store/answered.ts).
 * Without storage the thank still goes; a reload just won't find it.
 */
export async function keepIntent(record: ThankRecord, intent: Intent | undefined): Promise<void> {
  setIntent(record, intent);
  await answered(storeIntent(record, intent));
}

function setIntent(record: ThankRecord, intent: Intent | undefined): void {
  if (intent) record.thank = intent;
  else delete record.thank;
}

/** The record is read again first, so its first-seen time and anything the relay filled in since stay. */
async function storeIntent(record: ThankRecord, intent: Intent | undefined): Promise<void> {
  const stored = (await get("inbox", record.id).catch(() => undefined)) as ThankRecord | undefined;
  const next: ThankRecord = { ...record, ...stored };
  setIntent(next, intent);
  await put("inbox", next);
  // A store slower than the wait ends after the thank has moved on: what this page knows of the thank stands.
  const { thank: _, ...rest } = next;
  Object.assign(record, rest);
}

/**
 * Between the two steps: Core is asked again, now that the account exists, with the inner
 * signature. True when it agrees; Core's refusal when it refuses. A network that does not answer,
 * or a node that turns the question away (a 429, a 503), throws, so the screen says the check could
 * not be made instead of calling a sound confirmation bad. Anything else is a refusal by no name: false.
 */
export async function recheck(client: PublicClient, checked: Checked): Promise<boolean | CoreRefusal> {
  try {
    await checkGiveOnChain(client, checked.opened.head.core, checked.hand.handId, checked.signedShakes, checked.coreGive);
    return true;
  } catch (error) {
    const refusal = decodeCoreError(error);
    if (refusal) return refusal;
    if (isNetworkError(error) || answerOf(error)?.status !== undefined) throw error;
    return false;
  }
}
