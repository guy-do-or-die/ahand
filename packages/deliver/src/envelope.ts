/**
 * The envelope a gift wrap carries, the keys that address it, and the checks a received one must pass.
 * Nothing here touches the network.
 */
import { bytesToHex, hexToBytes } from "nostr-tools/utils";
import { generateSecretKey, getPublicKey } from "nostr-tools/pure";

export type Hex = `0x${string}`;

/** Which Hand a message is about. */
export interface HandRef {
  chainId: number;
  core: Hex;
  handId: string;
}

/**
 * The raiser's signed reply (the SDK's `signReply`): the Hand's reply key's signature that
 * it replied to the helper who signed the Give, while the Hand's reward stood at `reward`. Only a
 * note carries one. Its shape is checked here; whether it is that key's, for that helper and that
 * reward, is the reader's to check against the chain.
 */
export interface SignedReply {
  /** 65 bytes, r ‖ s ‖ v. */
  sig: Hex;
  /** The reward it names, in the token's smallest unit, as decimal digits. */
  reward: string;
}

/** What travels inside a gift wrap. A give link holds no secret by format. */
export interface Envelope {
  v: 1;
  kind: "give" | "note";
  hand: HandRef;
  giveLink?: string;
  text?: string;
  /**
   * Optional, and added after the first readers: a reader built before it drops it with every
   * other field it does not know, and reads the note as it always did.
   */
  signedReply?: SignedReply;
  /**
   * A guarded Hand's answer only (a give): one value per hidden-fact slot of the Hand's rule, by
   * the slot's id (`h1`, `h2`). The words the Give's `dataHash` stands for are the text and then
   * these lines (`guardedWords` in the SDK), so the mod can check them against the chain.
   * Optional, and added after the first readers: a reader built before it drops it.
   */
  fields?: Record<string, string>;
  /**
   * A guarded Hand's answer only (a give): the salt the words were hashed under, sealed to the
   * mod with them so it can check them and, once thanked, reveal them. Optional, like `fields`.
   */
  salt?: Hex;
  /**
   * A guarded Hand's reveal only (a give the mod reseals to the asker after payment): the helper's
   * own chat key, x-only, where the asker's replies go. `replyTo` is then the mod's N, who sealed
   * it. Optional, like `fields`: a reader built before it drops it.
   */
  helper?: Hex;
  /**
   * A guarded Hand's reveal only: the receipt id of the model's call on the paid answer, when the
   * model checked it (letters, digits, `_` and `-`, up to 80). Optional, like `helper`; a malformed
   * one is dropped and refuses nothing.
   */
  receipt?: string;
  /**
   * A guarded answer only (a give): the consent of the person the hidden rule names by ENS name,
   * their EIP-712 signature over the SDK's `consentTypedData`. Sealed to the mod with the words.
   */
  consent?: { sig: Hex };
  /** The x-only public key that answers reach: the sender's own chat key (checked on arrival). */
  replyTo: Hex;
}

/** A chat key: the secret that signs and reads one thread, and its x-only public key. */
export interface ChatKey {
  secret: Hex;
  pub: Hex;
}

const HEX32 = /^(0x)?[0-9a-fA-F]{64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HAND_ID = /^[0-9]{1,78}$/;
const SIGNATURE = /^0x[0-9a-fA-F]{130}$/;
const SALT = /^0x[0-9a-fA-F]{64}$/;
/** A hidden-fact slot's id: `h` and its number. */
export const SLOT_ID = /^h[1-9]$/;
/** The most slots a give may fill, and the most characters one value may take. */
export const MAX_FIELDS = 8;
export const MAX_FIELD_CHARS = 32;

/** A 32-byte key as Nostr writes it: 64 lowercase hex digits, no prefix. Throws on anything else. */
export function bare(key: string, what = "key"): string {
  if (typeof key !== "string" || !HEX32.test(key)) throw new Error(`${what}: expected 32 bytes of hex`);
  return key.replace(/^0x/, "").toLowerCase();
}

export function prefixed(key: string): Hex {
  return `0x${bare(key)}`;
}

export function secretBytes(secret: string): Uint8Array {
  return hexToBytes(bare(secret, "secret"));
}

/** A fresh random chat key: a new one per Give for the giver; it can sign no Shake and no Give. */
export function newChatKey(): ChatKey {
  const sk = generateSecretKey();
  return { secret: `0x${bytesToHex(sk)}`, pub: `0x${getPublicKey(sk)}` };
}

/** The x-only public key of a secret, 0x-prefixed. */
export function publicKeyOf(secret: string): Hex {
  return `0x${getPublicKey(secretBytes(secret))}`;
}

/**
 * Whether two references name the same Hand: the same chain, the same Core (any letter case) and
 * the same Hand id (as a number, so "07" is 7). A reader checks a received envelope's `hand`
 * against the Hand it is waiting on: the sender chose that field, nothing else binds it.
 */
export function sameHand(a: HandRef, b: HandRef): boolean {
  if (a.chainId !== b.chainId || a.core.toLowerCase() !== b.core.toLowerCase()) return false;
  try {
    return BigInt(a.handId) === BigInt(b.handId);
  } catch {
    return false;
  }
}

/**
 * A clean copy of a signed reply, or undefined when it is not one: a signed reply is never a reason to refuse
 * the note it rides in, whose words are read with or without it.
 */
function signedReplyOf(value: unknown): SignedReply | undefined {
  const r = value as Partial<SignedReply> | null;
  if (!r || typeof r !== "object") return undefined;
  if (typeof r.sig !== "string" || !SIGNATURE.test(r.sig)) return undefined;
  if (typeof r.reward !== "string" || !HAND_ID.test(r.reward)) return undefined;
  return { sig: r.sig.toLowerCase() as Hex, reward: BigInt(r.reward).toString() };
}

/**
 * A clean copy of a give's slot values, or throws: a value is one line of text, at most
 * `MAX_FIELD_CHARS` characters, under a slot id; at most `MAX_FIELDS` of them. Written in the
 * slots' order.
 */
function fieldsOf(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("envelope: bad fields");
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length === 0 || entries.length > MAX_FIELDS) throw new Error("envelope: bad fields");
  const out: Record<string, string> = {};
  for (const [slot, text] of entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!SLOT_ID.test(slot)) throw new Error("envelope: bad field slot");
    if (typeof text !== "string" || text.trim() === "" || /[\r\n]/.test(text) || Array.from(text).length > MAX_FIELD_CHARS) {
      throw new Error("envelope: bad field value");
    }
    out[slot] = text;
  }
  return out;
}

/**
 * Returns a clean copy of `value` if it is a well-formed envelope, or throws saying what is wrong.
 * Unknown fields are dropped, so what reaches the app is exactly the documented shape. A signed reply
 * that is malformed, or rides in anything but a note, is dropped too and refuses nothing.
 */
export function checkEnvelope(value: unknown): Envelope {
  const e = value as Partial<Envelope> | null;
  if (!e || typeof e !== "object") throw new Error("envelope: not an object");
  if (e.v !== 1) throw new Error("envelope: unknown version");
  if (e.kind !== "give" && e.kind !== "note") throw new Error("envelope: unknown kind");
  const h = e.hand as Partial<HandRef> | undefined;
  if (!h || typeof h !== "object") throw new Error("envelope: no hand");
  if (!Number.isSafeInteger(h.chainId) || (h.chainId as number) <= 0) throw new Error("envelope: bad chainId");
  if (typeof h.core !== "string" || !ADDRESS.test(h.core)) throw new Error("envelope: bad core");
  if (typeof h.handId !== "string" || !HAND_ID.test(h.handId)) throw new Error("envelope: bad handId");
  if (e.giveLink !== undefined && typeof e.giveLink !== "string") throw new Error("envelope: bad giveLink");
  if (e.text !== undefined && typeof e.text !== "string") throw new Error("envelope: bad text");
  if (e.kind === "give" && !e.giveLink) throw new Error("envelope: a give carries a give link");
  if (e.kind === "note" && !e.text) throw new Error("envelope: a note carries text");
  if (e.kind === "note" && (e.fields !== undefined || e.salt !== undefined)) throw new Error("envelope: only a give carries fields and a salt");
  if (e.salt !== undefined && (typeof e.salt !== "string" || !SALT.test(e.salt))) throw new Error("envelope: bad salt");
  if (e.consent !== undefined) {
    const sig = (e.consent as { sig?: unknown } | null)?.sig;
    // 65 bytes from a key; an account with code may sign longer (ERC-1271, ERC-6492), up to 2 KB.
    if (e.kind !== "give" || typeof sig !== "string" || !/^0x(?:[0-9a-fA-F]{2}){65,2048}$/.test(sig)) throw new Error("envelope: bad consent");
  }
  if (e.helper !== undefined && (e.kind !== "give" || typeof e.helper !== "string" || !HEX32.test(e.helper))) throw new Error("envelope: bad helper");
  if (typeof e.replyTo !== "string" || !HEX32.test(e.replyTo)) throw new Error("envelope: bad replyTo");
  const out: Envelope = {
    v: 1,
    kind: e.kind,
    hand: { chainId: h.chainId as number, core: h.core as Hex, handId: h.handId },
    replyTo: prefixed(e.replyTo),
  };
  if (e.giveLink !== undefined) out.giveLink = e.giveLink;
  if (e.text !== undefined) out.text = e.text;
  const signedReply = e.kind === "note" ? signedReplyOf(e.signedReply) : undefined;
  if (signedReply) out.signedReply = signedReply;
  if (e.fields !== undefined) out.fields = fieldsOf(e.fields);
  if (e.salt !== undefined) out.salt = e.salt.toLowerCase() as Hex;
  if (e.helper !== undefined) out.helper = prefixed(e.helper);
  if (e.kind === "give" && typeof e.receipt === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(e.receipt)) out.receipt = e.receipt;
  if (e.consent !== undefined) out.consent = { sig: (e.consent as { sig: string }).sig.toLowerCase() as Hex };
  return out;
}
