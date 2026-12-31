import type { NostrEvent } from "@ahand/deliver";
import type { BitsocialWallet } from "@ahand/sdk";
import { bytesToHex, hexToBytes, isHex, type Address, type Hex } from "viem";

import type { Intent } from "../wallet/send";

/**
 * What this device keeps, in one IndexedDB database. Nothing stored here can
 * sign a Shake or a Give in the clear. The one exception is `escrow`: a new Hand's seed, encrypted
 * under the device's non-extractable `vault` key, from before `raise` is sent until the raiser
 * ticks "I saved the link". That copy protects against a storage dump and a crash; it
 * does not protect against this site's own code, which reads links anyway.
 *
 * | store   | holds                                                                  | key            |
 * |---------|------------------------------------------------------------------------|----------------|
 * | books   | the 8-byte book per raiser, the next n, whether the account repeats    | raiser (lower) |
 * | hands   | my Hands: chain, Core, n, the raise intent and hash, mode, own words   | intent         |
 * | inbox   | Gives received or pasted, as give links, with first-seen times         | id             |
 * | outbox  | the giver's envelopes on their way (packages/deliver's OutboxStore)    | any string     |
 * | shaken  | Hands this device passed on: chain, handId, position, payee            | id             |
 * | prefs   | language, lens, theme; whether an unlock is asked on every visit; names off, the viewer's own name | name |
 * | vault   | one AES-GCM key per device, made non-extractable; under it, an account's kept unlock and key-file secret | "device", "unlock:…", "own:…" |
 * | escrow  | the locked copy of a new Hand's seed (signers that do not repeat)      | intent         |
 * | sends   | a money action on its way from this device (care, /waiting, refund, Take out, a tip, money to a fund, recording Signals) | action + place |
 * | heard   | the other person's messages in a conversation, as they reached here    | thread + message |
 * | given   | an answer this device wrote that no outbox entry holds: words and salt | id             |
 * | held    | a giver's gist, kept here until it is sent, and who signed the Give   | chat key       |
 * | links   | the relays' copies of short links made here, under the `vault` key     | random id      |
 * | watches | the watch for notifications on one of my keys, and what it lacks yet   | the key        |
 * | cursors | how far a log read got: the last block read and what it summed      | read + place   |
 * | voices  | the key this device comments with under one public Hand, and no other  | the Hand       |
 *
 * A conversation's own side is in `outbox` (each message written down before it is sent); the
 * other person's side is in `heard`.
 *
 * What a device keeps for an account is sealed (below, "sealing"): the raiser's own words in
 * `hands`, the giver's first words in `inbox`, the conversation in `heard` and the raiser's
 * replies in `outbox` are AES-256-GCM ciphertext under the account's store key, which lives in
 * this tab's memory while the account is in and has confirmed its keys (a kept unlock, sealed under
 * the vault key, gives it back on a later visit: store/keys.ts "kept unlocks"). Without the account
 * the device holds a skeleton (which Hands, which answers, how many messages, when) and no words.
 * A giver has no account: what a giver's device keeps of a conversation is plain.
 *
 * Only this module touches `indexedDB`; the secrets guard checks that.
 */

export const DB_NAME = "ahand";
/** A new store is a new version. An upgrade makes whichever stores are missing, so it starts from any earlier version. */
export const DB_VERSION = 12;
export const STORES = ["books", "hands", "inbox", "outbox", "shaken", "prefs", "vault", "escrow", "sends", "heard", "given", "held", "links", "watches", "cursors", "voices", "copies", "whys"] as const;
export type StoreName = (typeof STORES)[number];

export type Mode = "public" | "unlisted" | "hidden";

export interface BookRecord {
  /** The raiser's address, lower case. */
  raiser: string;
  /** 8 random bytes made once per device and raiser. Not a secret. */
  book: Hex;
  /** The next Hand number to hand out; never given back. */
  next: number;
  /** Whether the account's keys confirmations came out equal when asked twice. */
  repeats?: boolean;
  /**
   * What the account's first confirmation on this device gave, per chain and Core (`ownerKey`): the
   * mark of its master (@ahand/sdk `keysMarkOf`), or "none" for a confirmation that gives no
   * master. Not a secret. Every later confirmation is compared with it (store/keys.ts). The first
   * form of the confirmation has the bare `ownerKey`, the text of a turn that and `#turn` (`turnName`).
   */
  marks?: Record<string, string>;
  /** Which turn of the keys confirmation this device asks, per chain and Core (`ownerKey`); the first when absent. */
  turns?: Record<string, number>;
  /** By `ownerKey`: the latest turn the account said on another device that its keys went to (`keepTold`). */
  told?: Record<string, ToldTurn>;
  /**
   * What opens the account's keys on this device instead of its confirmation, per chain and Core
   * (`ownerKey`), for an account whose confirmation gives no master: its own secret (@ahand/sdk
   * `masterOfOwnSecret`), from a passkey of this site or from a key file. `mark` is the mark of the
   * master that secret gives (`keysMarkOf`), so another passkey or another file is told apart
   * before anything is made from it. Not a secret.
   */
  own?: Record<string, OwnKey>;
}

/** A passkey (its credential id) or a key file opens the account's keys here. */
export type OwnKey = { way: "passkey"; id: Hex; mark: string } | { way: "file"; mark: string };

export interface HandRecord {
  /** The raise intent: made before anything is signed, the record's key. */
  intent: string;
  raiser: string;
  chainId: number;
  core: string;
  book: Hex;
  n: number;
  mode: Mode;
  /** The raiser's own words, normalised. */
  title: string;
  content?: string;
  salt?: Hex;
  /** `handKey(chainId, core, handId)` once the receipt gave the Hand's number. */
  hand?: string;
  handId?: string;
  txHash?: Hex;
  /**
   * The wallet's id of the EIP-5792 batch that carries the raise, kept from the moment the wallet
   * hands it over until its hash is known, so a raise in the wallet's hands always has a record
   * (and, for an account whose confirmations differ, its locked seed) on the device. The store
   * has no schema beyond its key, so the field needs no migration.
   */
  batchId?: string;
  /**
   * Gas paid in USDC: the user operation that carries the raise (its hash, EntryPoint nonce,
   * bundler and EntryPoint), kept before the bundler is asked, so a reload finds it by its hash,
   * by its nonce or by its own `Raised`, and never sends it again.
   */
  userOp?: { opHash: Hex; opNonce: number; bundler: string; entryPoint: Address };
  /** The turn of the keys confirmation the Hand's keys were made from; absent for the confirmation's first form and for an account's own secret. */
  turn?: number;
  /**
   * The Hand's inbox secret, a chat key: for a signer that does not repeat, and on a Hand from
   * another device whose keys were made from an earlier confirmation than the one it came under.
   */
  inboxSecret?: Hex;
  /** The Hand's reply secret, which signs replies: kept where `inboxSecret` is. */
  replySecret?: Hex;
  /** The link's seed, on a Hand from another device whose keys were made from an earlier confirmation. Sealed. */
  seed?: Hex;
  /**
   * "asked" once the wallet is asked for the raise (its nonce kept, no hash yet); "sent" while the
   * raise waits for its receipt; "up" once it is in a block; "reverted"; "dropped" when nothing
   * from it left the account (its nonce went to another transaction, or stayed free for good, and
   * no `Raised` of it is on the chain).
   */
  status?: "intent" | "asked" | "sent" | "up" | "reverted" | "dropped";
  /** The account asked to send the raise, its `pending` nonce then, and the latest block then. */
  from?: Address;
  nonce?: number;
  fromBlock?: number;
  /** The raise's root key and description hash: public, kept to find its `Raised` if its hash never lands. */
  rootKey?: Address;
  dataHash?: Hex;
  /** A dropped raise that is no longer news: the raiser has raised again since. */
  droppedSeen?: boolean;
  /** Raised on another device of the account and brought here (store/copies.ts): shown under that account alone. */
  came?: true;
  /** `title`, `content` and `salt` as ciphertext; then `title` is "" and the other two are absent. */
  sealed?: Sealed;
}

/**
 * Fields of a record as ciphertext: AES-256-GCM of their JSON under the store key of the account
 * `by` (`ownerKey`), with the store's name and the record's key bound as associated data, so a
 * blob moved to another record does not open.
 */
export interface Sealed {
  by: string;
  iv: Uint8Array;
  ct: Uint8Array;
}

/**
 * A money action on its way from this device, kept before the wallet is asked and until it
 * lands, reverts or is dropped, so a reload follows it instead of offering it again. `id` is the action and its place: `fund:<handKey>`, `extend:<handKey>`,
 * `refund:<handKey>`, `withdraw:<chainId>:<payee>:<token>`, `transfer:<chainId>:<account>:<token>`, `tip:<handKey>:<giveHash>`.
 */
export interface SendRecord {
  id: string;
  intent: Intent;
}

/** How many chat keys beside the first are kept of one Give, and what stands for "more than that". */
export const MOST_TALKS = 8;
export const ANY_TALK = "*";

export interface InboxRecord {
  /** The Give's hash, or another id that stands for one Give. */
  id: string;
  hand: string;
  /** A give link holds no secret by its format. */
  giveLink: string;
  /** This device's clock (`deviceClock`), labelled so wherever it is shown. */
  firstSeen: number;
  /**
   * When the helper wrote it, as `HeardRecord.pos` tells a message's place: the moment it arrived
   * when this device saw it arrive, else its writer's time, never later than `firstSeen`. None on
   * a pasted copy, which stands at `firstSeen`.
   */
  pos?: number;
  /** The route's keys as seen, for judging re-signed Gives. */
  routeKeys?: string[];
  words?: string;
  replyTo?: string;
  /** Other chat keys the same Give came under: whoever has its link can send it again under a key of their own. Past `MOST_TALKS` of them, `ANY_TALK`. */
  talks?: string[];
  /** The id of the gift wrap it came in, as relays know it; none on a pasted copy. */
  wrap?: string;
  /**
   * Core's `checkGive` said yes to this Give on this device at least once. It says nothing about
   * now: Core is asked again on every visit. It only lets the page show the conversation that
   * belongs to the answer while Core is being asked, instead of a card that says "checking".
   */
  accepted?: true;
  /** The tips sent to this answer from this device: each one's transaction and what left the account, in the token's smallest unit. */
  tipped?: { tx: Hex; amount: string }[];
  /**
   * The raiser's own replies to this answer as an earlier build kept them, oldest first. Read, never
   * written: a reply is now an outbox entry, written down before it is sent.
   */
  sent?: { text: string; at: number }[];
  /** `words` and `sent` as ciphertext; then both are absent. */
  sealed?: Sealed;
}

/**
 * One message of the other person in a conversation, kept when it first reached this device and
 * never written again: a relay that no longer has it, or that cannot be reached, takes nothing
 * away from what was read here.
 */
export interface HeardRecord {
  /** `thread:message id` (the message's own id, the same on every relay and every retry). */
  id: string;
  /** The conversation: `handKey|the giver's chat key` on the raiser's device, the chat key's public key on the giver's. */
  thread: string;
  text: string;
  /** The message's own time (seconds, its writer's clock). */
  at: number;
  /**
   * Where it stands in the conversation here (milliseconds, this device's clock, `deviceClock`):
   * the moment it arrived, when this device saw it arrive; else its writer's time, never later
   * than the moment it was first read here.
   */
  pos: number;
  /**
   * On the giver's device, the raiser's signed reply the message carried (@ahand/deliver `SignedReply`):
   * kept as it came, checked when it is shown. A giver's side is plain.
   */
  signedReply?: { sig: Hex; reward: string };
  /** `text` as ciphertext; then `text` is "". */
  sealed?: Sealed;
}

/**
 * An answer this device wrote that no outbox entry holds: the Hand named no inbox, the build has no
 * relay, or the entry could not be written. It is the giver's own record, as an outbox entry is
 * for an answer that was sent: the words and the salt they were hashed under into the Give's
 * dataHash (@ahand/sdk `answerData`), so the giver can prove them later. Never sent anywhere. A
 * giver has no account, so it is plain, as the rest of a giver's side is.
 */
export interface GivenRecord {
  /** A random id, never an outbox entry's key: the answer's page is `/my/given/<id>`. */
  id: string;
  hand: { chainId: number; core: string; handId: string };
  /** A give link holds no secret by its format. */
  giveLink: string;
  words?: string;
  answerSalt: Hex;
  /** When it was written (seconds, this device's clock). */
  at: number;
}

/**
 * What a giver holds back of an answer that was sent: the gist, which goes to the raiser only when
 * the giver sends it (the giver's own devices have it sealed before that, helped.ts), and the Give's signer, whom a signed reply must name. Keyed by the Give's chat
 * key's public half, the conversation's id on the giver's device (`HeardRecord.thread`). The
 * hook went with the Give; the Give's dataHash commits to hook and gist together (screens/give
 * `answerWords`), under the salt the outbox entry keeps. A giver has no account, so it is plain.
 */
export interface HeldRecord {
  id: string;
  hand: { chainId: number; core: string; handId: string };
  giveLink: string;
  /** The signer of the Give: the giver a signed reply names. */
  giver: Address;
  /** Written while no account was in: only such an answer goes under a link for another device (by-link.ts). */
  nobodyIn?: true;
  /** A link carried it: away from here, or to here, and then nobody knows it for this person's own. */
  byLink?: "given" | "brought";
  /** The address the Hand's description names under `reply.a1`, the key a signed reply must be signed by; none on a Hand raised before reply keys. */
  reply?: Address;
  hook?: string;
  gist?: string;
  /** When the gist was written into the outbox (seconds, this device's clock); absent while it waits. */
  sent?: number;
  /** The Hand ended with the gist not sent: no page but the answer's own waits for a reply any more (screens/give/release.ts). */
  over?: true;
  /** Gift wraps of the raiser's replies that reached this device while the conversation was on no screen: said as read once it is. */
  unread?: string[];
  /** When it was written (seconds, this device's clock). */
  at: number;
}

/**
 * What the relays keep of a short link made on this device (short-keep.ts): the signed, encrypted
 * events themselves, so the device can give them back to a relay that lost them. They hold no key of
 * the link and cannot be changed, but a card's record opens with the key in the link's path and shows
 * what a chat's card shows, so both are ciphertext here, under the device's `vault` key, and the id
 * says nothing of the link.
 */
interface LinkRecord {
  id: string;
  iv: Uint8Array;
  ct: Uint8Array;
  /** When the relays may drop them (seconds). */
  until: number;
  /** When this device last looked after them (ms, `deviceClock`). */
  tended: number;
}

/** A kept link without its contents: enough to say whether it is due. */
export interface LinkStamp {
  id: string;
  until: number;
  tended: number;
}

export interface ShakenRecord {
  id: string;
  hand: string;
  chainId: number;
  core: string;
  handId: string;
  /** The shaker's position on the route. */
  position: number;
  payee?: string;
  /** The account that was in as it was passed on, named in the link or not: whose list it is in on other devices (helped.ts). It is said to nobody else. */
  by?: string;
  /** The links made here at this place, the latest last: how the device knows its own when one is opened again (screens/shake/own.ts). Absent in what an older build kept. */
  made?: OwnPass[];
}

/** How many of the links made at one place are kept. */
export const MADE_KEPT = 20;

/** A pass this device made. */
export interface OwnPass {
  /** The key the pass handed the Hand to, as an address, lower case. Not a secret. */
  key: string;
  /** The path of the open short link the person had come by (`/<open key>`): only a public Hand has one, and it hides nothing. */
  from?: string;
}

export interface Prefs {
  lang?: "en" | "ru";
  lens?: boolean;
  theme?: "light" | "dark";
  /** The raiser has sent a signed reply, under the line that says what it gives (screens/my/Answer.tsx). */
  signedReplySaid?: boolean;
  /** A Farcaster client has been asked once on this device to add the app, for notifications (notify.ts). */
  notifyAsked?: boolean;
  /** The person turned sync off on this device: it gives the account's other devices nothing and asks them for nothing (store/copies.ts). */
  syncOff?: true;
  /** The address of the push subscription this browser put into its watches last, to take it back once it is gone (notify.ts). */
  pushed?: string;
  /** Addresses of this browser's push subscriptions taken back that watches this device kept may still name, the newest first: each page takes them out of the watches it opens (notify.ts). */
  pushGone?: string[];
  /** How many comments the raiser has seen under each public Hand of this device, by its key (screens/my/said.ts). */
  said?: Record<string, number>;
  /** The previews of the links this device hands over stand on ink (shell/card-ink.ts). */
  cardInk?: boolean;
  /** Links and replies are unlocked anew on every visit, and nothing of an unlock is kept (store/keys.ts "kept unlocks"). */
  askUnlock?: boolean;
  /** The person turned "Names from other services" off: the index of names is asked nothing from this device (names.ts). */
  namesOff?: true;
  /** The viewer's own name, as the account's own page read it from the index last: one record, replaced, never a list (names.ts `keepOwnName`). */
  ownName?: OwnName;
}

/** A name the index gave the viewer's own account. */
export interface OwnName {
  /** The account, lower case. */
  address: string;
  /** As it is written on screen: "@mila", "mila.eth". */
  name: string;
  source: "farcaster" | "ens" | "basenames";
}

/**
 * How far a log read got on this device, so a reload goes on from there instead of from the
 * Hand's first block (screens/my/tips.tsx). Blocks and sums are decimal strings. Nothing here is a
 * secret: the place's address or give link already sits in `shaken` or `inbox`.
 */
export interface CursorRecord {
  /** `<read>:<chainId>:<core>:<handId>:<place>`. */
  id: string;
  /** The first block the read covers: the Hand's opening block. */
  from: string;
  /** The last block read. */
  to: string;
  /** What the logs from `from` to `to` add up to. */
  sum: string;
  /** An answer's place: its Give's hash and payee, read once from its link. An older build kept the signer in the hash's place. */
  give?: { hash?: Hex; payee: Address };
  /** An answer's place: its latest tips one by one, the oldest first; absent in what an older build kept. */
  tips?: { id: string; amount: string; at: number }[];
}

/**
 * The key this device signs its public comments under one Hand with (src/lists.ts), so a second
 * comment there comes from the same author. Each Hand has its own: nothing public ties a person's
 * comments under two Hands together. Comments an account put its name on have a key of their own, so
 * what the same person wrote there without a name stays without one. It signs no Shake, no Give and
 * moves no money.
 */
export interface VoiceRecord {
  /** `handKey` of the Hand; with `#` and an account after it, the key that account put its name on there. */
  hand: string;
  secret: Hex;
  /** That account's own word that the key is its, asked for once. */
  wallet?: BitsocialWallet;
}

/**
 * The words of a 👎 this device puts (screens/down/why.ts), from the press on, before the 👎 is
 * sent: once its place is known, with the sealed event itself, which only its writer and the Hand's
 * readers can open, so the device can give it back to a relay that lost it. `id` names the Hand,
 * the side and the account (`whyIdOf`): Signals takes one 👎 there. On a Hand this device raised the
 * words are sealed for its raiser, as everything else of it is: whoever uses the device after the
 * account reads none of them. A helper's words have no account here to seal for and stay as they
 * were sent.
 */
export interface WhyKept {
  id: string;
  /** `handKey` of the Hand. */
  hand: string;
  /** The side the 👎 is put on. */
  role: "raiser" | "giver";
  /** The account that puts it, lower case. */
  from: string;
  text: string;
  /** Who reads them: everyone, or the holders of the Hand's link. */
  mode: "public" | "link";
  /** What the words commit to, as the 👎 carries it: how its 👎 is told on the chain. */
  textHash: Hex;
  /** The 👎's transaction and the place of its `Down`, once known. */
  tx?: Hex;
  log?: number;
  /** The sealed record, signed once by a key nobody keeps; absent until the place is known. */
  event?: NostrEvent;
  /** When the relays last served it back (ms, `deviceClock`); absent while it has not gone out. */
  stored?: number;
}

interface EscrowRecord {
  intent: string;
  iv: Uint8Array;
  ciphertext: Uint8Array;
  /** The chain's time (seconds, the latest block) when the raise that made it read the chain. */
  lockedAt?: number;
  /** The chain's time when the "up" screen first showed the link. */
  shownAt?: number;
}

/** What this device keeps for a key watched for notifications (src/notify.ts). */
export interface WatchRecord {
  /** The key's public half, without `0x`: the author of the watch. */
  pubkey: string;
  /** The watch on the relays, as it was signed. */
  event?: NostrEvent;
  /** The last watch the relays were seen to hold from here: a later one there that is neither is another device's. */
  seen?: { id: string; at: number };
  /** Marks of genuine messages read here that no relay's watch is known to name, the newest last. */
  read: string[];
}

/** What the sweep needs of a locked copy: never its contents. */
export interface EscrowStamp {
  intent: string;
  lockedAt?: number;
  shownAt?: number;
}

/** `chainId:core:handId`, the one spelling of a Hand used as an index here. */
export function handKey(chainId: number, core: string, handId: bigint | string | number): string {
  return `${chainId}:${core.toLowerCase()}:${handId.toString()}`;
}

/**
 * The device's own clock, read here and nowhere in screens/, ui/ or chain/ (the clock guard):
 * it is used only for "first seen on this device" times, which are labelled as such, and for the
 * day in UTC by which aHand's sponsor counts a free raise (wallet/free.ts), its server's clock. Every
 * "now" that a state, a countdown or an expiry depends on is the chain's.
 */
export function deviceClock(): number {
  return Date.now();
}

/* ─────────────────────────────────────────────────────────── opening ── */

let factory: IDBFactory | undefined;
let name = DB_NAME;
let opening: Promise<IDBDatabase> | undefined;

/** Tests point the store at their own factory or database name; the app never calls this. */
export function configureDb(options: { factory?: IDBFactory; name?: string }): void {
  closeDb();
  handOwners.clear(); // another database holds other Hands
  deviceKeys.clear();
  spareKeys.clear();
  factory = options.factory;
  name = options.name ?? DB_NAME;
}

/** Closes the connection; the next call opens it again. */
export function closeDb(): void {
  const pending = opening;
  opening = undefined;
  void pending?.then((db) => db.close()).catch(() => undefined);
}

function upgrade(db: IDBDatabase): void {
  const has = (store: string) => db.objectStoreNames.contains(store);
  if (!has("books")) db.createObjectStore("books", { keyPath: "raiser" });
  if (!has("hands")) {
    const hands = db.createObjectStore("hands", { keyPath: "intent" });
    hands.createIndex("raiser", "raiser");
    hands.createIndex("hand", "hand");
  }
  if (!has("inbox")) db.createObjectStore("inbox", { keyPath: "id" }).createIndex("hand", "hand");
  if (!has("outbox")) db.createObjectStore("outbox");
  if (!has("shaken")) db.createObjectStore("shaken", { keyPath: "id" }).createIndex("hand", "hand");
  if (!has("prefs")) db.createObjectStore("prefs");
  if (!has("vault")) db.createObjectStore("vault");
  if (!has("escrow")) db.createObjectStore("escrow", { keyPath: "intent" });
  if (!has("sends")) db.createObjectStore("sends", { keyPath: "id" });
  if (!has("heard")) db.createObjectStore("heard", { keyPath: "id" }).createIndex("thread", "thread");
  if (!has("given")) db.createObjectStore("given", { keyPath: "id" });
  if (!has("held")) db.createObjectStore("held", { keyPath: "id" });
  if (!has("links")) db.createObjectStore("links", { keyPath: "id" });
  if (!has("watches")) db.createObjectStore("watches", { keyPath: "pubkey" });
  if (!has("cursors")) db.createObjectStore("cursors", { keyPath: "id" });
  if (!has("voices")) db.createObjectStore("voices", { keyPath: "hand" });
  if (!has("copies")) db.createObjectStore("copies", { keyPath: "id" }).createIndex("by", "by");
  if (!has("whys")) db.createObjectStore("whys", { keyPath: "id" }).createIndex("hand", "hand");
}

/** The open database. Rejects where storage is refused (some private windows): callers carry on without it. */
export function openDb(): Promise<IDBDatabase> {
  if (opening) return opening;
  const source = factory ?? globalThis.indexedDB;
  if (!source) return Promise.reject(new Error("IndexedDB is not available here"));
  opening = new Promise<IDBDatabase>((resolve, reject) => {
    const request = source.open(name, DB_VERSION);
    request.onupgradeneeded = () => upgrade(request.result);
    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        opening = undefined;
      };
      // The browser dropped the connection itself (its storage process ended, or the site's data was
      // cleared): the next call opens another, or everything in this tab would fail until a reload.
      const mine = opening;
      db.onclose = () => {
        if (opening === mine) opening = undefined;
      };
      resolve(db);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("IndexedDB upgrade blocked by another tab"));
  });
  opening.catch(() => {
    opening = undefined;
  });
  return opening;
}

function settled(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    tx.onerror = () => reject(tx.error);
  });
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// IDBRequest is invariant in its result; requests whose result is not read are passed as this.
type AnyRequest = IDBRequest<any>;

async function single<T>(store: StoreName, mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T> | AnyRequest): Promise<T> {
  const db = await openDb();
  const tx = db.transaction(store, mode);
  const value = result(act(tx.objectStore(store)) as IDBRequest<T>);
  value.catch(() => undefined); // its error also aborts the transaction, which is what is thrown
  await settled(tx);
  return value;
}

/* ─────────────────────────────────────────── the account's sealed copies ── */

/** One signed event of an account's copy (store/copies.ts): ciphertext, and which records it holds. */
export interface CopyRecord {
  id: string;
  by: string;
  event: NostrEvent;
  ids: string[];
  /** Relays served it back after taking it, or it came from one. Without it the event is given again on every round. */
  stored?: true;
  /** It holds a record this device passed over: opened again on the next visit. */
  passed?: true;
}

export function copiesOf(by: string): Promise<CopyRecord[]> {
  return single("copies", "readonly", (s) => s.index("by").getAll(by) as IDBRequest<CopyRecord[]>);
}

export function keepCopy(copy: CopyRecord): Promise<void> {
  return single("copies", "readwrite", (s) => s.put(copy)).then(() => undefined);
}

/** Writes on copies that relays hold them. One dropped meanwhile stays dropped. */
export async function markStored(ids: readonly string[]): Promise<void> {
  const tx = (await openDb()).transaction("copies", "readwrite");
  const store = tx.objectStore("copies");
  for (const id of ids) {
    const read = store.get(id) as IDBRequest<CopyRecord | undefined>;
    read.onsuccess = () => {
      if (read.result) store.put({ ...read.result, stored: true });
    };
  }
  await settled(tx);
}

/** Lets go of copies whose records stand in newer ones. */
export async function dropCopies(ids: readonly string[]): Promise<void> {
  for (const id of ids) await single("copies", "readwrite", (s) => s.delete(id));
}

/** What an account's keys were before the turn it is at: the masters of its earlier confirmations by their turns, 0 for the confirmation's first form. */
export interface Earlier {
  masters: Record<number, Hex>;
  /** The account's word that it went over to this turn (@ahand/sdk `movedText`), to be given again to relays that lost it. */
  moved?: Hex;
}

const earlierName = (by: string, turn: number) => `earlier:${turnName(by, turn)}`;
/** Keeps them, sealed under a key of their own that the present master alone gives (@ahand/sdk `earlierStoreKeyOf`): an earlier confirmation is asked once on a device. */
export async function keepEarlier(by: string, turn: number, earlier: Earlier, key: CryptoKey): Promise<void> {
  const id = earlierName(by, turn);
  const sealed = await seal("copies", id, by, key, { ...earlier });
  await single("copies", "readwrite", (s) => s.put({ id, sealed }));
}

export async function earlierKept(by: string, turn: number, key: CryptoKey): Promise<Earlier | undefined> {
  const id = earlierName(by, turn);
  const kept = await single("copies", "readonly", (s) => s.get(id) as IDBRequest<{ sealed?: Sealed } | undefined>);
  return kept?.sealed ? ((await unseal("copies", id, kept.sealed, [key])) as unknown as Earlier | undefined) : undefined;
}

const ownWrites = new Set<(store: string) => void>();
/** Calls `listener` with the store after a record a copy may hold was written there. */
export function onOwnWrite(listener: (store: string) => void): void {
  ownWrites.add(listener);
}
const wrote = (store: string) => {
  if (store === "hands" || store === "held" || store === "shaken") for (const listener of ownWrites) listener(store);
};

/* ──────────────────────────────────────────────────────── plain access ── */

interface Records {
  books: BookRecord;
  hands: HandRecord;
  inbox: InboxRecord;
  shaken: ShakenRecord;
  sends: SendRecord;
  heard: HeardRecord;
  given: GivenRecord;
  held: HeldRecord;
  watches: WatchRecord;
  cursors: CursorRecord;
  voices: VoiceRecord;
  whys: WhyKept;
}
type Keyed = keyof Records;

/* ───────────────────────────────────────────────────────────── sealing ── */

/**
 * What the device keeps for an account is ciphertext without that account.
 *
 * The key. An account whose keys confirmation repeats has a store key derived from it
 * (@ahand/sdk `storeKeyOf`): the same key on every visit, never written anywhere. An account
 * whose confirmations differ has none to derive, so the device makes it one at random and keeps
 * it, non-extractable, in `vault`: that key opens for whoever uses this browser's storage with
 * this site's code, so for such an account sealing hides nothing from the device itself
 * (store/keys.ts says which kind an account is).
 *
 * In memory. `setStoreKey` is called when the account confirms its keys, `dropStoreKey` when it
 * leaves; in between this module seals on every write and opens on every read. A read without the
 * key returns the record with `sealed` on it and the sealed fields empty or absent; writing such a
 * record back keeps the ciphertext as it was, and words a writer put beside that ciphertext are
 * not written (they cannot be merged into it unseen; whoever reads with the key gets them again).
 *
 * Nothing of an account's is written in the clear. A write that finds no key in memory for the
 * record's account (it began before the account left, or runs with nobody in) is sealed with the
 * key this device keeps for the account, made then if there is none (`deviceStoreKey`). That key
 * opens nothing by itself: it is taken only when the account confirms its keys again, beside the
 * derived one (`takeDeviceStoreKey`). Only a device that refuses to keep a key writes plain.
 *
 * What is sealed: `hands` title, content, salt; `inbox` words, sent; `heard` text; `whys` the words
 * of a 👎 put on a Hand this device raised; `outbox` the text of a reply written from a Hand's
 * inbox key (an entry with a wrap and no chat key). Whose it
 * is: a Hand's record names its raiser; an answer, a message and a reply belong to the raiser of
 * the Hand they are about, found in `hands`. Records of a Hand this device does not hold, and
 * everything a giver's side keeps, have no account to seal for and stay plain.
 */

/** The account a record is sealed for: the raiser on a chain and Core (the keys message is bound to all three). */
export function ownerKey(chainId: number, core: string, raiser: string): string {
  return `${chainId}:${core.toLowerCase()}:${raiser.toLowerCase()}`;
}

// A Hand's inboxSecret and replySecret stay in the clear: their presence is how a raise that the
// account cannot rebuild is told apart before the account confirms (screens/raise/flow.ts,
// screens/my/session.ts), and sealing them hid the locked copy after a reload (2026-12-09). On a
// Hand that came from another device they are sealed too (`fieldsOf`): it was not raised here, and
// whoever uses this device after the account must not read its answers or write as its raiser.
const SEALED_FIELDS = {
  hands: ["title", "content", "salt"],
  inbox: ["words", "sent"],
  heard: ["text"],
  whys: ["text"],
} as const;
const fieldsOf = (store: keyof typeof SEALED_FIELDS, record: Record<string, unknown>): readonly string[] => (store === "hands" && record.came === true ? [...SEALED_FIELDS.hands, "inboxSecret", "replySecret", "seed"] : SEALED_FIELDS[store]);
type SealedStore = keyof typeof SEALED_FIELDS | "outbox" | "copies";
/** Fields a record type requires: emptied, not removed, when sealed. */
const REQUIRED: Record<string, string> = { title: "", text: "" };

const storeKeys = new Map<string, CryptoKey>();
/**
 * More keys that open for an account and never seal. One is the key this device keeps for it
 * (`deviceStoreKey`), beside a store key derived from its confirmation. An account has both when
 * its confirmation once gave another answer than before (store/keys.ts "changed"): what was
 * written on those visits is sealed with the device's key, and must open when the earlier answer,
 * and the derived key with it, is back. The others are the store keys of its earlier confirmations:
 * what was sealed with them stays as it was written.
 */
const spareKeys = new Map<string, CryptoKey[]>();
/** The device-kept keys read in this tab: one object per account, so two reads can be compared. */
const deviceKeys = new Map<string, CryptoKey>();
/**
 * What happened to an account's store keys. "first": it had none here, and what was ciphertext may
 * open now. "more": it stays in, with one more key or another in the place of the first; what is
 * shown of it stays shown while it is read again. "left": its keys are gone, and what is shown of it goes at once.
 */
export type KeysChange = "first" | "more" | "left";
const keyListeners = new Set<(change: KeysChange) => void>();
let keysVersion = 0;

function keysChanged(change: KeysChange): void {
  keysVersion++;
  for (const listener of [...keyListeners]) listener(change);
}

/**
 * The account's store key, for as long as this tab may read and write what the device keeps for it.
 * `beside`: keys that only open (`addSpareKey`), taken in the same moment, so nothing they open is
 * read without them in between.
 */
export function setStoreKey(by: string, key: CryptoKey, beside: readonly CryptoKey[] = []): void {
  const had = storeKeys.get(by);
  const spare = spareKeys.get(by) ?? [];
  const added = beside.filter((one) => !spare.includes(one));
  if (had === key && added.length === 0) return;
  storeKeys.set(by, key);
  if (added.length > 0) spareKeys.set(by, [...spare, ...added]);
  keysChanged(had ? "more" : "first");
}

/** Beside the account's store key: one that only opens what was sealed with it before. */
export function addSpareKey(by: string, key: CryptoKey): void {
  const had = spareKeys.get(by) ?? [];
  if (had.includes(key)) return;
  spareKeys.set(by, [...had, key]);
  keysChanged("more");
}

/** Lets go of the store keys of a raiser (on every chain and Core): what is sealed for them is ciphertext again. */
export function dropStoreKeysOf(raiser: string): void {
  const tail = `:${raiser.toLowerCase()}`;
  let dropped = false;
  for (const by of [...storeKeys.keys()]) if (by.endsWith(tail)) dropped = storeKeys.delete(by) || dropped;
  for (const by of [...spareKeys.keys()]) if (by.endsWith(tail)) dropped = spareKeys.delete(by) || dropped;
  for (const by of [...deviceKeys.keys()]) if (by.endsWith(tail)) deviceKeys.delete(by);
  if (dropped) keysChanged("left");
}

/** The accounts (`ownerKey`) whose store keys this tab holds now. */
export function storeKeyOwners(): string[] {
  return [...storeKeys.keys()];
}

/** Calls `listener` whenever a store key arrives or leaves, with what happened: what a screen read before may open now, or no longer. */
export function onStoreKeys(listener: (change: KeysChange) => void): () => void {
  keyListeners.add(listener);
  return () => keyListeners.delete(listener);
}

/** A number that changes whenever a store key arrives or leaves. */
export function storeKeysVersion(): number {
  return keysVersion;
}

/** A store key from the 32 bytes the account's confirmation gives (@ahand/sdk `storeKeyOf`). */
export function importStoreKey(bytes: Hex): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", new Uint8Array(hexToBytes(bytes)), "AES-GCM", false, ["encrypt", "decrypt"]);
}

/**
 * The store key of an account that has none to derive: made at random on first use and kept,
 * non-extractable, in `vault`. It is this device's, not the account's: another device cannot open
 * what this one sealed, and neither can this one once its storage is cleared.
 */
export async function deviceStoreKey(by: string): Promise<CryptoKey> {
  const existing = await keptDeviceKey(by);
  if (existing) return existing;
  const name = `store:${by}`;
  const made = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  try {
    await single("vault", "readwrite", (s) => s.add(made, name));
    deviceKeys.set(by, made);
    return made;
  } catch {
    const theirs = await keptDeviceKey(by);
    if (!theirs) throw new Error("the account's device key could not be kept");
    return theirs;
  }
}

/** The key this device keeps for an account, if it keeps one: never made here. */
export async function keptDeviceKey(by: string): Promise<CryptoKey | undefined> {
  const known = deviceKeys.get(by);
  if (known) return known;
  const kept = await single("vault", "readonly", (s) => s.get(`store:${by}`) as IDBRequest<CryptoKey | undefined>);
  if (kept) deviceKeys.set(by, kept);
  return kept;
}

/**
 * Takes the store key this device keeps for an account, if it keeps one (`deviceStoreKey` made
 * it): true when the account has a key in memory now. For what the device may do for such an
 * account with nobody in, as it already does with the locked copy of a new Hand's seed: the device
 * holds everything needed, so the account's presence adds no secret. Beside a store key derived
 * from the account's confirmation, the device's key only opens (`spareKeys`).
 */
export async function takeDeviceStoreKey(by: string): Promise<boolean> {
  const kept = await keptDeviceKey(by);
  const held = storeKeys.get(by);
  if (!kept) return held !== undefined;
  if (!held) setStoreKey(by, kept);
  else if (held !== kept) addSpareKey(by, kept);
  return true;
}

const bound = (store: SealedStore, id: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(`aHand.store/1:${store}:${id}`);

async function seal(store: SealedStore, id: string, by: string, key: CryptoKey, fields: Record<string, unknown>): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(fields));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bound(store, id) }, key, plain));
  return { by, iv, ct };
}

/** The sealed fields, or undefined without the account's key (or when the blob is not this record's). */
async function unseal(store: SealedStore, id: string, sealed: Sealed, keys: readonly (CryptoKey | undefined)[] = [storeKeys.get(sealed.by), ...(spareKeys.get(sealed.by) ?? [])]): Promise<Record<string, unknown> | undefined> {
  for (const key of keys) {
    if (!key) continue;
    try {
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(sealed.iv), additionalData: bound(store, id) }, key, new Uint8Array(sealed.ct));
      return JSON.parse(new TextDecoder().decode(plain)) as Record<string, unknown>;
    } catch {
      // Not this key's: the next one, if the account has more.
    }
  }
  return undefined;
}

const handOwners = new Map<string, string>();
/** Conversations of a giver that came from another device of an account: what is written of them here is sealed for it. */
const threadOwners = new Map<string, string>();
export function onThreadOwner(thread: string, by: string): void {
  threadOwners.set(thread.toLowerCase(), by);
}
/** Whether a giver's conversation is an account's, and so opens and closes with its key. */
export function threadOwned(thread: string): boolean {
  return threadOwners.has(thread.toLowerCase());
}

/** The account that raised a Hand this device holds (`handKey` → `ownerKey`), read from `hands` as stored. */
async function ownerOfHand(hand: string): Promise<string | undefined> {
  const known = handOwners.get(hand);
  if (known) return known;
  const [record] = await single("hands", "readonly", (s) => s.index("hand").getAll(hand) as IDBRequest<HandRecord[]>);
  if (!record) return undefined;
  const by = ownerKey(record.chainId, record.core, record.raiser);
  handOwners.set(hand, by);
  return by;
}

/** Whether a conversation may be shown now: its account's store key is in, or it has no account (a giver's own, on this device). */
export async function threadOpens(thread: string): Promise<boolean> {
  const by = await ownerOf("heard", { thread });
  return by === undefined ? !thread.includes("|") : storeKeys.has(by);
}

const ID_FIELD = { hands: "intent", inbox: "id", heard: "id", whys: "id" } as const;

function ownerOf(store: keyof typeof SEALED_FIELDS, record: Record<string, unknown>): Promise<string | undefined> {
  if (store === "hands") return Promise.resolve(ownerKey(record.chainId as number, record.core as string, record.raiser as string));
  if (store === "inbox" || store === "whys") return ownerOfHand(record.hand as string);
  const thread = record.thread as string;
  // The raiser's side names the Hand before a bar; a giver's conversation has an account only when it came from the account's other device.
  return thread.includes("|") ? ownerOfHand(thread.slice(0, thread.indexOf("|"))) : Promise.resolve(threadOwners.get(thread.toLowerCase()));
}

/** The private fields a record carries in the clear: a required one counts only when it says something. */
function clearFields(store: keyof typeof SEALED_FIELDS, record: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const name of fieldsOf(store, record)) {
    const value = record[name];
    if (value === undefined || (name in REQUIRED && value === REQUIRED[name])) continue;
    out[name] = value;
  }
  return out;
}

function withoutFields(store: keyof typeof SEALED_FIELDS, record: Record<string, unknown>): Record<string, unknown> {
  const out = { ...record };
  for (const name of fieldsOf(store, record)) {
    if (name in REQUIRED) out[name] = REQUIRED[name];
    else delete out[name];
  }
  return out;
}

/**
 * The key a write for an account seals with: its store key while it is in, else the key this
 * device keeps for it (made now if there is none), so a writer that outlives the account's
 * presence writes no words in the clear. Undefined only where the device refuses to keep a key.
 */
async function sealingKey(by: string): Promise<CryptoKey | undefined> {
  return storeKeys.get(by) ?? (await deviceStoreKey(by).catch(() => undefined));
}

/** A record as it is written: its private fields sealed for its account. */
async function toStored<S extends Keyed>(store: S, value: Records[S]): Promise<Records[S]> {
  if (!(store in SEALED_FIELDS)) return value;
  const name = store as keyof typeof SEALED_FIELDS;
  const record = value as unknown as Record<string, unknown>;
  const clear = clearFields(name, record);
  // Nothing in the clear: a record read without its key goes back with its ciphertext untouched.
  if (Object.keys(clear).length === 0) return value;
  const { sealed: unopened, ...rest } = record;
  // Read without its key, and given words beside it: the ciphertext stays, the words are not written.
  if (unopened) return { ...withoutFields(name, rest), sealed: unopened } as unknown as Records[S];
  const by = await ownerOf(name, record).catch(() => undefined);
  // Nobody's (a giver's side, a Hand this device does not hold): plain.
  if (!by) return rest as unknown as Records[S];
  const key = await sealingKey(by);
  // A device that refuses to keep a key: plain, and sealed when its account next confirms its keys (`sealKept`).
  if (!key) return rest as unknown as Records[S];
  const sealed = await seal(name, record[ID_FIELD[name]] as string, by, key, clear);
  return { ...withoutFields(name, rest), sealed } as unknown as Records[S];
}

/** A record as it is read: opened when its account's key is here, else with `sealed` still on it. */
async function fromStored<S extends Keyed>(store: S, stored: Records[S]): Promise<Records[S]>;
async function fromStored<S extends Keyed>(store: S, stored: Records[S] | undefined): Promise<Records[S] | undefined>;
async function fromStored<S extends Keyed>(store: S, stored: Records[S] | undefined): Promise<Records[S] | undefined> {
  if (!stored || !(store in SEALED_FIELDS)) return stored;
  const name = store as keyof typeof SEALED_FIELDS;
  const record = stored as unknown as Record<string, unknown>;
  const sealed = record.sealed as Sealed | undefined;
  if (!sealed) return stored;
  const fields = await unseal(name, record[ID_FIELD[name]] as string, sealed);
  if (!fields) return stored;
  const { sealed: _opened, ...rest } = record;
  return { ...rest, ...fields } as unknown as Records[S];
}

const fromStoredAll = <S extends Keyed>(store: S, stored: Records[S][]): Promise<Records[S][]> => Promise.all(stored.map((one) => fromStored(store, one)));

/** Writes one record of a keyed store (`Records`), sealing what is its account's. */
export async function put<S extends Keyed>(store: S, value: Records[S]): Promise<void> {
  const stored = await toStored(store, value);
  await single(store, "readwrite", (s) => s.put(stored));
  wrote(store);
}

/**
 * Writes one record only if none has its key yet (IndexedDB `add`): true when written, false when
 * a record was already there, which is left as it was. One transaction, so two tabs cannot both
 * write first.
 */
export async function putIfAbsent<S extends Keyed>(store: S, value: Records[S]): Promise<boolean> {
  const stored = await toStored(store, value);
  const db = await openDb();
  const tx = db.transaction(store, "readwrite");
  const request = tx.objectStore(store).add(stored);
  const written = new Promise<boolean>((resolve, reject) => {
    request.onsuccess = () => resolve(true);
    request.onerror = (event) => {
      if (request.error?.name === "ConstraintError") {
        // The record that is there stays; the transaction ends quietly instead of aborting.
        event.preventDefault();
        event.stopPropagation();
        resolve(false);
      } else reject(request.error);
    };
  });
  written.catch(() => undefined);
  await settled(tx);
  return written;
}

/** Reads one record of a keyed store by its key. */
export async function get<S extends Keyed>(store: S, key: string): Promise<Records[S] | undefined> {
  return fromStored(store, await single(store, "readonly", (s) => s.get(key) as IDBRequest<Records[S] | undefined>));
}

/** Deletes one record of a keyed store. */
export function remove(store: Keyed, key: string): Promise<void> {
  return single(store, "readwrite", (s) => s.delete(key)).then(() => undefined);
}

/** Every record of a keyed store. */
export async function all<S extends Keyed>(store: S): Promise<Records[S][]> {
  return fromStoredAll(store, await single(store, "readonly", (s) => s.getAll() as IDBRequest<Records[S][]>));
}

/** The records of hands, inbox or shaken that belong to one Hand (`handKey`). */
export async function forHand<S extends "hands" | "inbox" | "shaken" | "whys">(store: S, hand: string): Promise<Records[S][]> {
  return fromStoredAll(store, await single(store, "readonly", (s) => s.index("hand").getAll(hand) as IDBRequest<Records[S][]>));
}

/** Writes on an inbox record that Core accepted its Give once, leaving every other field as the store holds it. True when it was not written before. */
export async function markAccepted(id: string): Promise<boolean> {
  const tx = (await openDb()).transaction("inbox", "readwrite");
  const store = tx.objectStore("inbox");
  const read = store.get(id) as IDBRequest<InboxRecord | undefined>;
  let first = false;
  read.onsuccess = () => {
    const record = read.result;
    if (!record || record.accepted) return;
    store.put({ ...record, accepted: true });
    first = true;
  };
  await settled(tx);
  return first;
}

/** Writes down that a tip to this answer went through, once per transaction. */
export async function markTipped(id: string, hash: Hex, amount: bigint): Promise<void> {
  const tx = (await openDb()).transaction("inbox", "readwrite");
  const store = tx.objectStore("inbox");
  const read = store.get(id) as IDBRequest<InboxRecord | undefined>;
  read.onsuccess = () => {
    const record = read.result;
    const before = record?.tipped ?? [];
    if (record && !before.some((one) => one.tx === hash)) store.put({ ...record, tipped: [...before, { tx: hash, amount: amount.toString() }] });
  };
  await settled(tx);
}

/** Changes what this device keeps for a watched key in one step, so two tabs lose nothing of each other's; undefined takes the record away. */
export async function changeWatch(pubkey: string, change: (now: WatchRecord) => WatchRecord | undefined): Promise<void> {
  const tx = (await openDb()).transaction("watches", "readwrite");
  const store = tx.objectStore("watches");
  const read = store.get(pubkey) as IDBRequest<WatchRecord | undefined>;
  read.onsuccess = () => {
    const next = change(read.result ?? { pubkey, read: [] });
    if (next) store.put(next);
    else store.delete(pubkey);
  };
  await settled(tx);
}

/** The other person's messages this device keeps for one conversation. */
export async function heardIn(thread: string): Promise<HeardRecord[]> {
  return fromStoredAll("heard", await single("heard", "readonly", (s) => s.index("thread").getAll(thread) as IDBRequest<HeardRecord[]>));
}

/** My Hands raised by one account on this device. */
export async function handsOf(raiser: string): Promise<HandRecord[]> {
  return fromStoredAll("hands", await single("hands", "readonly", (s) => s.index("raiser").getAll(raiser.toLowerCase()) as IDBRequest<HandRecord[]>));
}

/** What of an outbox entry this module reads: packages/deliver's `OutboxEntry`, as far as sealing goes. */
interface OutboxShape {
  chatKey?: unknown;
  wrap?: unknown;
  envelope?: { kind?: string; text?: string; replyTo?: string; hand?: { chainId: number; core: string; handId: string } };
  sealed?: Sealed;
}

/**
 * The Hand a reply written from its inbox key is about, or undefined for any other entry. Such an
 * entry holds its wrap and no chat key (packages/deliver `keepKey: false`): only the raiser's
 * replies are written so, and only their words are the account's to seal. A giver's entries keep
 * their chat key and stay plain.
 */
function replyHand(entry: OutboxShape): string | undefined {
  const envelope = entry.envelope;
  if (!envelope || envelope.kind !== "note" || entry.chatKey !== undefined || !envelope.hand) return undefined;
  return handKey(envelope.hand.chainId, envelope.hand.core, envelope.hand.handId);
}

async function outboxToStored<V>(key: string, value: V): Promise<V> {
  const entry = value as OutboxShape;
  const hand = replyHand(entry);
  // Without its words (read without the key) it goes back with its ciphertext untouched.
  if (!hand || typeof entry.envelope!.text !== "string") return value;
  const { sealed: unopened, ...rest } = entry;
  const { text, ...envelope } = entry.envelope!;
  if (unopened) return { ...rest, envelope, sealed: unopened } as V;
  const by = threadOwners.get((entry.envelope!.replyTo ?? "").toLowerCase()) ?? (await ownerOfHand(hand).catch(() => undefined));
  const storeKey = by ? await sealingKey(by) : undefined;
  if (!by || !storeKey) return rest as V;
  return { ...rest, envelope, sealed: await seal("outbox", key, by, storeKey, { text }) } as V;
}

async function outboxFromStored<V>(key: string, stored: V | undefined): Promise<V | undefined> {
  const entry = stored as OutboxShape | undefined;
  if (!entry?.sealed) return stored;
  const fields = await unseal("outbox", key, entry.sealed);
  if (!fields) return stored;
  const { sealed: _opened, ...rest } = entry;
  return { ...rest, envelope: { ...rest.envelope, text: fields.text } } as V;
}

/**
 * A key-value view of the `outbox` store with the shape packages/deliver's `OutboxStore` takes
 * (get, set, delete, keys). Values must be plain data. The words of a raiser's reply are sealed
 * as they are written and opened as they are read, like every other store's; without the
 * account's key such an entry comes back with `sealed` on it and no `envelope.text`, which is all
 * a retry needs: it republishes the entry's wrap.
 */
export function outboxStore<V>() {
  return {
    get: async (key: string) => outboxFromStored(key, await single("outbox", "readonly", (s) => s.get(key) as IDBRequest<V | undefined>)),
    set: async (key: string, value: V) => {
      const stored = await outboxToStored(key, value);
      await single("outbox", "readwrite", (s) => s.put(stored, key));
    },
    delete: (key: string) => single("outbox", "readwrite", (s) => s.delete(key)).then(() => undefined),
    keys: () => single("outbox", "readonly", (s) => s.getAllKeys()).then((keys) => keys.map(String)),
  };
}

/**
 * Seals what the device already keeps in the clear for an account, once its store key is here:
 * records written by an earlier build, or on a device that refused to keep a key. Each
 * record is written back only if its words are still the ones that were sealed, in one
 * transaction, so a writer that changed it meanwhile is not undone; it is sealed the next time.
 */
export async function sealKept(by: string): Promise<void> {
  if (!storeKeys.has(by)) return;
  const reseal = async (store: keyof typeof SEALED_FIELDS, stored: Record<string, unknown>) => {
    const clear = clearFields(store, stored);
    if (Object.keys(clear).length === 0) return;
    const next = (await toStored(store, stored as never)) as unknown as { sealed?: Sealed };
    if (!next.sealed) return;
    const id = stored[ID_FIELD[store]] as string;
    const seen = JSON.stringify(clear);
    const tx = (await openDb()).transaction(store, "readwrite");
    const records = tx.objectStore(store);
    const read = records.get(id) as IDBRequest<Record<string, unknown> | undefined>;
    read.onsuccess = () => {
      const current = read.result;
      if (current && JSON.stringify(clearFields(store, current)) === seen) records.put({ ...withoutFields(store, current), sealed: next.sealed });
    };
    await settled(tx);
  };

  const hands = (await single("hands", "readonly", (s) => s.getAll() as IDBRequest<HandRecord[]>)).filter((record) => ownerKey(record.chainId, record.core, record.raiser) === by);
  const mine = new Set<string>();
  for (const record of hands) {
    await reseal("hands", record as unknown as Record<string, unknown>);
    if (record.hand) mine.add(record.hand);
  }
  for (const hand of mine) {
    for (const record of await single("inbox", "readonly", (s) => s.index("hand").getAll(hand) as IDBRequest<Record<string, unknown>[]>)) await reseal("inbox", record);
    const threads = IDBKeyRange.bound(`${hand}|`, `${hand}|\uffff`);
    for (const record of await single("heard", "readonly", (s) => s.index("thread").getAll(threads) as IDBRequest<Record<string, unknown>[]>)) await reseal("heard", record);
    for (const record of await single("whys", "readonly", (s) => s.index("hand").getAll(hand) as IDBRequest<Record<string, unknown>[]>)) await reseal("whys", record);
  }
  const keys = (await single("outbox", "readonly", (s) => s.getAllKeys())).map(String);
  for (const key of keys) {
    const stored = await single("outbox", "readonly", (s) => s.get(key) as IDBRequest<OutboxShape | undefined>);
    const hand = stored ? replyHand(stored) : undefined;
    if (!stored || !hand || !mine.has(hand) || typeof stored.envelope!.text !== "string") continue;
    const next = await outboxToStored(key, stored);
    if (!next.sealed) continue;
    const seen = stored.envelope!.text;
    const tx = (await openDb()).transaction("outbox", "readwrite");
    const entries = tx.objectStore("outbox");
    const read = entries.get(key) as IDBRequest<OutboxShape | undefined>;
    read.onsuccess = () => {
      const current = read.result;
      if (!current || current.sealed || current.envelope?.text !== seen) return;
      const { text: _sealedNow, ...envelope } = current.envelope;
      entries.put({ ...current, envelope, sealed: next.sealed }, key);
    };
    await settled(tx);
  }
}

/* ─────────────────────────────────────────────────────────────── prefs ── */

/** Every preference this device chose. Empty where storage is refused. */
export async function loadPrefs(): Promise<Prefs> {
  const db = await openDb();
  const tx = db.transaction("prefs", "readonly");
  const store = tx.objectStore("prefs");
  const [keys, values] = await Promise.all([result(store.getAllKeys()), result(store.getAll())]);
  await settled(tx);
  return Object.fromEntries(keys.map((key, i) => [String(key), values[i]])) as Prefs;
}

export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): Promise<void> {
  return single("prefs", "readwrite", (s): AnyRequest => (value === undefined ? s.delete(key) : s.put(value, key))).then(() => undefined);
}

/* ─────────────────────────────────────────────────────────────── books ── */

function newBook(): Hex {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(8)));
}

/**
 * Takes the raiser's next Hand number on this device, in one transaction, before anything is
 * signed. The book is made here the first time. A number is never given back, even if the
 * raise fails, so two tabs or two calls can never get the same (book, n).
 */
export async function reserveNumber(raiser: string): Promise<{ book: Hex; n: number }> {
  const key = raiser.toLowerCase();
  const db = await openDb();
  const tx = db.transaction("books", "readwrite");
  const store = tx.objectStore("books");
  const taken = new Promise<{ book: Hex; n: number }>((resolve, reject) => {
    const read = store.get(key);
    read.onerror = () => reject(read.error);
    read.onsuccess = () => {
      const record: BookRecord = (read.result as BookRecord | undefined) ?? { raiser: key, book: newBook(), next: 0 };
      const n = record.next;
      const write = store.put({ ...record, next: n + 1 });
      write.onerror = () => reject(write.error);
      write.onsuccess = () => resolve({ book: record.book, n });
    };
  });
  taken.catch(() => undefined); // its error also aborts the transaction, which is what is thrown
  await settled(tx);
  return taken;
}

/** The raiser's book on this device, if one was made. */
export function bookOf(raiser: string): Promise<BookRecord | undefined> {
  return get("books", raiser.toLowerCase());
}

/** Stores whether the account's keys confirmations repeat (asked twice once per account and device). */
export async function setRepeats(raiser: string, repeats: boolean): Promise<void> {
  const key = raiser.toLowerCase();
  const db = await openDb();
  const tx = db.transaction("books", "readwrite");
  const store = tx.objectStore("books");
  const read = store.get(key);
  read.onsuccess = () => {
    const record: BookRecord = (read.result as BookRecord | undefined) ?? { raiser: key, book: newBook(), next: 0 };
    store.put({ ...record, repeats });
  };
  await settled(tx);
}

/** An account's name (`ownerKey`) at a turn of its keys confirmation. */
export const turnName = (by: string, turn: number): string => `${by}#${turn}`;

/** The turn of the keys confirmation this device asks an account for. */
export async function turnHere(raiser: string, by: string): Promise<number> {
  return (await bookOf(raiser))?.turns?.[by] ?? 1;
}

/** What the account said of its keys on another device, kept until this one goes over: a later visit knows it, whatever the relays say then. */
export interface ToldTurn {
  turn: number;
  said: Hex;
  by?: readonly string[];
}
export async function toldHere(raiser: string, by: string): Promise<ToldTurn | undefined> {
  return (await bookOf(raiser))?.told?.[by];
}
export async function keepTold(raiser: string, by: string, told: ToldTurn): Promise<void> {
  const key = raiser.toLowerCase();
  const tx = (await openDb()).transaction("books", "readwrite");
  const store = tx.objectStore("books");
  const read = store.get(key);
  read.onsuccess = () => {
    const record: BookRecord = (read.result as BookRecord | undefined) ?? { raiser: key, book: newBook(), next: 0 };
    if ((record.told?.[by]?.turn ?? 0) < told.turn) store.put({ ...record, told: { ...record.told, [by]: told } });
  };
  await settled(tx);
}

/** From here on this device asks for a later turn. Never for an earlier one again. */
export async function keepTurn(raiser: string, by: string, turn: number): Promise<void> {
  const key = raiser.toLowerCase();
  const tx = (await openDb()).transaction("books", "readwrite");
  const store = tx.objectStore("books");
  const read = store.get(key);
  read.onsuccess = () => {
    const record: BookRecord = (read.result as BookRecord | undefined) ?? { raiser: key, book: newBook(), next: 0 };
    if ((record.turns?.[by] ?? 1) < turn) store.put({ ...record, turns: { ...record.turns, [by]: turn } });
  };
  await settled(tx);
}

/** What this device kept of the account's first keys confirmation on a chain and Core (`BookRecord.marks`). */
export async function keptMark(raiser: string, by: string): Promise<string | undefined> {
  return (await bookOf(raiser))?.marks?.[by];
}

/** Keeps the mark of the account's first keys confirmation; one already kept is never replaced. */
export async function keepMark(raiser: string, by: string, mark: string): Promise<void> {
  const key = raiser.toLowerCase();
  const db = await openDb();
  const tx = db.transaction("books", "readwrite");
  const store = tx.objectStore("books");
  const read = store.get(key);
  read.onsuccess = () => {
    const record: BookRecord = (read.result as BookRecord | undefined) ?? { raiser: key, book: newBook(), next: 0 };
    if (record.marks?.[by] === undefined) store.put({ ...record, marks: { ...record.marks, [by]: mark } });
  };
  await settled(tx);
}

/** What opens the account's keys on this device on a chain and Core (`BookRecord.own`), if anything does. */
export async function ownKeyOf(raiser: string, by: string): Promise<OwnKey | undefined> {
  return (await bookOf(raiser))?.own?.[by];
}

/** Keeps what opens the account's keys here from now on; one already kept is replaced only by the same master's. */
export async function keepOwnKey(raiser: string, by: string, own: OwnKey): Promise<void> {
  const key = raiser.toLowerCase();
  const db = await openDb();
  const tx = db.transaction("books", "readwrite");
  const store = tx.objectStore("books");
  const read = store.get(key);
  read.onsuccess = () => {
    const record: BookRecord = (read.result as BookRecord | undefined) ?? { raiser: key, book: newBook(), next: 0 };
    const was = record.own?.[by];
    if (was && was.mark !== own.mark) return;
    store.put({ ...record, own: { ...record.own, [by]: own } });
  };
  await settled(tx);
}

const ownName = (by: string) => `own:${by}`;
const ownBound = (by: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(`aHand.own/1:${by}`);

/**
 * Keeps an account's own secret on this device, for an account whose keys a key file opens: only
 * ciphertext reaches storage, AES-GCM under the device's vault key, bound to the account. Like a
 * locked copy, it opens for whoever uses this browser's storage with this site's code; the file
 * is what carries the keys to another device.
 */
export async function keepOwnSecret(by: string, secret: Hex): Promise<void> {
  const key = await vaultKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: ownBound(by) }, key, new Uint8Array(hexToBytes(secret))));
  await single("vault", "readwrite", (s) => s.put({ iv, ciphertext }, ownName(by)));
}

/** The own secret this device keeps for an account, or undefined. */
export async function openOwnSecret(by: string): Promise<Hex | undefined> {
  const kept = await single("vault", "readonly", (s) => s.get(ownName(by)) as IDBRequest<{ iv: Uint8Array; ciphertext: Uint8Array } | undefined>);
  if (!kept || !(kept.iv instanceof Uint8Array)) return undefined;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(kept.iv), additionalData: ownBound(by) }, await vaultKey(), new Uint8Array(kept.ciphertext));
    return bytesToHex(new Uint8Array(plain));
  } catch {
    return undefined;
  }
}

const unlockName = (by: string) => `unlock:${by}`;
const unlockBound = (by: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(`aHand.unlock/1:${by}`);

/** What an unlock left on this device (store/keys.ts "kept unlocks"): its result, and an account's own secret when that opened it. */
export interface KeptUnlock {
  master?: Hex;
  repeats: boolean;
  /** Which turn of the keys text the master is from; none for the confirmation's first form and for an own secret's. */
  turn?: number;
  /** The masters of earlier turns. */
  earlier?: Record<number, Hex>;
  /** Heard once, and not seen to repeat. */
  once?: true;
  notKey?: true;
  own?: OwnKey["way"];
  secret?: Hex;
}

/**
 * Keeps an account's unlock on this device, so the next visit opens its links and replies without
 * asking: only ciphertext reaches storage, AES-GCM under the device's vault key, bound to the
 * account, chain and Core. Like a locked copy, it opens for whoever uses this browser's storage with
 * this site's code.
 */
export async function keepUnlock(by: string, kept: KeptUnlock): Promise<void> {
  const key = await vaultKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(kept));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: unlockBound(by) }, key, plain));
  await single("vault", "readwrite", (s) => s.put({ iv, ciphertext }, unlockName(by)));
}

/** The unlocks this device keeps for an account, by session key (`ownerKey`): any chain and Core. One that no longer opens is left out. */
export async function keptUnlocksOf(raiser: string): Promise<{ by: string; kept: KeptUnlock }[]> {
  const tail = `:${raiser.toLowerCase()}`;
  const names = (await single("vault", "readonly", (s) => s.getAllKeys() as IDBRequest<IDBValidKey[]>)).map(String).filter((name) => name.startsWith("unlock:") && name.toLowerCase().endsWith(tail));
  const found: { by: string; kept: KeptUnlock }[] = [];
  for (const name of names) {
    const by = name.slice("unlock:".length);
    const sealed = await single("vault", "readonly", (s) => s.get(name) as IDBRequest<{ iv: Uint8Array; ciphertext: Uint8Array } | undefined>);
    if (!sealed || !(sealed.iv instanceof Uint8Array)) continue;
    try {
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(sealed.iv), additionalData: unlockBound(by) }, await vaultKey(), new Uint8Array(sealed.ciphertext));
      const kept = JSON.parse(new TextDecoder().decode(plain)) as KeptUnlock;
      if (typeof kept.repeats === "boolean") found.push({ by, kept });
    } catch {
      // Altered, or sealed under a vault key that is gone: asked again.
    }
  }
  return found;
}

/** Takes out the unlocks this device keeps: an account's, one session key's, or, with none named, everyone's. */
export async function dropKeptUnlocks(whose?: string): Promise<void> {
  const tail = whose ? `:${whose.toLowerCase()}` : "";
  const names = (await single("vault", "readonly", (s) => s.getAllKeys() as IDBRequest<IDBValidKey[]>)).map(String).filter((name) => name.startsWith("unlock:") && name.toLowerCase().endsWith(tail));
  for (const name of names) await single("vault", "readwrite", (s) => s.delete(name));
}

/* ────────────────────────────────────────────── the locked copy ── */

const VAULT_KEY = "device";

/** The device's AES-GCM key, made non-extractable on first use and kept in `vault`. */
export async function vaultKey(): Promise<CryptoKey> {
  const existing = await single("vault", "readonly", (s) => s.get(VAULT_KEY) as IDBRequest<CryptoKey | undefined>);
  if (existing) return existing;
  const made = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  try {
    await single("vault", "readwrite", (s) => s.add(made, VAULT_KEY));
    return made;
  } catch {
    // Another tab made one first: use that one, so every copy opens with the same key.
    const theirs = await single("vault", "readonly", (s) => s.get(VAULT_KEY) as IDBRequest<CryptoKey | undefined>);
    if (!theirs) throw new Error("the device key could not be kept");
    return theirs;
  }
}

function boundTo(intent: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`aHand.escrow/1:${intent}`);
}

/**
 * Writes the locked copy of a new Hand's seed, before `raise` is sent. Only ciphertext reaches
 * storage: AES-GCM under the vault key, a fresh 12-byte IV, the intent bound as associated data.
 */
export async function lockSeed(intent: string, seed: Hex): Promise<void> {
  if (!isHex(seed) || seed.length < 4) throw new TypeError("lockSeed: the seed must be hex bytes");
  const key = await vaultKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: boundTo(intent) }, key, new Uint8Array(hexToBytes(seed))),
  );
  const record: EscrowRecord = { intent, iv, ciphertext };
  await single("escrow", "readwrite", (s) => s.put(record));
}

/**
 * Opens the locked copy of the seed for this raise intent: undefined when there is none, or when
 * it can no longer be opened (the vault key was cleared or the record was altered).
 */
export async function openSeed(intent: string): Promise<Hex | undefined> {
  const record = await single("escrow", "readonly", (s) => s.get(intent) as IDBRequest<EscrowRecord | undefined>);
  if (!record) return undefined;
  try {
    const key = await vaultKey();
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: new Uint8Array(record.iv), additionalData: boundTo(intent) },
      key,
      new Uint8Array(record.ciphertext),
    );
    return bytesToHex(new Uint8Array(plain));
  } catch {
    return undefined;
  }
}

/**
 * Writes a chain time on the locked copy, once: when the raise read the chain (`lockedAt`), and
 * when the link was first on screen (`shownAt`). A later stamp of the same kind changes nothing.
 */
export async function stampSeed(intent: string, field: "lockedAt" | "shownAt", at: number): Promise<void> {
  const tx = (await openDb()).transaction("escrow", "readwrite");
  const store = tx.objectStore("escrow");
  const read = store.get(intent) as IDBRequest<EscrowRecord | undefined>;
  read.onsuccess = () => {
    const record = read.result;
    if (record && record[field] === undefined) store.put({ ...record, [field]: at });
  };
  await settled(tx);
}

/** Every locked copy's intent and chain times, for the sweep. */
export async function escrowStamps(): Promise<EscrowStamp[]> {
  const records = await single("escrow", "readonly", (s) => s.getAll() as IDBRequest<EscrowRecord[]>);
  return records.map(({ intent, lockedAt, shownAt }) => ({ intent, ...(lockedAt !== undefined ? { lockedAt } : {}), ...(shownAt !== undefined ? { shownAt } : {}) }));
}

/** Deletes the locked copy: when the raiser ticks "I saved the link", or the raise is found reverted. */
export async function dropSeed(intent: string): Promise<void> {
  await single("escrow", "readwrite", (s) => s.delete(intent));
}

/** The intents that still have a locked copy, so a reloaded tab can find its pending raise. */
export function lockedIntents(): Promise<string[]> {
  return single("escrow", "readonly", (s) => s.getAllKeys()).then((keys) => keys.map(String));
}

/* ─────────────────────────────────────────────── the copies of short links ── */

/** A kept link is bound to its own record: moved to another id it does not open. */
function linkBound(id: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`aHand.links/1:${id}`);
}

/** Keeps `events` (JSON) of a short link made here, locked with the device key; gives the record's id. */
export async function keepLink(events: string, until: number, tended: number = deviceClock()): Promise<string> {
  const id = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: linkBound(id) }, await vaultKey(), new TextEncoder().encode(events)));
  const record: LinkRecord = { id, iv, ct, until, tended };
  await single("links", "readwrite", (s) => s.put(record));
  return id;
}

/** Every kept link, without its contents. */
export async function linkStamps(): Promise<LinkStamp[]> {
  const records = await single("links", "readonly", (s) => s.getAll() as IDBRequest<LinkRecord[]>);
  return records.map(({ id, until, tended }) => ({ id, until, tended }));
}

/** The events of a kept link, with `tended` written on it; undefined when it is gone or no longer opens. */
export async function takeLink(id: string, tended: number = deviceClock()): Promise<string | undefined> {
  const tx = (await openDb()).transaction("links", "readwrite");
  const store = tx.objectStore("links");
  let record: LinkRecord | undefined;
  const read = store.get(id) as IDBRequest<LinkRecord | undefined>;
  read.onsuccess = () => {
    record = read.result;
    if (record) store.put({ ...record, tended });
  };
  await settled(tx);
  if (!record) return undefined;
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: new Uint8Array(record.iv), additionalData: linkBound(id) }, await vaultKey(), new Uint8Array(record.ct));
    return new TextDecoder().decode(plain);
  } catch {
    return undefined;
  }
}

export async function dropLink(id: string): Promise<void> {
  await single("links", "readwrite", (s) => s.delete(id));
}
