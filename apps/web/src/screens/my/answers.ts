import { CoreRefused, LinkError, UntrustedCore, decodeCoreError, fromText, giveHash, openAddress, openLink, type Hand, type LinkHead, type LinkOptions, type OpenedLink } from "@ahand/sdk";
import { messageIdOf } from "@ahand/sdk/app";
import { isAddressEqual, type Address, type Hex, type PublicClient } from "viem";

import { isNetworkError } from "../../chain/errors";
import { giveOnChain } from "../../chain/give";
import { ANY_TALK, type InboxRecord } from "../../store/db";

/**
 * Whether a give link that reached this device is an answer to this Hand:
 * opened against the Hand's terms, then put to Core's own `checkGive` by `eth_call`. Nothing is
 * called an answer before Core says yes. A giver signature wrapped per ERC-6492 (an account not
 * set up yet) is asked through the forwarder with its setup first: the same `giveOnChain` /thank
 * uses. A network that does not answer is "offline", never a refusal and never "needs setup".
 */

export interface HandPlace {
  chainId: number;
  core: Address;
  handId: bigint;
}

export type Judged =
  | {
      verdict: "answer";
      opened: OpenedLink;
      giveHash: Hex;
      /** The account answered from is not set up on this network yet; /thank sets it up first. */
      needsSetup: boolean;
      /** The block whose state Core answered on. */
      block: bigint;
    }
  | {
      /** The network did not answer: not judged yet, asked again when the chain is back. */
      verdict: "offline";
    }
  | {
      verdict: "refused";
      /** The catalogue id of the sentence: `core.<Error>`, `link.<code>`, or one of this screen's. */
      messageId: string;
      detail?: string;
    };

/** What a failure to open or check a give link means for the card: a refusal by name, offline, or unknown. */
export function judgedOf(error: unknown): Judged {
  if (error instanceof CoreRefused) return { verdict: "refused", messageId: messageIdOf(error) };
  if (error instanceof LinkError || error instanceof UntrustedCore) return { verdict: "refused", messageId: messageIdOf(error) };
  const refusal = decodeCoreError(error);
  if (refusal) return { verdict: "refused", messageId: messageIdOf(refusal) };
  if (isNetworkError(error)) return { verdict: "offline" };
  return { verdict: "refused", messageId: "my.refused.unknown", detail: error instanceof Error ? error.message.split("\n")[0] : String(error) };
}

/** Opens a give link as it arrived: a whole address (with `#`) or the bare link text. */
async function openGive(text: string, getHand: (head: LinkHead) => Promise<Hand>, options: LinkOptions): Promise<OpenedLink> {
  const trimmed = text.trim();
  if (trimmed.includes("#")) return openAddress(trimmed, getHand, options);
  return openLink(fromText(trimmed), getHand, options);
}

export async function judgeGive(args: {
  giveLink: string;
  place: HandPlace;
  client: PublicClient;
  getHand: (head: LinkHead) => Promise<Hand>;
  options: LinkOptions;
  forwarder: Address | null;
}): Promise<Judged> {
  const { giveLink, place, client, getHand, options, forwarder } = args;
  let opened: OpenedLink;
  try {
    opened = await openGive(giveLink, getHand, options);
  } catch (error) {
    return judgedOf(error);
  }
  const { head } = opened;
  if (head.chainId !== place.chainId || !isAddressEqual(head.core, place.core) || opened.hand.handId !== place.handId) {
    return { verdict: "refused", messageId: "my.refused.otherHand" };
  }
  if (!opened.signedGive) return { verdict: "refused", messageId: "my.refused.notGive" };

  const signedGive = opened.signedGive;
  try {
    const asked = await giveOnChain({ client, core: place.core, handId: place.handId, signedShakes: opened.signedShakes, signedGive, forwarder });
    if (!asked.ok) return { verdict: "refused", messageId: "my.refused.noForwarder" };
    const { block } = asked;
    const needsSetup = asked.setup !== undefined;
    return { verdict: "answer", opened, giveHash: giveHash(opened.hand, signedGive.give), needsSetup, block };
  } catch (error) {
    return judgedOf(error);
  }
}

/** Where an answer stands in time on the raiser's page (ms): when its helper wrote it, or, on a record that does not say, when this device first saw it. */
export const writtenAt = (record: InboxRecord): number => record.pos ?? record.firstSeen;

/**
 * One card per Give. Records that Core accepted as the same Give (one
 * giveHash) are one answer: the earliest first-seen time of its copies stands, and the giver's
 * words, their time and the chat key come from whichever copy carried them (a pasted copy has
 * none). Answers come first, in the order they were written (`writtenAt`); then whatever is still being
 * checked or waits for the network; then what was refused.
 *
 * An answer is marked `twin` when another Give came under a chat key it came under: the app makes a
 * chat key for one answer alone, so somebody else may hold this one. Every key counts, not only the
 * one its card talks to, and so does a Give that Core refused or was not asked about yet.
 */
export function onePerGive<T extends { record: InboxRecord; judged?: Judged; twin?: true }>(reads: T[]): T[] {
  const answers = new Map<string, T>();
  const rest: T[] = [];
  const hashes = new Map<string, string>();
  for (const read of reads) if (read.judged?.verdict === "answer") hashes.set(read.record.giveLink, read.judged.giveHash.toLowerCase());
  /** Which Give a read is of: its hash if Core accepted this very link, else the link. */
  const giveOf = (read: T) => (read.judged?.verdict === "answer" ? read.judged.giveHash.toLowerCase() : (hashes.get(read.record.giveLink) ?? read.record.giveLink));
  const talks = new Map<string, Set<string>>();
  const keysOf = new Map<string, Set<string>>();
  for (const read of reads) {
    const give = giveOf(read);
    for (const key of [read.record.replyTo?.toLowerCase(), ...(read.record.talks ?? [])]) {
      if (!key) continue;
      talks.set(key, (talks.get(key) ?? new Set()).add(give));
      keysOf.set(give, (keysOf.get(give) ?? new Set()).add(key));
    }
  }
  for (const read of reads) {
    if (read.judged?.verdict !== "answer") {
      rest.push(read);
      continue;
    }
    const hash = read.judged.giveHash.toLowerCase();
    const before = answers.get(hash);
    if (!before) {
      answers.set(hash, read);
      continue;
    }
    const [first, other] = read.record.firstSeen < before.record.firstSeen ? [read, before] : [before, read];
    const record: InboxRecord = { ...first.record };
    if (!record.words && other.record.words) record.words = other.record.words;
    if (record.pos === undefined && other.record.pos !== undefined) record.pos = Math.min(other.record.pos, record.firstSeen);
    if (!record.replyTo && other.record.replyTo) record.replyTo = other.record.replyTo;
    // One answer, whichever copy a tip was sent from: every tip stands on its one card.
    if (other.record.tipped) record.tipped = [...(record.tipped ?? []), ...other.record.tipped];
    answers.set(hash, { ...first, record });
  }
  const crowded = talks.has(ANY_TALK);
  for (const [hash, read] of answers) {
    const mine = keysOf.get(hash);
    if (mine && ((crowded && keysOf.size > 1) || [...mine].some((key) => talks.get(key)!.size > 1))) answers.set(hash, { ...read, twin: true });
  }
  // Still being checked, or waiting for the network, before what was refused.
  const rank = (read: T) => (read.judged && read.judged.verdict !== "offline" ? 2 : 1);
  return [
    ...[...answers.values()].sort((a, b) => writtenAt(a.record) - writtenAt(b.record)),
    ...rest.sort((a, b) => rank(a) - rank(b) || writtenAt(a.record) - writtenAt(b.record)),
  ];
}
