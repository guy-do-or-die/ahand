import type { Call } from "@ahand/sdk";
import { useCallback, useEffect, useRef, useState } from "react";

import { config as app } from "../config";
import { clientOf } from "../chain/hooks";
import { answered } from "../store/answered";
import { get, put, remove } from "../store/db";
import { lookAgain, nonceWent, pause, type Intent, type Probe, type SendAction, type SendOptions, type SendResult } from "./send";
import { useSend, type UseSend } from "./useSend";

/**
 * One send intent per money action and place, kept on the device: /care's
 * add and extend, /waiting's withdraw and withdraw to the payee, taking money out, the refund, a tip and money to a fund. The intent is stored before
 * the wallet is asked and with every answer, so a reload finds it; on load the screen follows it
 * again (the TxRail shows the send in flight) and holds its button until it lands, reverts or is
 * dropped. A send whose wallet answer was "unknown" is settled the same way, by the account's
 * nonce and the action's own effect (`probes`), and never sent a second time. /raise keeps its own
 * record (HandRecord), and /thank its inbox record's `thank` field.
 *
 * The record is read when the screen opens and once more at the press: another tab may have sent
 * since. A send whose screen was closed while its first checks ran is not on the device yet, and
 * this page alone knows of it (`checking`).
 *
 * With no `id` nothing is kept (a 👎): a reload forgets the send,
 * and a lost answer is settled the same way for as long as the screen is open. A send pressed here
 * is looked for by its own step's probe when it has one, and by the screen's `probes` otherwise.
 */

/** Sends this page is still checking or having signed, by place: each ends once its intent is kept, or when it goes nowhere. */
const checking = new Map<string, Promise<void>>();

/** Sends let go of whose records went too, by place: this page still looks for one at the next press, though its screen was closed and opened again. */
const forgotten = new Map<string, Intent>();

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
  /** That send, so the screen can show what it was (`sentWhere`) and not an empty form. */
  followed?: Intent;
  send(calls: readonly Call[], options?: Pick<SendOptions, "steps" | "between">): Promise<SendResult>;
  /**
   * Set once the network has not seen the send after a fair wait: stops following it and lets go of
   * the button, once one more look has not found it either: one it finds is told as any that
   * landed. Nothing is sent or cancelled. A send the wallet took keeps its record, so the next
   * visit looks again. One nobody knows went out (`unknown`: the page may have gone while the wallet
   * was still asking) is forgotten with it, or every later visit would hold the button for nothing.
   * So is one the chain takes once (`once`): its button may be drawn afresh for the next press.
   */
  stopWaiting?: () => void;
}

/** Whether a result ends the intent: anything but "the screen stopped following". */
function ends(result: SendResult): boolean {
  return result.ok || result.reason !== "stopped";
}

/** Whether a kept send has no word from the wallet: neither a transaction's hash nor a batch's id. */
function nobodyKnows(intent: Intent): boolean {
  return !intent.hash && (intent.kind === "tx" || (intent.kind === "batch" && !intent.id));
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

/** The steps that only make ready for a send's last one. */
const READY: ReadonlySet<string> = new Set<SendAction>(["setup", "approve", "mint"]);

/** How long after a node failed to say how much the account has sent it is asked again. */
const ASK_AGAIN_MS = 1_000;

/**
 * The last step of a kept send whose record stops at an earlier one, as if the wallet had been
 * asked for it: the device may have kept nothing of the steps after it. Nothing when it is known
 * not to have gone (the account has sent too little since, or something else), or when the
 * screen's probes name no such step. A node that fails to say how much the account has sent proves
 * neither, so it is asked until it does, for as long as the screen is `here`.
 */
async function lastStep(intent: Intent, probes: Partial<Record<SendAction, KeptProbe>>, here: () => boolean): Promise<Intent | undefined> {
  const action = (Object.keys(probes) as SendAction[]).find((one) => !READY.has(one));
  if (intent.kind !== "tx" || !action || !intent.from || intent.nonce === undefined || intent.step >= intent.of - 1) return undefined;
  const { hash: _hash, effect: _effect, ...known } = intent;
  const last: Intent = { ...known, step: intent.of - 1, nonce: intent.nonce + intent.of - 1 - intent.step, action };
  const client = clientOf(app.chain.id);
  const sent = () => client.getTransactionCount({ address: last.from!, blockTag: "pending" }).catch(() => undefined);
  let next = await sent();
  while (next === undefined) {
    if (!here()) return last;
    await pause(ASK_AGAIN_MS)();
    next = await sent();
  }
  return next > last.nonce! && (await lookAgain(client, last, probeFor(last, probes))) !== "over" ? last : undefined;
}

/** An action's probe, or one built from the kept intent (its `effect`) when the effect must match the send's own call. */
export type KeptProbe = Probe | { ofIntent: (intent: Intent) => Probe | undefined };

/** What the screen's probes look for of this send. */
function probeFor(intent: Intent, probes: Partial<Record<SendAction, KeptProbe>>): Probe | undefined {
  const kept = intent.action ? probes[intent.action] : undefined;
  return typeof kept === "object" ? kept.ofIntent(intent) : kept;
}

/** Whether two records are of one send. */
function sameSend(a: Intent | undefined, b: Intent): boolean {
  if (a?.kind === "userop" || b.kind === "userop") return a?.kind === "userop" && b.kind === "userop" && a.opHash === b.opHash;
  return a !== undefined && a.kind === b.kind && a.from === b.from && a.nonce === b.nonce && a.fromBlock === b.fromBlock;
}

/** `once`: the chain refuses a second one of this send, as Signals does a ✋ it holds, and no money can go twice by it. */
export function useKeptSend(id: string | undefined, probes: Partial<Record<SendAction, KeptProbe>>, onResumed?: (result: SendResult, intent: Intent) => void, once = false): KeptSend {
  const tx = useSend();
  const [holding, setHolding] = useState(id !== undefined);
  const [unknown, setUnknown] = useState<{ said?: string }>();
  const [resumed, setResumed] = useState(false);
  const [followed, setFollowed] = useState<Intent>();
  /** The person stopped waiting for the kept send: the next press is a new one. */
  const letGo = useRef(false);
  /** That send, as last known in this visit: one whose record went too is looked for once more all the same. */
  const left = useRef<Intent>(undefined);
  /** One whose nonce was found used at a later press: it was followed again, and once it is let go of again nothing of it can come any more, if that nonce went in a block (`nonceWent`). */
  const passed = useRef<Intent>(undefined);
  /** They did, and the last look is still under way. */
  const [leaving, setLeaving] = useState(false);
  const latest = useRef({ probes, onResumed });
  latest.current = { probes, onResumed };

  const keep = useCallback(
    async (intent: Intent) => {
      if (id) await answered(put("sends", { id, intent })); // without storage the send still goes; a reload just won't find it
    },
    [id],
  );
  const probeOf = (intent: Intent): Probe | undefined => probeFor(intent, latest.current.probes);

  /** Whether the screen is still there to be told. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const settle = useCallback(
    async (intent: Intent, sent?: Probe): Promise<SendResult> => {
      const probe = sent ?? probeOf(intent);
      const result = await tx.resume(intent, { onIntent: keep, ...(probe ? { probe } : {}) });
      // Landed with only a step before the last: it is not told as half done, and offered again, while the rest may have gone.
      const last = result.ok && result.step < result.of - 1 ? await lastStep(intent, latest.current.probes, () => here.current) : undefined;
      if (last) {
        if (!here.current) return { ok: false, reason: "stopped", step: last.of - 1, sent: [], intent };
        await keep(last);
        setUnknown({});
        const rest = await settle(last);
        if (rest.ok || rest.reason !== "dropped") return rest;
      }
      setLeaving(false);
      // Found by the last look, or known never to land: nothing was let go of.
      if (ends(result)) letGo.current = false;
      else left.current = intent;
      if (ends(result) && id) {
        forgotten.delete(id);
        void answered(remove("sends", id));
      }
      return result;
    },
    [id, keep, tx.resume],
  );

  /** Let go of with nothing known of it, not even whether the wallet was answered, or where a second one is refused: its record goes too. */
  const forget = async (intent: Intent, result: SendResult) => {
    if (!id || !letGo.current || ends(result) || !(once || nobodyKnows(intent))) return;
    if (!once) forgotten.set(id, intent);
    await answered(remove("sends", id));
  };

  /** The send kept for this place, if one is on its way. */
  const found = useCallback(async (): Promise<Intent | undefined> => {
    const record = id ? await answered(get("sends", id)) : undefined;
    return record?.intent.chainId === app.chain.id ? record.intent : undefined;
  }, [id]);

  const follow = async (intent: Intent, live: () => boolean = () => true) => {
    setHolding(true);
    setResumed(true);
    setFollowed(intent);
    // Kept before the wallet answered: whether it went out at all is not known.
    setUnknown(nobodyKnows(intent) ? {} : undefined);
    const result = await settle(intent);
    if (!live()) return;
    await forget(left.current ?? intent, result);
    setUnknown(undefined);
    setHolding(false);
    latest.current.onResumed?.(result, intent);
  };

  /** One let go of is followed again: its record may have gone with it, and a page loaded meanwhile has to find it. */
  const followAgain = async (gone: Intent) => {
    void keep(gone);
    await follow(gone);
  };

  // On load: a send of this action and place from before is followed, never offered again.
  useEffect(() => {
    if (!id) {
      setHolding(false);
      return;
    }
    let live = true;
    setHolding(true);
    void (async () => {
      const pressed = checking.get(id);
      if (pressed) {
        setUnknown({});
        await pressed;
      }
      const intent = await found();
      if (!live) return;
      if (intent) return follow(intent, () => live);
      setUnknown(undefined);
      setHolding(false);
    })();
    return () => {
      live = false;
    };
  }, [id]);

  const send = useCallback<KeptSend["send"]>(
    async (calls, options = {}) => {
      setResumed(false);
      // Held from the press on, before anything is waited for: a store may take seconds to answer, and a second press meanwhile would send too.
      if (id) setHolding(true);
      // Told to the page before the record is read: the screen may be closed and opened again meanwhile.
      let known = () => {};
      if (id) {
        const wait = new Promise<void>((resolve) => (known = resolve));
        checking.set(id, wait);
        void wait.then(() => checking.get(id) === wait && checking.delete(id));
      }
      const kept = await found();
      // Not the one this screen let go of: another tab has sent since, and its wallet may still be asking.
      if (kept && !(letGo.current && sameSend(left.current, kept))) {
        known();
        letGo.current = false;
        void follow(kept);
        return { ok: false, reason: "stopped", step: 0, sent: [] };
      }
      // One the wallet took and the person let go of may still land: a press that sends nothing leaves it on the device.
      const before = kept;
      const gone = letGo.current ? (before ?? left.current) : id ? forgotten.get(id) : undefined;
      // Known to this screen from here on, or a press that sends nothing would be the last to look for it.
      left.current = gone;
      let open = false;
      if (gone && !once) {
        setHolding(true);
        const seen = await lookAgain(clientOf(app.chain.id), gone, probeOf(gone));
        if (seen === "found") {
          // It came after all, while the person was away from it: it is told, and nothing goes twice.
          letGo.current = false;
          known();
          void followAgain(gone);
          return { ok: false, reason: "stopped", step: 0, sent: [] };
        }
        if (seen === "offline") {
          // It may have come: nothing is asked of the wallet until one look has been made. Still let go of.
          known();
          setHolding(false);
          return { ok: false, reason: "offline", step: 0, sent: [], message: "the send let go of could not be looked for" };
        }
        open = seen === "open";
        if (id && !open) forgotten.delete(id);
        if (open && sameSend(passed.current, gone)) open = !(await nonceWent(clientOf(app.chain.id), gone));
      }
      setHolding(false);
      letGo.current = false;
      const first = await tx
        .send(calls, {
          ...options,
          ...(gone && open ? { after: gone } : {}),
          onIntent: async (intent) => {
            await keep(intent);
            known();
          },
        })
        .finally(known);
      setLeaving(false);
      if (gone && !first.ok && first.reason === "stopped" && first.intent === gone) {
        // Its nonce went between the look and the wallet: it may be this very send that landed. It is told, and nothing goes twice.
        passed.current = gone;
        void followAgain(gone);
        return { ok: false, reason: "stopped", step: 0, sent: [] };
      }
      if (ends(first)) letGo.current = false;
      if (first.ok && id) forgotten.delete(id);
      if (!first.ok && first.reason === "unknown") {
        setUnknown(first.said ? { said: first.said } : {});
        // Looked for by what was sent, not by what the screen holds now: a field may have changed since.
        // By its place, not by its action: many steps may have the same one. A batch or an operation is told by its last call.
        const sent = first.intent.kind === "tx" ? options.steps?.[first.intent.step] : options.steps?.at(-1);
        const settled = await settle(first.intent, sent?.probe);
        await forget(first.intent, settled);
        if (gone && !once && ends(settled) && !settled.ok) {
          // This one came to nothing, and the one let go of before it may be why: it is still looked for at the next press.
          letGo.current = true;
          if (id && before) await answered(put("sends", { id, intent: before }));
          else if (id) forgotten.set(id, gone);
        }
        setUnknown(undefined);
        return settled;
      }
      // Its end is told as the button comes free: the record's clearing may wait for the store, and the form would stand meanwhile as if nothing had gone.
      if (ends(first) && id) void answered(before && !first.ok ? put("sends", { id, intent: before }) : remove("sends", id));
      if (!first.ok && first.reason === "stopped" && first.intent) left.current = first.intent;
      if (gone && !first.ok) letGo.current = true;
      return first;
    },
    [id, found, keep, settle, tx],
  );

  const lost = tx.state.unseen === true && tx.state.phase === "watching";
  const stopWaiting = () => {
    letGo.current = true;
    setLeaving(true);
    tx.letGo();
  };
  return { tx, holding, unknown: unknown !== undefined, ...(unknown?.said ? { said: unknown.said } : {}), resumed, ...(followed ? { followed } : {}), send, ...(lost && !leaving ? { stopWaiting } : {}) };
}
