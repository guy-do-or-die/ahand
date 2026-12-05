import { nostrTransport, type Envelope, type GiveTransport } from "@ahand/deliver";
import { useEffect, useRef, useState } from "react";
import type { Address, Hex } from "viem";

import { clientOf } from "../../chain/hooks";
import { config } from "../../config";
import { openGiveLink } from "../my/inbox";
import { GET_HAND } from "../my/place";
import { readGuard, readPaid, type GuardTerms } from "./chain";
import { allowedEndpoint, endpointFromEns, ensClient, judgeRecords, type JudgeRecords } from "./endpoint";
import { readRoleGraph, type RoleGraph } from "./roles";
import { readRestarts, type Restart } from "./restarts";
import { CardsRefused, JudgeRefused, judgeBase, readCards, readInfo, type Info, readStatus, type Cards, type Fetch, type Status } from "./judge";
import { checkReveal, type RevealCheck } from "./reveal";

/**
 * The page's reads, each a hook: the guard's terms from the chain, the verifier's status and cards
 * every few seconds, the paid Give once Core closed the Hand, and the reveal from the relays.
 */

/** How often the verifier is asked again: its counters move with the flow of answers. */
export const POLL_MS = 4_000;

export type Read<T> = { state: "reading" } | { state: "ok"; value: T } | { state: "failed"; error: unknown };

/** The guard behind a Hand raised by `raiser`: its owner and the terms of this Hand. Undefined value: not a guarded Hand. */
export function useGuard(chainId: number, raiser: Address | undefined, handId: bigint): Read<GuardTerms | undefined> {
  const [read, setRead] = useState<{ key: string; value: Read<GuardTerms | undefined> }>();
  const [attempt, setAttempt] = useState(0);
  const key = raiser ? `${chainId}:${raiser}:${handId}:${attempt}` : undefined;
  useEffect(() => {
    if (!raiser || !key) return;
    let live = true;
    readGuard(clientOf(chainId), raiser, handId).then(
      (value) => live && setRead({ key, value: { state: "ok", value } }),
      (error: unknown) => {
        if (!live) return;
        setRead({ key, value: { state: "failed", error } });
        setTimeout(() => live && setAttempt((n) => n + 1), POLL_MS);
      },
    );
    return () => {
      live = false;
    };
  }, [chainId, raiser, handId, key]);
  return read && read.key === key ? read.value : { state: "reading" };
}

/** The browser's own fetch, as judge.ts takes it: the only request this page makes off the site. */
export const GO: Fetch = (url, init) => fetch(url, init);

export interface Verifier {
  status: Read<Status | undefined>;
  cards?: Read<Cards | undefined>;
}

/** Status and (with R) cards from the verifier at `base`, checked against K, again every `POLL_MS`. */
export function useVerifier(base: string | undefined, k: Address | undefined, r: Hex | undefined, hand: { chainId: number; handId: bigint }, stop = false): Verifier | undefined {
  const [shown, setShown] = useState<{ key: string; value: Verifier }>();
  const key = base && k ? `${base}|${k}|${r ?? ""}|${hand.chainId}|${hand.handId}` : undefined;
  const latest = useRef<Verifier | undefined>(undefined);
  useEffect(() => {
    if (!key || !base || !k) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abort = new AbortController();
    const tick = async () => {
      const [status, cards] = await Promise.all([settle(readStatus(GO, base, k, hand, abort.signal)), r ? settle(readCards(GO, base, k, r, hand, abort.signal)) : undefined]);
      if (!live) return;
      // A verifier that fails for a moment keeps what it showed: only a refusal replaces it.
      const before = latest.current;
      const value: Verifier = {
        status: status.state === "failed" && !isRefusal(status.error) && before?.status.state === "ok" ? before.status : status,
        ...(cards ? { cards: cards.state === "failed" && !isRefusal(cards.error) && before?.cards?.state === "ok" ? before.cards : cards } : {}),
      };
      latest.current = value;
      setShown({ key, value });
      if (!stop) timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      live = false;
      abort.abort();
      if (timer) clearTimeout(timer);
    };
    // `hand` is left out on purpose: its chain and number are in `key`.
  }, [key, base, k, r, stop]);
  return shown && shown.key === key ? shown.value : undefined;
}

export function isRefusal(error: unknown): boolean {
  return error instanceof JudgeRefused || error instanceof CardsRefused;
}

async function settle<T>(promise: Promise<T>): Promise<Read<T>> {
  try {
    return { state: "ok", value: await promise };
  } catch (error) {
    return { state: "failed", error };
  }
}

/** The Give Core paid, read once the Hand is thanked. */
export function usePaid(chainId: number, core: Address | undefined, handId: bigint, thanked: boolean): Hex | undefined {
  const [paid, setPaid] = useState<{ key: string; giveHash: Hex }>();
  const key = core && thanked ? `${chainId}:${core}:${handId}` : undefined;
  useEffect(() => {
    if (!key || !core) return;
    let live = true;
    readPaid(clientOf(chainId), core, handId).then(
      (giveHash) => live && giveHash && setPaid({ key, giveHash }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [key, chainId, core, handId]);
  return paid && paid.key === key ? paid.giveHash : undefined;
}

let transport: GiveTransport | undefined;
function transportOf(): GiveTransport {
  transport ??= nostrTransport(config.relays);
  return transport;
}

/** One message of the conversation after the reveal: the asker's notes to the helper and the helper's to R. */
export interface Note {
  id: string;
  mine: boolean;
  text: string;
  /** The writer's own clock, for the helper's notes; the asker's own carry none (no device clock here). */
  at?: number;
  state?: "waiting" | "sent";
}

const sameKey = (a: string, b: string) => a.replace(/^0x/, "").toLowerCase() === b.replace(/^0x/, "").toLowerCase();

export interface Revealed {
  check?: RevealCheck;
  notes: Note[];
  /** Sends a note to the helper from R; resolves once a relay took it, or not. */
  send?: (text: string) => Promise<boolean>;
}

/**
 * Listens on the relays for everything sent to R: the paid answer, checked against the Give Core
 * paid (the first that passes is the reveal; one that fails is kept as refused, so the page can say
 * words came that are not the paid ones), and after it the helper's notes from the key the reveal
 * names in `helper`. The asker answers from R, the Hand's `reveal.n1`.
 */
export function useReveal(r: Hex | undefined, hand: { chainId: number; core: Address; handId: bigint } | undefined, paid: Hex | undefined): Revealed {
  const [found, setFound] = useState<{ key: string; check: RevealCheck }>();
  const [heard, setHeard] = useState<{ key: string; notes: Note[] }>();
  const key = r && hand && paid ? `${r}|${hand.chainId}|${hand.core}|${hand.handId}|${paid}` : undefined;
  const helperRef = useRef<Hex | undefined>(undefined);
  const pending = useRef<{ from: string; note: Note }[]>([]);
  useEffect(() => {
    if (!key || !r || !hand || !paid) return;
    let live = true;
    let done = false;
    const seen = new Set<string>();
    const hear = (note: Note) => setHeard((before) => {
      const notes = before?.key === key ? before.notes : [];
      return notes.some((n) => n.id === note.id) ? before! : { key, notes: [...notes, note] };
    });
    const onEnvelope = (envelope: Envelope, from: Hex, meta: { id: string; at: number }) => {
      if (envelope.kind === "note") {
        const note: Note = { id: meta.id, mine: false, text: envelope.text ?? "", at: meta.at };
        // Only the paid helper's key speaks here; until the reveal names it, its notes wait.
        if (helperRef.current) {
          if (sameKey(from, helperRef.current)) hear(note);
        } else pending.current.push({ from, note });
        return;
      }
      if (done || !envelope.giveLink || seen.has(envelope.giveLink)) return;
      seen.add(envelope.giveLink);
      void checkReveal(envelope, { handId: hand.handId, giveHash: paid }, (link) => openGiveLink(link, GET_HAND)).then((check) => {
        if (!live || done) return;
        if (check.ok) {
          done = true;
          if (check.helper) {
            helperRef.current = check.helper;
            for (const p of pending.current.splice(0)) if (sameKey(p.from, check.helper)) hear(p.note);
          }
        }
        setFound((before) => (before?.key === key && before.check.ok ? before : { key, check }));
      });
    };
    // R is this Hand's own key, so everything sent to it is about this Hand: no time bound, which
    // would set the chain's clock against the senders' (a stand's chain runs weeks ahead).
    const stop = transportOf().listen(r, onEnvelope, undefined, {
      hand: { chainId: hand.chainId, core: hand.core, handId: hand.handId.toString() },
    });
    return () => {
      live = false;
      stop();
    };
  }, [key, r, hand?.chainId, hand?.core, hand?.handId, paid]);
  const check = found && found.key === key ? found.check : undefined;
  const notes = heard && heard.key === key ? heard.notes : [];
  const helper = check?.ok ? check.helper : undefined;
  const send =
    helper && r && hand && key
      ? async (text: string) => {
          const ref = { chainId: hand.chainId, core: hand.core, handId: hand.handId.toString() };
          const wrapped = transportOf().wrap(helper, { v: 1, kind: "note", hand: ref, text }, r);
          const note: Note = { id: wrapped.id, mine: true, text, state: "waiting" };
          setHeard((before) => ({ key, notes: [...(before?.key === key ? before.notes : []), note] }));
          const answers = await transportOf().publish(wrapped.wrap).catch(() => []);
          const ok = answers.some((a) => a.ok);
          setHeard((before) => (before?.key === key ? { key, notes: before.notes.map((n) => (n.id === note.id ? { ...n, state: ok ? "sent" : "waiting" } : n)) } : before));
          return ok;
        }
      : undefined;
  return { ...(check ? { check } : {}), notes, ...(send ? { send } : {}) };
}

/**
 * Where to ask the verifier: a stand's `?j=` (on a local chain, or within `guard.endpoints`), else
 * the Hand's ENS name. `undefined` while ENS is read, `null` when nothing names one.
 */
export function useEndpoint(chainId: number, handId: bigint, override: string | undefined): string | null | undefined {
  const given = judgeBase(override);
  const guard = config.guard;
  const accepted = given && (config.chain.local || (guard && allowedEndpoint(given, guard.endpoints))) ? given : undefined;
  const [found, setFound] = useState<{ key: string; base: string | null }>();
  const key = `${chainId}:${handId}`;
  useEffect(() => {
    if (accepted || !guard) return;
    let live = true;
    endpointFromEns(chainId, config.cores.canonical, handId, guard).then(
      (base) => live && setFound({ key, base: base ?? null }),
      () => live && setFound({ key, base: null }),
    );
    return () => {
      live = false;
    };
  }, [accepted, guard, chainId, handId, key]);
  if (accepted) return accepted;
  if (!guard) return null;
  return found && found.key === key ? found.base : undefined;
}

/** What mod.ahand.eth says of itself (the live demo Hand, the last start), read once; `{}` where there is no guard or no answer. */
export function useJudgeRecords(): JudgeRecords | undefined {
  const [records, setRecords] = useState<JudgeRecords>();
  useEffect(() => {
    const guard = config.guard;
    if (!guard) {
      setRecords({});
      return;
    }
    let live = true;
    judgeRecords(guard).then(
      (value) => live && setRecords(value),
      () => live && setRecords({}),
    );
    return () => {
      live = false;
    };
  }, []);
  return records;
}

/** The ENS role graph for the lens, read once per Hand; undefined value when the verifier's name is not there. */
export function useRoleGraph(hand: { chainId: number; handId: bigint }, people: { asker: Address; k: Address }): Read<RoleGraph | undefined> {
  const [read, setRead] = useState<{ key: string; value: Read<RoleGraph | undefined> }>();
  const key = `${hand.chainId}:${hand.handId}:${people.asker}:${people.k}`;
  useEffect(() => {
    const guard = config.guard;
    const core = config.cores.canonical;
    if (!guard || !core) {
      setRead({ key, value: { state: "ok", value: undefined } });
      return;
    }
    let live = true;
    readRoleGraph(ensClient(guard.ens.rpcUrls), { ...hand, core }, people).then(
      (value) => live && setRead({ key, value: { state: "ok", value } }),
      (error: unknown) => live && setRead({ key, value: { state: "failed", error } }),
    );
    return () => {
      live = false;
    };
    // `hand` and `people` are in `key`.
  }, [key]);
  return read && read.key === key ? read.value : { state: "reading" };
}

/** The verifier's restart log for the lens, read once its resolver is known. */
export function useRestarts(resolver: Address | undefined): Read<Restart[]> | undefined {
  const [read, setRead] = useState<{ key: string; value: Read<Restart[]> }>();
  useEffect(() => {
    const guard = config.guard;
    if (!resolver || !guard) return;
    let live = true;
    readRestarts(ensClient(guard.ens.rpcUrls), resolver).then(
      (value) => live && setRead({ key: resolver, value: { state: "ok", value } }),
      (error: unknown) => live && setRead({ key: resolver, value: { state: "failed", error } }),
    );
    return () => {
      live = false;
    };
  }, [resolver]);
  if (!resolver) return undefined;
  return read && read.key === resolver ? read.value : { state: "reading" };
}

/** The verifier's own `/v1/info`, K-signed, for the lens. */
export function useInfo(base: string | undefined, k: Address): Info | undefined {
  const [info, setInfo] = useState<{ key: string; info?: Info }>();
  const key = `${base}|${k}`;
  useEffect(() => {
    if (!base) return;
    let live = true;
    readInfo(GO, base, k).then(
      (value) => live && setInfo({ key, ...(value ? { info: value } : {}) }),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [base, k, key]);
  return info && info.key === key ? info.info : undefined;
}
