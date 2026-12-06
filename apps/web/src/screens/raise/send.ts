import type { Draft } from "./flow";
import { guardedTerms, type GuardedForm } from "./guarded";
import type { ModForm } from "./rule";

/**
 * What the swipe on /raise sends, from what its pieces hold: with the Mod piece off, the draft the
 * plain raise has always sent (flow.ts `raise`), nothing of the Mod piece in it; with it on, the
 * guarded raise (guarded.ts) with the same words and choices at the guard's floors. Pure.
 */

/** What the shared pieces hold: the words, the reward, the days, who can see it, the fine-tune. */
export type Pieces = Draft;

export type Sending = { path: "plain"; draft: Draft } | { path: "guarded"; form: GuardedForm };

export function sendingOf(pieces: Pieces, mod: ModForm | undefined, clock: { now: number; cap: number }): Sending {
  const { title, content, reward, days, mode, minClaimBps, payoutGasK } = pieces;
  if (!mod) return { path: "plain", draft: { title, content, reward, days, mode, minClaimBps, payoutGasK } };
  return {
    path: "guarded",
    form: {
      title,
      content,
      checks: mod.checks,
      contact: mod.contact,
      facts: mod.facts,
      autoAward: mod.autoAward,
      ...(mod.seeksPerson === true ? { seeksPerson: true } : {}),
      terms: guardedTerms({ reward, days, minClaimBps, payoutGasK }, clock.now, clock.cap),
    },
  };
}
