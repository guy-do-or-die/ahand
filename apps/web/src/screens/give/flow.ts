import { acksNeeded } from "@ahand/deliver/relays";
import { BPS, cardFields, guardedWords, normalizeText, slotValue, unwrapErc6492, type CardField, type CheckLine, type HiddenFields, type PublicRule, type SealCheck, type SlotId } from "@ahand/sdk";
import { size, type Address, type Hex } from "viem";

/**
 * The give screen's small rules, pure so they are tested without a browser (flow.test.ts).
 * The words travel by message, and into the Give only as their hash under a salt; delivery is judged from the outbox's own
 * entry; a reply in the thread counts only when it comes from the Hand's inbox key.
 */

/** The longest gist a giver types: a few paragraphs, far below what one gift wrap carries. */
export const MAX_WORDS = 1000;

/** The longest hook: a line or two, enough to show the asker there is something to read. */
export const MAX_HOOK = 280;

/** What stands between the hook and the gist in a draft carried across a social login. */
const DRAFT_GAP = "\u0000";

/** The two fields as one draft (link-carry.ts carries one text). */
export function draftOf(hook: string, gist: string): string {
  return gist ? `${hook}${DRAFT_GAP}${gist}` : hook;
}

/** A carried draft back in its two fields; a draft from before the gist is all hook. */
export function fromDraft(text: string): { hook: string; gist: string } {
  const at = text.indexOf(DRAFT_GAP);
  return at < 0 ? { hook: text, gist: "" } : { hook: text.slice(0, at), gist: text.slice(at + 1) };
}

/** What the giver typed, as it travels: NFC, LF line ends, no white space around, at most MAX_WORDS. */
export function wordsOf(input: string): string {
  return Array.from(normalizeText(input).trim()).slice(0, MAX_WORDS).join("");
}

/**
 * The claim in money: the least Core pays the giver at this place on the route, ⌈reward ×
 * claimBps / 10 000⌉. Core rounds each shaker's margin down (`Math.mulDiv`, AHandCore
 * `_payShakers`) and pays the giver what is left, so the margins' dust goes to the giver: with one
 * pass the giver gets exactly this, with more never less.
 */
export function claimAmount(reward: bigint, claimBps: number): bigint {
  return (reward * BigInt(claimBps) + BigInt(BPS) - 1n) / BigInt(BPS);
}

/**
 * The claim as the screen writes it: "$28" or "$0.80" when it is whole cents (the kit's `money`),
 * else every digit, "$0.000001", so a claim below a cent never reads "$0" or "under $0.01" next to
 * "at least". `money` is the kit's formatter, passed in to keep this file pure, and so are the
 * words for a token the build does not list (`units`), which is never written in dollars.
 */
export function claimText(
  amount: bigint,
  decimals: number,
  lang: "en" | "ru",
  money: (amount: bigint, decimals: number, lang: "en" | "ru", opts?: { listed?: boolean }) => string,
  listed = true,
  units: (text: string) => string = (text) => `${text} units`,
): string {
  const centUnit = decimals >= 2 ? 10n ** BigInt(decimals - 2) : 1n;
  if (amount % centUnit === 0n) return money(amount, decimals, lang, { listed });
  const unit = 10n ** BigInt(decimals);
  const whole = new Intl.NumberFormat(lang === "ru" ? "ru-RU" : "en-GB", { maximumFractionDigits: 0 }).format(amount / unit);
  const fraction = (amount % unit).toString().padStart(decimals, "0").replace(/0+$/, "").padEnd(2, "0");
  const text = `${whole}${lang === "ru" ? "," : "."}${fraction}`;
  // A token the build does not list: in its units, never dollars.
  return listed ? `$${text}` : units(text);
}

/** What "Share" sends: the words, then the address alone on its own line, so no full stop can join it. */
export function shareText(words: string, address: string): string {
  return words ? `${words}\n\n${address}\n` : `${address}\n`;
}

/**
 * Whether the wallet is on the app's network before the giver is asked to confirm:
 * true at once when it is, else the switch's own answer. A wallet that will not switch stops the
 * answer before anything is asked or sent.
 */
export async function onAppChain(current: number | undefined, wanted: number, switchTo: () => Promise<boolean>): Promise<boolean> {
  if (current === wanted) return true;
  return switchTo();
}

export type DeliveryState = "sending" | "delivered" | "fallback";

/**
 * Where the delivery of a give stands, by the outbox's own rule (@ahand/deliver `acksNeeded`: two
 * relays, or every relay when fewer are configured). With no inbox in the Hand's description or no
 * relay in the configuration there is nobody to deliver to: the fallback at once. Enough
 * acknowledgements are "delivered"; fewer but at least one is still "sending" while the outbox has a
 * relay left to try, and "delivered" once none is left (one copy can be read); a try that none
 * acknowledged is the fallback, while the outbox keeps retrying.
 */
export function deliveryState(
  inbox: string | undefined,
  relays: number,
  entry: { acks: number; of: number; tries: number; nextTryMs?: number } | undefined,
): DeliveryState {
  if (!inbox || relays === 0) return "fallback";
  if (!entry || entry.tries === 0) return "sending";
  if (entry.acks >= acksNeeded(entry.of)) return "delivered";
  if (entry.acks >= 1) return entry.nextTryMs === undefined ? "delivered" : "sending";
  return "fallback";
}

/**
 * Whether one of the giver's own lines in the thread still waits to be delivered: until
 * `deliveryState` says "delivered", the same rule as the give's own status, so a line one relay took
 * while the outbox still tries the others reads as waiting, as the give does.
 */
export function awaitsDelivery(
  inbox: string | undefined,
  relays: number,
  entry: { acks: number; of: number; tries: number; nextTryMs?: number } | undefined,
): boolean {
  return deliveryState(inbox, relays, entry) !== "delivered";
}

/** A message in the thread is the raiser's only when its sender is the Hand's own inbox key. */
/**
 * Whether a note to the helper's chat key is the asker's: from the Hand's inbox key, or, on a
 * guarded Hand after the reveal, from its reveal key R (the inbox key there is the mod's N).
 */
export function fromAsker(from: Hex, inbox: Hex | undefined, reveal: Hex | undefined): boolean {
  return fromInbox(from, inbox) || fromInbox(from, reveal);
}

/**
 * Where the helper's own notes go: the Hand's inbox; on a guarded Hand its reveal key R, and only
 * once the asker has written from it (`heard` replies): before the reveal a note to R would reach
 * the asker unpaid, and the mod's N reads no notes. Undefined: the helper cannot write yet.
 */
export function replyTarget(inbox: Hex | undefined, reveal: Hex | undefined, heard: number): Hex | undefined {
  if (!reveal) return inbox;
  return heard > 0 ? reveal : undefined;
}

export function fromInbox(from: Hex, inbox: Hex | undefined): boolean {
  if (!inbox) return false;
  const bare = (key: string) => key.replace(/^0x/i, "").toLowerCase();
  return bare(from) === bare(inbox);
}

export type SignatureKind = { kind: "key" } | { kind: "wrapped"; factory: Address; bytes: number } | { kind: "code"; bytes: number };

/** What kind of confirmation the giver's answer carries, for the lens. */
export function signatureKind(signature: Hex): SignatureKind {
  const wrapped = unwrapErc6492(signature);
  if (wrapped) return { kind: "wrapped", factory: wrapped.factory, bytes: size(signature) };
  return size(signature) === 65 ? { kind: "key" } : { kind: "code", bytes: size(signature) };
}

/**
 * The optional "Keep this answer's key" file: the one-time key that confirmed this answer,
 * handed to the person as a download. The app never keeps it; this text exists only on its way
 * into the file.
 */
export function keyFileOf(k: { address: Address; privateKey: Hex; chainId: number; core: Address; handId: bigint }): string {
  return `${JSON.stringify(
    {
      note:
        "The key that confirmed your aHand answer. Whoever holds this file can act as that address: keep it like any other key. Replies kept from now on would belong to it. Any app that imports a private key opens it.",
      address: k.address,
      privateKey: k.privateKey,
      hand: { chainId: k.chainId, core: k.core, handId: k.handId.toString() },
    },
    null,
    2,
  )}\n`;
}

// A guarded Hand's answer (a Hand with a mod, seal.ts).

/** The values typed per slot, cleaned; undefined while one is still empty. */
export function filledFields(slots: SlotId[], typed: Partial<Record<SlotId, string>>): HiddenFields | undefined {
  const out: HiddenFields = {};
  for (const slot of slots) {
    const value = slotValue(typed[slot] ?? "");
    if (!value || Array.from(value).length > MAX_SLOT_CHARS) return undefined;
    out[slot] = value;
  }
  return out;
}

/**
 * What the raiser learns of an answer, listed for the helper before it goes: the SDK's `cardFields`
 * with whether the rule seeks a person as the mod's status says it in the seal check. Before the
 * check, or where its status does not say, that counts as yes, so another person's whereabouts are
 * listed.
 */
export function learnedFields(rule: PublicRule, check: Pick<SealCheck, "target"> | undefined): CardField[] {
  return cardFields(rule, check?.target?.seeksPerson ?? true);
}

/** One value per slot, at most this long (the mod's S0 limit). */
export const MAX_SLOT_CHARS = 32;

/** The words a guarded answer commits to: the whole text and the slot lines. */
export function sealedWords(text: string, fields: HiddenFields): string {
  return guardedWords(text, fields);
}

/**
 * A guarded answer's envelope; `giveLink` is the answer's link text with no attachment (answer.ts
 * `bareGiveLink`). A Hand with no control question has no fields, and the envelope then carries
 * none: @ahand/deliver refuses an empty `fields`.
 */
export function guardedEnvelope(hand: { chainId: number; core: Address; handId: string }, giveLink: string, text: string, fields: HiddenFields, salt: Hex, consent?: Hex) {
  const filled = Object.keys(fields).length > 0 ? { fields: fields as Record<string, string> } : {};
  return { v: 1 as const, kind: "give" as const, hand, giveLink, text, ...filled, salt, ...(consent ? { consent: { sig: consent } } : {}) };
}

/**
 * The check's lines the lens draws. A line this build never runs is left out: `not-run` with a
 * why (@ahand/sdk `LineState`), such as line 6 with pinned records (`names-off`), would only say
 * what the build does not do. A line not run because the check stopped at a red line before it
 * has no why, and stays.
 */
export function shownLines(lines: readonly CheckLine[]): CheckLine[] {
  return lines.filter((line) => !(line.state === "not-run" && line.why));
}

/** Line 2 over the records the build fixes (`pinnedEns`): no name was read, so it is not titled as ENS. */
export function pinnedLine(line: CheckLine): boolean {
  return line.name === "ens" && line.facts.source === "pinned";
}
