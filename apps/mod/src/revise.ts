/**
 * One revision per helper (docs/guard.md, "The helper sees their own card").
 *
 * Who the helper is: the chat key of their answer, `replyTo` in the sealed envelope, which S1 holds
 * equal to the key that signed the wrap's seal. So it is a key the sender holds, and the mod knows
 * it without any new secret.
 *
 * A key's second answer to the same Hand takes the place of its first. The first leaves the
 * raiser's cards, the Pick and the award, its wrong guess (if it was one) no longer counts, and it
 * is no copy target. The revision is held, checked and ranked as any answer is, by its own arrival:
 * revising never moves an answer up the line. A key's third answer is refused and counted in the
 * public `dropped.revision`.
 */
import type { Hex } from "viem";

import type { Card } from "./api.ts";
import type { Answer, Mod, ServedHand } from "./main.ts";
import { digest } from "./main.ts";
import { isJunk } from "./sieve.ts";

/** A key as the mod compares it: bare lower-case hex. */
export const bareKey = (key: string) => key.replace(/^0x/, "").toLowerCase();

/** One Hand's helper keys: each key's first held answer and its revision, and the answers revisions replaced. */
export class Helpers {
  /** bare replyTo → the first answer's giveHash (lower case) and, once one came, the revision's. */
  readonly byKey = new Map<string, { first: string; revision?: string }>();
  /** giveHash (lower case) of a replaced answer → whose it was, what replaced it, and its card then. */
  readonly replaced = new Map<string, { replyTo: string; by: Hex; card?: Card; junk: boolean }>();
}

export function helpersOf(h: ServedHand): Helpers {
  return (h.helpers ??= new Helpers());
}

/**
 * At intake, once the answer's words check (S5): the first answer `replyTo` holds on this Hand when
 * this one is its revision, undefined when it is the key's first, "refused" past the one revision.
 */
export function revisionOf(h: ServedHand, replyTo: Hex): Answer | undefined | "refused" {
  const helper = helpersOf(h).byKey.get(bareKey(replyTo));
  if (!helper) return undefined;
  if (helper.revision) return "refused";
  return h.answers.get(helper.first);
}

/**
 * Right after `answer` is held: notes a key's first answer, or puts a revision in the place of the
 * first. The wrong guess is taken back on the Hand's judging chain, after every answer before the
 * revision was checked, and the cards that counted it count it no more.
 */
export function noteHeld(mod: Mod, h: ServedHand, answer: Answer, revises: Answer | undefined): void {
  const helpers = helpersOf(h);
  const key = bareKey(answer.envelope.replyTo);
  if (!revises) {
    helpers.byKey.set(key, { first: answer.giveHash.toLowerCase() });
    return;
  }
  const first = revises.giveHash.toLowerCase();
  helpers.byKey.set(key, { first, revision: answer.giveHash.toLowerCase() });
  helpers.replaced.set(first, {
    replyTo: key,
    by: answer.giveHash,
    ...(revises.card ? { card: revises.card } : {}),
    junk: isJunk(revises.envelope.text, revises.envelope.fields as Record<string, string>),
  });
  h.answers.delete(first);
  mod.held.delete(first);
  // No copy folds into it any more: a later answer with the same words is an answer of its own.
  const exact = digest(mod.engine.exactKey(revises.envelope.text, revises.envelope.fields));
  if (h.exact.get(exact) === revises.seq) h.exact.delete(exact);
  mod.refreshCards(h);
  h.judging = h.judging.then(() => {
    if (!h.engine.forget?.(revises.giveHash)) return;
    for (const a of h.answers.values()) {
      if (a.card && a.card.order > revises.seq && a.card.wrongGuessesBefore > 0) a.card = { ...a.card, wrongGuessesBefore: a.card.wrongGuessesBefore - 1 };
    }
    mod.refreshCards(h);
  });
}
