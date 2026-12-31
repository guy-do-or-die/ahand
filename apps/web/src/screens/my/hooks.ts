import type { OutboxEntry } from "@ahand/deliver";
import { findLaterHands, type LaterHand } from "@ahand/sdk";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Address, Hex } from "viem";

import { clientOf, trusts, useChainStatus } from "../../chain";
import { config } from "../../config";
import { all, forHand, handKey, onStoreKeys, outboxStore, storeKeysVersion, type HandRecord, type InboxRecord, type ShakenRecord } from "../../store/db";
import { onCopies } from "../../store/copies";
import { arrivedShaken } from "../../store/helped";
import { judgeGive, onePerGive, type HandPlace, type Judged } from "./answers";
import { RELAYS, accept, isProvisional, listenOn, readOf, rekey, useInboxVersion, useStoredVersion } from "./inbox";
import { inboxSight, notKept, type InboxSight } from "./logic";
import { GET_HAND, OPTIONS, coreOn } from "./place";
import { checkedSecrets, secretsOf, unlockedFor, useSessionVersion, type HandSecrets } from "./session";
import { watchKey } from "../../notify";

/**
 * The screen's reads of the device's store, of Core's own list of an account's Hands, and of what
 * an unlocked session gives. Nothing here reads logs to find a raiser's Hands.
 */

const listListeners = new Set<() => void>();
let listVersion = 0;

/** Tells every list on screen that the store's `hands` changed (an add, a rebuild). */
export function listChanged(): void {
  listVersion++;
  for (const listener of listListeners) listener();
}

/** Counts the accounts that came in or left. One more key of an account that stays opens more of its words, and changes nothing of which answers there are. */
let accountsTurn = 0;
// What was read without an account's store key opens when the key arrives, and closes when it leaves.
onStoreKeys((change) => {
  if (change !== "more") accountsTurn++;
  listChanged();
});
// Another device's records were written here.
onCopies(listChanged);

/** Re-renders the caller when the store's `hands` changed (`listChanged`); returns a number that changes then. */
export function useListVersion(): number {
  return useSyncExternalStore(
    (listener) => {
      listListeners.add(listener);
      return () => listListeners.delete(listener);
    },
    () => listVersion,
    () => listVersion,
  );
}

/** Re-renders the caller when a store key arrives or leaves; returns a number that changes then. */
export function useStoreKeys(): number {
  return useSyncExternalStore(onStoreKeys, storeKeysVersion, storeKeysVersion);
}

export type Loaded<T> = { status: "loading" } | { status: "ok"; value: T } | { status: "refused" };

function useStore<T>(read: () => Promise<T>, deps: unknown[]): Loaded<T> {
  const [version, setVersion] = useState(listVersion);
  const [state, setState] = useState<Loaded<T>>({ status: "loading" });
  useEffect(() => {
    const listener = () => setVersion(listVersion);
    listListeners.add(listener);
    return () => {
      listListeners.delete(listener);
    };
  }, []);
  useEffect(() => {
    let live = true;
    read().then(
      (value) => live && setState({ status: "ok", value }),
      () => live && setState({ status: "refused" }), // storage refused (a private window): the screen says the list lives here only
    );
    return () => {
      live = false;
    };
  }, [version, ...deps]); // `read` is a new closure every render; the caller's `deps` say when it reads something else
  return state;
}

/**
 * Every Hand raised on (or added to) this device, newest Hand number first. Like every list here,
 * only those on this site's network and a Core it reads: a device may also keep records from
 * another network (the site moved), and those stay in the store, under `useKeptThere`.
 */
export function useMyHands(): Loaded<HandRecord[]> {
  return useStore(async () => {
    const records = (await all("hands")).filter((record) => trusts(record.chainId, record.core));
    return records.sort(newestFirst);
  }, []);
}

function newestFirst(a: HandRecord, b: HandRecord): number {
  const x = a.handId ? BigInt(a.handId) : -1n;
  const y = b.handId ? BigInt(b.handId) : -1n;
  return x === y ? 0 : x > y ? -1 : 1;
}

/** A Hand this device keeps from the other site's network. */
export interface KeptThere {
  key: string;
  chainId: number;
  handId: string;
  /** The answer this device wrote to it. */
  giveLink?: string;
  /** The record of a Hand raised here. */
  raised?: HandRecord;
}

/** What this device raised, passed on or answered on the other site's network (`config.elsewhere`), the newest Hand first. */
export function useKeptThere(place: "raised" | "shaken" | "given"): KeptThere[] {
  const kept = useStore(async () => (config.elsewhere ? keptThere(place, config.elsewhere.chainId) : []), [place]);
  return kept.status === "ok" ? kept.value : [];
}

async function keptThere(place: "raised" | "shaken" | "given", chainId: number): Promise<KeptThere[]> {
  const found: KeptThere[] = [];
  if (place === "raised") {
    for (const record of await all("hands")) if (record.chainId === chainId && record.handId) found.push({ key: record.intent, chainId, handId: record.handId, raised: record });
  } else if (place === "shaken") {
    for (const record of await all("shaken")) if (record.chainId === chainId) found.push({ key: record.id, chainId, handId: record.handId });
  } else {
    for (const { id, hand, giveLink } of await all("given")) if (hand.chainId === chainId) found.push({ key: id, chainId, handId: hand.handId, giveLink });
    const outbox = outboxStore<OutboxEntry>();
    for (const key of await outbox.keys()) {
      const envelope = (await outbox.get(key))?.envelope;
      if (envelope?.kind === "give" && envelope.giveLink && envelope.hand.chainId === chainId) found.push({ key, chainId, handId: envelope.hand.handId, giveLink: envelope.giveLink });
    }
  }
  return found.sort((a, b) => Number(BigInt(b.handId) - BigInt(a.handId)) || a.key.localeCompare(b.key));
}

/**
 * Whose the raised Hands of this device are, for whoever is in. With an account in, its own are
 * `mine` and the rest are only counted: a list under an account is that account's, and what other
 * accounts raised in this browser is one line. With nobody in there is no "mine" to tell, so all
 * of them are listed, each under its lock. What an account's other devices raised is that
 * account's alone: a browser it was in for an evening says nothing of those Hands afterwards.
 */
export function handsFor(records: readonly HandRecord[], account: string | undefined): { mine: HandRecord[]; others: number } {
  if (!account) return { mine: records.filter((record) => !record.came), others: 0 };
  const mine = records.filter((record) => record.raiser.toLowerCase() === account.toLowerCase());
  return { mine, others: records.filter((record) => !record.came && !mine.includes(record)).length };
}

/** The Hands Core says an account raised. `whole`: every one of them was read; a network that did not answer gives none and `whole: false`. */
export interface CoreHands {
  hands: LaterHand[];
  whole: boolean;
}

/**
 * Core's own list of an account's Hands, by their numbers and with no log read (the SDK's
 * `findLaterHands` from Hand 0). It takes no key and no confirmation, and the node is asked for
 * everyone's Hands, never for the account's. Undefined while it is asked and with nobody in. Read
 * once for an account, and again when the list changes.
 */
function useCoreHands(account: Address | undefined): CoreHands | undefined {
  const chainId = config.chain.id;
  const read = useStore(async (): Promise<{ account: Address; core: CoreHands } | undefined> => {
    const core = coreOn(chainId);
    if (!account || !core) return undefined;
    try {
      const look = await findLaterHands(clientOf(chainId), core, 0n, account, { forwarder: config.forwarder ?? null });
      return { account, core: { hands: await look.run(), whole: !look.capped } };
    } catch {
      return { account, core: { hands: [], whole: false } };
    }
  }, [account, chainId]);
  return read.status === "ok" && read.value?.account === account ? read.value?.core : undefined;
}

const FROM_CORE = "core:";

/** Whether a record of the list came from Core alone: this device keeps nothing of that Hand. */
export function fromCore(record: HandRecord): boolean {
  return record.intent.startsWith(FROM_CORE);
}

/** A Hand known from Core alone, as a record with no words and no place in a book, as one added by its number is. Nothing is written down for it. */
function bareRecord(handId: bigint, account: Address, chainId: number, core: Address): HandRecord {
  return { intent: `${FROM_CORE}${handId}`, raiser: account.toLowerCase(), chainId, core, book: "0x", n: -1, mode: "hidden", title: "", hand: handKey(chainId, core, handId), handId: handId.toString(), status: "up" };
}

/** The raised Hands of whoever is in, wherever they were raised. */
export interface Raised {
  /** The device's store has answered. */
  loaded: boolean;
  /** Newest first: what this device keeps, and with an account in its other Hands from Core (`fromCore`). */
  mine: HandRecord[];
  /** How many of `mine` this device keeps. */
  kept: number;
  /** Hands other accounts raised in this browser. */
  others: number;
  /** Whether Core told all of the account's Hands: undefined while it is asked, and with nobody in. */
  whole: boolean | undefined;
}

/** What My hands lists, and what the person sheet and the row of places count: one reading for all three. */
export function useRaised(account: Address | undefined): Raised {
  const hands = useMyHands();
  const core = useCoreHands(account);
  const loaded = hands.status !== "loading";
  const { mine, others } = handsFor(hands.status === "ok" ? hands.value : [], account);
  const chainId = config.chain.id;
  const address = coreOn(chainId);
  const elsewhere = loaded && core && account && address ? notKept(core.hands, mine).map((hand) => bareRecord(hand.handId, account, chainId, address)) : [];
  return { loaded, mine: [...mine, ...elsewhere].sort(newestFirst), kept: mine.length, others, whole: core?.whole };
}

/** The device's record of one Hand (`handKey`), if it keeps one. */
export function useMyHand(key: string): Loaded<HandRecord | undefined> {
  return useStore(async () => (await forHand("hands", key))[0], [key]);
}

/** `read` false reads nothing and gives an empty list: for a place that may not look at this device's records. */
export function useShaken(read = true): Loaded<ShakenRecord[]> {
  return useStore(async () => {
    if (!read) return [];
    const here = await all("shaken");
    const known = new Set(here.map((record) => record.id));
    return [...here, ...arrivedShaken().filter((record) => !known.has(record.id))].filter((record) => trusts(record.chainId, record.core));
  }, [read]);
}

/** What /my reads of a thank's intent (A's `Intent`): only its kind, hash and chain. */
export interface ThankOnWay {
  kind?: string;
  hash?: string;
  chainId?: number;
}

/**
 * Every inbox record that keeps a thank's intent: a thank this device sent and
 * has not seen through. Read again when an answer arrives.
 */
export function useThanksOnWay(): Loaded<(InboxRecord & { thank: ThankOnWay })[]> {
  const inbox = useInboxVersion();
  return useStore(async () => {
    const records = (await all("inbox")) as (InboxRecord & { thank?: ThankOnWay })[];
    return records.filter((record): record is InboxRecord & { thank: ThankOnWay } => {
      const [chain, core] = record.hand.split(":");
      return Boolean(record.thank && typeof record.thank === "object") && trusts(Number(chain), core ?? "");
    });
  }, [inbox]);
}

/**
 * What an unlocked session gives for one Hand: its link seed and inbox key. Starts listening on
 * the inbox as soon as the key is known. Undefined while locked, or for another account's Hand.
 */
export function useSecrets(record: HandRecord | undefined, connected: Address | undefined, dataHash: Hex | undefined): HandSecrets | undefined {
  const session = useSessionVersion();
  const [secrets, setSecrets] = useState<HandSecrets | undefined>(undefined);
  const mine = record && connected && record.raiser.toLowerCase() === connected.toLowerCase();
  const unlocked = mine ? unlockedFor(record.chainId, record.core, record.raiser) : undefined;
  useEffect(() => {
    if (!record || !unlocked) {
      setSecrets(undefined);
      return;
    }
    let live = true;
    secretsOf(record, unlocked).then(
      (derivedOrKept) => {
        if (!live) return;
        // A key from the device's record is compared with Core's record of the Hand first (session.ts).
        const found = checkedSecrets(record, derivedOrKept, dataHash);
        setSecrets(found);
        if (found.inbox && record.hand) {
          listenOn(record.hand, found.inbox.secret);
          // Inside a Farcaster client that gives notification details, the raiser may be told of what comes to the inbox.
          void watchKey("raiser", found.inbox.secret);
        }
      },
      () => live && setSecrets({}),
    );
    return () => {
      live = false;
    };
  }, [record?.intent, record?.book, record?.n, record?.title, record?.inboxSecret, dataHash, unlocked, session]); // the record by its identity: a new object each read names the same Hand
  return secrets;
}

export interface AnswerRead {
  record: InboxRecord;
  /** Undefined while Core is being asked. */
  judged?: Judged;
  /** Another answer stands in the same conversation (answers.ts `onePerGive`). */
  twin?: true;
}

/** The Give's hash: Core's answer names it, and until then the id a kept record has under it. */
export const giveHashOf = ({ record, judged }: AnswerRead): string => (judged?.verdict === "answer" ? judged.giveHash : record.id);

export interface Answers {
  reads: AnswerRead[];
  /** Everything the store holds for this Hand now has been read back and judged by Core. */
  settled: boolean;
}

/** Links judged at once, how often the page shows what came of it, and when one the network did not answer about is asked again. */
const JUDGED_AT_ONCE = 4;
const SHOWN_EVERY_MS = 300;
const ASKED_AGAIN_MS = 5_000;

/** Whether a verdict stands while the Hand's state does: neither a silent network nor a check that failed by no name says anything of the answer. */
const stands = (judged: Judged | undefined) => judged !== undefined && judged.verdict !== "offline" && !(judged.verdict === "refused" && judged.messageId === "my.refused.unknown");

/**
 * The give links this device holds for a Hand, each judged by Core's `checkGive`. A verdict stands
 * while the Hand's state does (an answer stops being one once the Hand is closed), so a new answer
 * asks the network about itself alone: a page with a hundred answers does not ask about all of them
 * again for each one that comes. /thank asks Core once more before anything is sent.
 */
export function useAnswers(key: string | undefined, place: HandPlace | undefined, state: string | undefined): Answers {
  // Changes when an answer was written to the store, not on every relay's word or thread line.
  const inbox = useStoredVersion();
  // The giver's words are sealed for the account: read again when its key arrives or leaves.
  const keys = useStoreKeys();
  // Answers the network could not check are checked again each time the chain answers again.
  const { offline } = useChainStatus(place?.chainId);
  const wasOffline = useRef(offline);
  const [backOnline, setBackOnline] = useState(0);
  useEffect(() => {
    if (wasOffline.current && !offline) setBackOnline((n) => n + 1);
    wasOffline.current = offline;
  }, [offline]);
  const [reads, setReads] = useState<AnswerRead[]>([]);
  // What the last finished pass was asked: it is the current one only if nothing changed since.
  const asked = key && place ? `${key}|${state}|${inbox}|${backOnline}|${accountsTurn}` : "";
  const [done, setDone] = useState("");
  const verdicts = useRef<{ of: string; by: Map<string, Judged> }>({ of: "", by: new Map() });
  useEffect(() => {
    if (!key || !place) {
      setReads([]);
      setDone("");
      return;
    }
    let live = true;
    let showing: ReturnType<typeof setTimeout> | undefined;
    let again: ReturnType<typeof setTimeout> | undefined;
    const of = `${key}|${state}`;
    if (verdicts.current.of !== of) verdicts.current = { of, by: new Map() };
    const known = verdicts.current.by;
    (async () => {
      let records: InboxRecord[];
      try {
        records = await forHand("inbox", key);
      } catch {
        records = [];
      }
      records.sort((a, b) => a.firstSeen - b.firstSeen);
      if (!live) return;
      // Until this state's verdict is in, a card keeps the one it had.
      const show = () => {
        showing = undefined;
        setReads((before) => {
          const had = new Map(before.map((read) => [read.record.id, read.judged]));
          return records.map((record) => {
            const judged = known.get(record.giveLink) ?? had.get(record.id);
            return { record, ...(judged ? { judged } : {}) };
          });
        });
      };
      show();
      // Those never judged come before those the network did not answer about.
      const waiting = records.filter((record) => !stands(known.get(record.giveLink))).sort((a, b) => Number(known.has(a.giveLink)) - Number(known.has(b.giveLink)));
      await Promise.all(
        Array.from({ length: JUDGED_AT_ONCE }, async () => {
          for (let record = waiting.shift(); record && live; record = waiting.shift()) {
            const judged = await judgeGive({ giveLink: record.giveLink, place, client: clientOf(place.chainId), getHand: GET_HAND, options: OPTIONS, forwarder: config.forwarder });
            known.set(record.giveLink, judged); // kept even when a newer answer has overtaken this pass
            if (live) showing ??= setTimeout(show, SHOWN_EVERY_MS);
          }
        }),
      );
      if (!live) return;
      clearTimeout(showing);
      show();
      setDone(asked);
      // One read can fail while the chain as a whole still answers, so `offline` may never turn: these alone are asked again.
      if (records.some((record) => known.get(record.giveLink)?.verdict === "offline")) again = setTimeout(() => setBackOnline((n) => n + 1), ASKED_AGAIN_MS);
      // A record kept under a message id (the link did not open when it came, or an older build
      // kept it so) moves to its giveHash now that it opens, with its first-seen time.
      for (const record of records) {
        const read = known.get(record.giveLink);
        if (read?.verdict !== "answer") continue;
        // Kept with the record, so the next visit shows its conversation while Core is asked again.
        const kept = record.accepted ? Promise.resolve(true) : accept(record).catch(() => false);
        if (isProvisional(record)) void kept.then((accepted) => rekey({ ...record, ...(accepted ? { accepted } : {}) }, read.opened)).catch(() => undefined);
      }
    })();
    return () => {
      live = false;
      clearTimeout(showing);
      clearTimeout(again);
    };
  }, [key, place?.chainId, place?.core, place?.handId, state, inbox, backOnline, keys]); // `place` by its parts: a new object each render names the same Hand
  // One card per Give: the same answer delivered twice, or also pasted, is shown once, at its earliest time.
  return { reads: onePerGive(reads), settled: done === asked && reads.every((read) => read.judged && read.judged.verdict !== "offline") };
}

/**
 * What the screen may say about a Hand's answers (logic.ts `inboxSight`): locked until the
 * connected account, the one that raised it, has confirmed its keys this visit; then by what the
 * relays answered. `settled` is `useAnswers`'s. `opening`: the lock is opening by itself
 * (parts.tsx `useOpensItself`), so the screen says it is checking, not that it is locked.
 */
export function useInboxSight(record: HandRecord | undefined, connected: Address | undefined, secrets: HandSecrets | undefined, settled: boolean, opening = false): InboxSight {
  useSessionVersion();
  useInboxVersion();
  const mine = record && connected && record.raiser.toLowerCase() === connected.toLowerCase();
  const read = record?.hand ? readOf(record.hand) : undefined;
  return inboxSight({
    relays: RELAYS.length,
    other: Boolean(record && connected && !mine),
    unlocked: Boolean(mine && unlockedFor(record.chainId, record.core, record.raiser)),
    // With an account in, only its own Hands open; while someone is being let back in, any may.
    opening: opening && Boolean(mine || !connected),
    // A kept key still being compared with Core's record is neither held nor missing yet.
    key: secrets?.checking ? undefined : secrets && Boolean(secrets.inbox),
    read: read?.read ?? 0,
    failed: read?.failed ?? 0,
    busy: !settled || Boolean(read?.storing),
  });
}
