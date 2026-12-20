import type { Call } from "@ahand/sdk";
import { useCallback, useEffect, useRef, useState } from "react";

import { config as app } from "../config";
import { get, put, remove } from "../store/db";
import type { Intent, Probe, SendAction, SendOptions, SendResult } from "./send";
import { useSend, type UseSend } from "./useSend";

/**
 * One send intent per money action and place, kept on the device: /care's
 * add and extend, /waiting's withdraw and withdraw to the payee, and the refund. The intent is stored before
 * the wallet is asked and with every answer, so a reload finds it; on load the screen follows it
 * again (the TxRail shows the send in flight) and holds its button until it lands, reverts or is
 * dropped. A send whose wallet answer was "unknown" is settled the same way, by the account's
 * nonce and the action's own effect (`probes`), and never sent a second time. /raise keeps its own
 * record (HandRecord), and /thank its inbox record's `thank` field.
 *
 * With no `id` nothing is kept (a tip, a 👎, taking money out): a reload forgets the send,
 * and a lost answer is settled the same way for as long as the screen is open. A send pressed here
 * is looked for by its own step's probe when it has one, and by the screen's `probes` otherwise.
 */

export interface KeptSend {
  tx: UseSend;
  /** Reading the device's record, or following a send from before: the button is held. */
  holding: boolean;
  /** The last answer was "unknown" and is being checked now. */
  unknown: boolean;
  /** What the wallet answered then, for the lens (wallet/said.ts). */
  said?: string;
  /** A send found on the device when the screen opened (not one pressed here). */
  resumed: boolean;
  send(calls: readonly Call[], options?: Pick<SendOptions, "steps" | "between">): Promise<SendResult>;
}

/** Whether a result ends the intent: anything but "the screen stopped following". */
function ends(result: SendResult): boolean {
  return result.ok || result.reason !== "stopped";
}

/**
 * Whether a send pressed in this visit is under way: asked for, on its way or watched, and not yet
 * ended. A send found from before a reload is only followed, and one whose answer was lost is
 * being looked for: neither is this, so a screen covers the page for the first and says the other
 * two in words.
 */
export function pressedNow(kept: KeptSend): boolean {
  const phase = kept.tx.state.phase;
  return !kept.resumed && !kept.unknown && phase !== "idle" && phase !== "done" && phase !== "failed";
}

/** An action's probe, or one built from the kept intent (its `effect`) when the effect must match the send's own call. */
export type KeptProbe = Probe | { ofIntent: (intent: Intent) => Probe | undefined };

export function useKeptSend(id: string | undefined, probes: Partial<Record<SendAction, KeptProbe>>, onResumed?: (result: SendResult) => void): KeptSend {
  const tx = useSend();
  const [holding, setHolding] = useState(id !== undefined);
  const [unknown, setUnknown] = useState<{ said?: string }>();
  const [resumed, setResumed] = useState(false);
  const latest = useRef({ probes, onResumed });
  latest.current = { probes, onResumed };

  const keep = useCallback(
    async (intent: Intent) => {
      if (id) await put("sends", { id, intent }).catch(() => undefined); // without storage the send still goes; a reload just won't find it
    },
    [id],
  );
  const probeOf = (intent: Intent): Probe | undefined => {
    const kept = intent.action ? latest.current.probes[intent.action] : undefined;
    return typeof kept === "object" ? kept.ofIntent(intent) : kept;
  };

  const settle = useCallback(
    async (intent: Intent, sent?: Probe): Promise<SendResult> => {
      const probe = sent ?? probeOf(intent);
      const result = await tx.resume(intent, { onIntent: keep, ...(probe ? { probe } : {}) });
      if (ends(result) && id) await remove("sends", id).catch(() => undefined);
      return result;
    },
    [id, keep, tx.resume],
  );

  // On load: a send of this action and place from before is followed, never offered again.
  useEffect(() => {
    if (!id) {
      setHolding(false);
      return;
    }
    let live = true;
    setHolding(true);
    get("sends", id)
      .catch(() => undefined)
      .then(async (record) => {
        if (!live) return;
        if (!record || record.intent.chainId !== app.chain.id) {
          setHolding(false);
          return;
        }
        setResumed(true);
        const result = await settle(record.intent);
        if (!live) return;
        setHolding(false);
        latest.current.onResumed?.(result);
      });
    return () => {
      live = false;
    };
  }, [id]);

  const send = useCallback<KeptSend["send"]>(
    async (calls, options = {}) => {
      setResumed(false);
      const first = await tx.send(calls, { ...options, onIntent: keep });
      if (!first.ok && first.reason === "unknown") {
        setUnknown(first.said ? { said: first.said } : {});
        // Looked for by what was sent, not by what the screen holds now: a field may have changed since.
        // By its place, not by its action: many steps may have the same one. A batch or an operation is told by its last call.
        const sent = first.intent.kind === "tx" ? options.steps?.[first.intent.step] : options.steps?.at(-1);
        const settled = await settle(first.intent, sent?.probe);
        setUnknown(undefined);
        return settled;
      }
      if (ends(first) && id) await remove("sends", id).catch(() => undefined);
      return first;
    },
    [id, keep, settle, tx],
  );

  return { tx, holding, unknown: unknown !== undefined, ...(unknown?.said ? { said: unknown.said } : {}), resumed, send };
}
