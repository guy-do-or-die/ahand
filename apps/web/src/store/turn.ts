import { copySecretsOf, movedKeysOf, movedSignerOf, movedText, saidMoved, type KeysMessage } from "@ahand/sdk";
import type { Hex } from "viem";

import { config } from "../config";
import { deviceClock } from "./db";
import { askTurn, enterTurn, KEYS_HOST, unlockedFor, unlock, type KeysSigner, type UnlockOutcome } from "./keys";

/**
 * Going over to other keys. Whoever got an account's keys (a stolen device, an answer given to
 * a false site) reads what its devices keep and can write as it, for as long as the keys stay. The
 * person alone knows that it happened, so it begins with them, and it is one act: the account confirms
 * the next turn of its keys text (@ahand/sdk `keysText`), and new Hands, new answers and the copies
 * of all of them are under keys the thief has no way to.
 *
 * How the other devices learn of it. The account signs a second text, no secret, that its keys are of
 * that turn now (`movedText`). It is left on the relays for whoever has the keys of an earlier turn,
 * sealed, under a key made from the later ones: the thief can read it, and can neither forge it nor
 * never as its author have it deleted. As the one it is addressed to he may ask that of the relays that
 * do it (NIP-62), so it goes to most of the relays, not to two. Every device looks there before
 * it gives or asks anything under the keys it has (`lookMoved`), and "it did not move" is said only when
 * so many relays answered that a word they keep would have been seen. The raiser's side and the helper's
 * have a place each, as their shelves do: nothing a relay is asked for stands for both. A thief may flood
 * that place, so that no word is seen in it. That too says that somebody has the keys: the device gives and
 * raises nothing under them until the person changes them (`jammed`), and the change needs no look first.
 *
 * What it does not do. A Hand already raised keeps its keys, for Core names them: whoever had
 * them reads what comes to that Hand after too. And whoever can still confirm as the account, with the
 * wallet itself or the mailbox it opens with, goes over to the new keys like any device of its own.
 */

/** A word is left anew when it has this long left with the relays (seconds). */
const RENEW = 60 * 86_400;
/** Nobody changes their keys so many times between two visits of a device: a word of a turn further on is passed over. */
const FURTHEST = 1_000;
const nowS = () => Math.floor(deviceClock() / 1000);

/** The raiser's side of what an account's devices keep, and the helper's. */
export type Side = "raised" | "given";
const SIDES: readonly Side[] = ["raised", "given"];

export interface Moved {
  turn: number;
  /** The account's signature of `movedText` for that turn. */
  said: Hex;
  /** Who left the word: among them the key only the later turn's master gives, if the account answers the same way each time. */
  by?: readonly string[];
}
const wordOf = ({ turn, said }: Moved): string => `${turn}:${said}`;
function readWord(text: string): Moved | undefined {
  const [, turn, said] = /^([1-9]\d{0,8}):(0x[0-9a-f]{130})$/.exec(text) ?? [];
  return turn && said ? { turn: Number(turn), said: said as Hex } : undefined;
}

/** The latest turn the account said it went over to, for whoever has the keys of `turn` (`secret`: one side's copy secret of that turn); "here" when it said none, "unread" when too few relays answered to know, "jammed" when that is because the place is flooded on so many relays that no single one can say so falsely (`onJam` is told as soon as it shows). */
export async function lookMoved(signed: KeysMessage, secret: Hex, turn: number, onJam: () => void = () => undefined): Promise<Moved | "here" | "unread" | "jammed"> {
  const { acksNeeded, readWords } = await import("@ahand/deliver");
  const total = new Set(config.relays).size;
  const enough = (answered: number) => total - answered < acksNeeded(total);
  const { found, answered, crowded } = await readWords(config.relays, await movedKeysOf(secret), {
    onAnswer: (so) => {
      if (so.crowded.length >= acksNeeded(total)) onJam();
      return enough(so.answered.length);
    },
  });
  const words = [...new Set(found.map((one) => one.text))].flatMap((text) => readWord(text) ?? []).filter((one) => one.turn > turn && one.turn - turn <= FURTHEST);
  for (const one of words.sort((a, b) => b.turn - a.turn)) if (await saidMoved(one.said, KEYS_HOST, signed, one.turn)) return { ...one, by: found.filter(({ text }) => text === wordOf(one)).map(({ event }) => event.pubkey) };
  return enough(answered.length) ? "here" : crowded.length >= acksNeeded(total) ? "jammed" : "unread";
}

/** Relays limit how often they are written to: how long to wait before asking again those that did not keep one (ms). */
const PAUSES = [2_000, 4_000];

/** Leaves the word on one side, where the keys of an earlier turn look for it: on more than half of the relays. False: fewer kept it, asked three times. */
async function leaveWord(moved: Moved, present: Hex, before: Hex): Promise<boolean> {
  const { sealBlob, storeBlobs, COPY_LIFETIME } = await import("@ahand/deliver");
  const keys = await movedKeysOf(before);
  const event = sealBlob({ sign: await movedSignerOf(present), rcpt: keys.rcpt, conversation: keys.conversation }, wordOf(moved), { now: nowS(), lifetime: COPY_LIFETIME, fromCreated: true });
  let left = [...new Set(config.relays)];
  let need = Math.floor(left.length / 2) + 1;
  for (let tried = 0; ; tried++) {
    const { ok, kept } = await storeBlobs(left, [event], { as: keys.rcpt, need, timeoutMs: 5_000 });
    if (ok || tried === PAUSES.length) return ok;
    // The same word, so a relay that has it after all says so.
    left = left.filter((relay) => !kept.includes(relay));
    need -= kept.length;
    await new Promise((resolve) => setTimeout(resolve, PAUSES[tried]));
  }
}

const again = new Set<string>();
/**
 * Gives the word on one side again to relays that lost it, and leaves a new one before the last runs
 * out: a device that comes in a year must learn of it too. `present` and `before`: that side's copy
 * secrets of this turn and of the earlier ones.
 */
export async function tendWord(moved: Moved, present: Hex, before: readonly Hex[]): Promise<void> {
  const { blobUntil, publicKeyOf, readWords, tendBlobs } = await import("@ahand/deliver");
  // Whoever reads the word can leave the same one under a key of their own, for as long as they like: only the account's own counts.
  const ours = publicKeyOf(await movedSignerOf(present)).slice(-64).toLowerCase();
  for (const secret of before) {
    const keys = await movedKeysOf(secret);
    const { found, answered, crowded } = await readWords(config.relays, keys);
    if (answered.length + crowded.length === 0) continue;
    const [longest] = found.filter((one) => one.text === wordOf(moved) && one.event.pubkey === ours).sort((a, b) => (blobUntil(b.event) ?? 0) - (blobUntil(a.event) ?? 0));
    if (!longest || (blobUntil(longest.event) ?? 0) - nowS() < RENEW) {
      // Under a flood it may be there and not be seen: left again once in this page's life.
      if (crowded.length > 0 && again.has(keys.rcpt)) continue;
      again.add(keys.rcpt);
      await leaveWord(moved, present, secret);
    }
    else await tendBlobs(answered.filter((relay) => !longest.relays.includes(relay)), [longest.event], { as: keys.rcpt });
  }
}

/** "unread": not everything the account's devices keep under the present keys could be read, and nothing was asked yet. */
export type ChangeOutcome = { ok: true } | { ok: false; reason: "no-keys" | "rejected" | "unread" | "relays" | "failed" };

/**
 * The person changes the account's keys. The account is asked twice: for the new keys, and for the
 * word to its other devices. The word is on the relays before anything changes here, so a page that
 * goes in between learns of the change on its next visit as another device would.
 */
export async function changeKeys(signed: KeysMessage, sign: KeysSigner): Promise<ChangeOutcome> {
  const refusal = (one: Extract<UnlockOutcome, { ok: false }>): ChangeOutcome => ({ ok: false, reason: one.reason === "rejected" ? "rejected" : "failed" });
  // Keys are made only from answers that repeat: one heard once is heard again first.
  const known = await unlock(signed.chainId, signed.core, signed.raiser, sign, { sure: true });
  if (!known.ok) return refusal(known);
  const { master, turn, earlier } = known.unlocked;
  if (!master || turn === undefined) return { ok: false, reason: "no-keys" };
  const next = await askTurn(signed, turn + 1, sign);
  if (!next.ok) return refusal(next);
  const said = await sign.text(movedText(KEYS_HOST, signed, turn + 1));
  if (!said.ok) return refusal(said);
  const moved: Moved = { turn: turn + 1, said: said.signature.toLowerCase() as Hex };
  if (!readWord(wordOf(moved)) || !(await saidMoved(moved.said, KEYS_HOST, signed, moved.turn))) return { ok: false, reason: "failed" };
  const present = await copySecretsOf(next.master);
  const before = await Promise.all([master, ...mastersOfTurns(earlier)].map(copySecretsOf));
  // One earlier turn after another: a browser opens its connections to one relay in turn, and many words at once wait for each other past the time they are given.
  for (const secrets of before) {
    const left = await Promise.all(SIDES.map((side) => leaveWord(moved, present[side], secrets[side]).catch(() => false)));
    if (!left.every(Boolean)) return { ok: false, reason: "relays" };
  }
  return (await enterTurn(signed, moved.turn, next.master, moved.said)) ? { ok: true } : { ok: false, reason: "failed" };
}

/** The masters of the turns that look for a word: every one but the first form's, which no device asks alone. */
const mastersOfTurns = (earlier: Record<number, Hex> | undefined): Hex[] =>
  Object.entries(earlier ?? {})
    .filter(([turn]) => turn !== "0")
    .map(([, master]) => master);

/** Another device went over to a later turn: this one does too, with the account's confirmation. */
export async function followTurn(signed: KeysMessage, moved: Moved, sign: Pick<KeysSigner, "text">): Promise<ChangeOutcome> {
  if (!unlockedFor(signed.chainId, signed.core, signed.raiser)?.master) return { ok: false, reason: "no-keys" };
  const next = await askTurn(signed, moved.turn, sign);
  if (!next.ok) return { ok: false, reason: next.reason === "rejected" ? "rejected" : "failed" };
  // The device that changed them signed the word with a key of that very master: another answer here would
  // open nothing. Where relays hold another's repost of the word alone, the account is asked once more, and the same answer is taken.
  if (moved.by) {
    const { publicKeyOf } = await import("@ahand/deliver");
    const secrets = await copySecretsOf(next.master);
    const ours = await Promise.all(SIDES.map(async (side) => publicKeyOf(await movedSignerOf(secrets[side])).slice(-64).toLowerCase()));
    if (!moved.by.some((one) => ours.includes(one))) {
      const once = await askTurn(signed, moved.turn, sign);
      if (!once.ok) return { ok: false, reason: once.reason === "rejected" ? "rejected" : "failed" };
      if (once.master !== next.master) return { ok: false, reason: "failed" };
    }
  }
  return (await enterTurn(signed, moved.turn, next.master, moved.said)) ? { ok: true } : { ok: false, reason: "failed" };
}
