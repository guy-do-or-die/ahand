import type { NostrEvent, OutboxEntry } from "@ahand/deliver";
import { copySecretOfCode, giveTypedData, handCopyKeys, isAnswerOf, LinkError, newCopyCode, normalizeText, openAddress, UntrustedCore, type CopyKeys } from "@ahand/sdk";
import { recoverTypedDataAddress, toHex, type Address, type Hex } from "viem";

import { config } from "../config";
import { GET_HAND, OPTIONS, SITE, coreOn } from "../screens/my/place";
import { cleanAnswer, type HelpedRecord } from "./clean";
import { tellCopies, type Copied } from "./copies";
import { deviceClock, get, heardIn, outboxStore, put, putIfAbsent, remove } from "./db";
import { answers } from "./helped";

/**
 * Answers carried to another device by a link, for a person with no account.
 *
 * The link is made anew on each press and carries what is here at that moment and nothing later:
 * the 16 bytes after `#` make the key of sealed copies the relays are asked to keep for a day. This
 * browser does not keep the link, so whoever uses it next gives nothing to it. The device that opens
 * the link takes the answers once and keeps no way back to it.
 *
 * Whoever has the link has the answers and their chat keys for good. So the link is shown only once
 * the relays hold what it opens, and "Remove" asks them to let go of it sooner. What was opened
 * already cannot be taken back, and the words on the screen say so.
 *
 * What a link brings is not known to be the person's own: a stranger can make one. It is taken only
 * when asked, each record is checked against the Hand in Core and the Give it names, and it is
 * marked (`HeldRecord.byLink`): it goes to no other device, no account's shelf takes it, and it is
 * let go of with one press.
 */

/** How long the relays are asked to keep what a link opens (seconds). */
export const LINK_LIFETIME = 86_400;
const CODE = /^d\.([A-Za-z0-9_-]{22})$/;
const b64 = (hex: Hex) => btoa(String.fromCharCode(...hex.slice(2).match(/../g)!.map((pair) => parseInt(pair, 16)))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const nowS = () => Math.floor(deviceClock() / 1000);

/** What stands after `#` in the address that opens these answers on another device. */
export const codePart = (code: Hex): string => `d.${b64(code)}`;

/** The code in what stood after `#`, if it is one. */
export function codeIn(fragment: string): Hex | undefined {
  const found = CODE.exec(fragment)?.[1];
  if (!found) return undefined;
  const bytes = atob(found.replace(/-/g, "+").replace(/_/g, "/"));
  return bytes.length === 16 ? `0x${Array.from(bytes, (char) => char.charCodeAt(0).toString(16).padStart(2, "0")).join("")}` : undefined;
}

const keysOf = async (code: Hex): Promise<Required<CopyKeys>> => handCopyKeys(await copySecretOfCode(code), toHex(0, { size: 20 }));
const place = (): { chainId: number; core: Address } => ({ chainId: config.chain.id, core: coreOn(config.chain.id)! });

export interface CarriedLink {
  code: Hex;
  events: NostrEvent[];
}

/** A link with every answer written here while nobody was in. Throws when the relays did not take all of it: a link that opens nothing is not shown. */
export async function shareByCode(): Promise<CarriedLink> {
  const { packCopies, sealCopy, storeBlobs } = await import("@ahand/deliver");
  const code = newCopyCode();
  const keys = await keysOf(code);
  const records = await answers(place(), undefined);
  const { groups, tooLarge } = packCopies(records);
  if (groups.length === 0 || tooLarge.length > 0) throw new Error("nothing this link can carry");
  const events = groups.map((group) => sealCopy(keys, group, nowS(), LINK_LIFETIME));
  for (let i = 0; i < events.length; i += 8) if (!(await storeBlobs(config.relays, events.slice(i, i + 8), { as: keys.rcpt })).ok) throw new Error("the relays did not keep it");
  // Their conversations have two devices from here on (`helped.ts` `isShared`).
  for (const one of records) {
    const held = (one.r as HelpedRecord).held;
    if (held) await put("held", { ...held, byLink: "given" });
  }
  return { code, events };
}

/** Asks the relays to let go of what the link opens. False: some that answered still give it, or none could be asked. */
export async function stopCode({ code, events }: CarriedLink): Promise<boolean> {
  const { readCopies, signDeletion, storeBlobs } = await import("@ahand/deliver");
  const keys = await keysOf(code);
  const deletion = signDeletion(keys.rcpt, events.map((event) => event.id), nowS(), 1059);
  await Promise.all(config.relays.map((relay) => storeBlobs([relay], [deletion]).catch(() => undefined)));
  const left = await readCopies(config.relays, [keys], { known: new Set(events.map((event) => event.id)) });
  return left.held.size === new Set(config.relays).size && [...left.held.values()].every((ids) => ids.size === 0);
}

/** Whether an answer is what its Give in Core's terms says: to this Hand, by this signer, with these very words. Throws when the network could not tell. */
async function isGiven({ entry, held }: HelpedRecord): Promise<boolean> {
  const { hand, giveLink, text } = entry.envelope;
  const here = place();
  if (!held || !entry.answerSalt || !giveLink?.startsWith(`${SITE}/`) || hand.chainId !== here.chainId || hand.core.toLowerCase() !== here.core.toLowerCase()) return false;
  if ((text ?? "") !== (held.hook ?? "")) return false;
  const opened = await openAddress(giveLink, GET_HAND, OPTIONS).catch((error: unknown) => {
    if (error instanceof LinkError || error instanceof UntrustedCore) return undefined; // no give link this site reads
    throw error; // the network, or a node that does not have the Hand yet
  });
  const signed = opened?.signedGive;
  if (!opened || !signed || opened.head.handId !== BigInt(hand.handId) || opened.head.chainId !== hand.chainId || signed.give.signer.toLowerCase() !== held.giver.toLowerCase()) return false;
  const [hook, gist] = [held.hook, held.gist].map((words) => normalizeText(words ?? "").trim());
  if (!isAnswerOf(signed.give.dataHash, hook && gist ? `${hook}\n\n${gist}` : hook || gist || "", entry.answerSalt)) return false;
  // A key's signature is checked here; a contract's own could be asked of the chain alone, and only while the Hand is up.
  if (signed.giverSig.length !== 132) return true;
  const by = await recoverTypedDataAddress({ ...giveTypedData(opened.domain, opened.hand, signed.give), signature: signed.giverSig } as Parameters<typeof recoverTypedDataAddress>[0]).catch(() => undefined);
  return by?.toLowerCase() === held.giver.toLowerCase();
}

/** An entry's key in the shape every other has, a UUID's: the address of the answer's page takes no other (routes.ts). */
const keyOf = (thread: string): string => thread.slice(2).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*$/, "$1-$2-$3-$4-$5");

/** The person said that the link this browser was opened with is from a device of their own. "nothing": the relays that answered have none of it. "failed": too few answered, or the network could not tell. */
export async function takeCode(code: Hex): Promise<"here" | "nothing" | "failed"> {
  const { acksNeeded, blobUntil, readCopies } = await import("@ahand/deliver");
  const keys = await keysOf(code);
  const read = await readCopies(config.relays, [keys], { toTheEnd: true });
  let [came, failed] = [0, false];
  const box = outboxStore<OutboxEntry>();
  const have = new Set<string>();
  for (const key of await box.keys()) have.add((await box.get(key))?.envelope?.replyTo?.toLowerCase() ?? "");
  for (const { event, records } of read.found.values()) {
    if ((blobUntil(event) ?? 0) <= nowS()) continue;
    for (const one of records as Copied[]) {
      const record = one?.k === "given" ? cleanAnswer(one.r) : undefined;
      if (!record?.held) continue;
      const thread = record.held.id;
      if (have.has(thread)) {
        came++;
        continue;
      }
      try {
        if (!(await isGiven(record))) continue;
      } catch {
        failed = true;
        continue;
      }
      // The words first: an answer is listed with its mark, never without. Its key is made of the conversation's own name, so it takes no other entry's place.
      await putIfAbsent("held", { ...record.held, byLink: "brought" });
      const key = keyOf(thread);
      await box.set(key, { ...record.entry, key });
      have.add(thread);
      came++;
    }
  }
  if (came > 0) tellCopies();
  const relays = new Set(config.relays).size;
  return came > 0 && !failed ? "here" : failed || relays - read.held.size >= acksNeeded(relays) ? "failed" : "nothing";
}

/** Lets go of an answer a link brought: its words, its key and its conversation leave this device. Any other answer stays. */
export async function dropBrought(thread: string): Promise<string[]> {
  const id = thread.toLowerCase();
  if ((await get("held", id))?.byLink !== "brought") return [];
  const box = outboxStore<OutboxEntry>();
  const gone: string[] = [];
  for (const key of await box.keys()) {
    if ((await box.get(key))?.envelope?.replyTo?.toLowerCase() !== id) continue;
    await box.delete(key);
    gone.push(key);
  }
  for (const line of await heardIn(id)) await remove("heard", line.id);
  await remove("held", id);
  return gone;
}
