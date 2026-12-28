import { isAddressEqual, type Address, type Hex } from "viem";

import type { SponsorChain } from "./chain.ts";
import type { WhoAsks } from "./login.ts";
import { paidFor, readOp } from "./rules.ts";
import { before, dayOf, giveBack, inTurn, lastingMarkOf, markOf, spentOn, take, type Command, type Room } from "./store.ts";

/**
 * The sponsor server as one web-standard handler (docs/sponsor.md). It speaks the part of a bundler's
 * JSON-RPC the app already speaks (ERC-7769), so an operation sent here is followed like any other:
 *
 *   GET  /api/sponsor   {"raise": true, "thank": true}: what there is something left of the day to pay for
 *   POST /api/sponsor   eth_sendUserOperation, with the person's Privy token as a bearer; the two
 *                       lookups answer null, since the app reads the chain itself
 *
 * An answer with a JSON-RPC error means the operation was certainly not sent, and the app may pay
 * another way. Whenever it may have been sent, the answer is a plain 502, and the app looks for it
 * on the chain and sends nothing again.
 */
export const SPONSOR_PATH = "/api/sponsor";
export const MAX_BODY = 32 * 1024;

export interface SponsorConfig {
  core: Address;
  entryPoint: Address;
  /** Undefined where the host names no key or no store: nothing is paid. */
  paying?: { chain: SponsorChain; store: Command; secret: string };
  whoAsks: WhoAsks;
  /** The most a day may cost, in gwei. */
  dayGwei: number;
  /** The most of it raises may take the day to, in gwei; the rest waits for thanks. 0 where new Hands are not paid for; RAISES of the day when absent. */
  raisesGwei?: number;
  /** The most one transaction may cost, in gwei: past it the network is too dear, or a node's word on the fee is wrong. */
  mostGwei?: number;
  now?: () => number;
  log?: (line: string) => void;
}

/** What aHand pays for now. */
export interface Open {
  raise: boolean;
  thank: boolean;
}
const CLOSED: Open = { raise: false, thank: false };

const HEADERS = { "cache-control": "no-store" };
const plain = (status: number, more: Record<string, string> = {}) => new Response(null, { status, headers: { ...HEADERS, ...more } });

/** The person, or the address, had the day's raise. The app reads "person's day" in it: the next raise of the day is theirs to pay. */
export const PERSON_HAD = "this person's day is full";
/** A thanks for this Hand was paid for already, perhaps one that was lost on its way: Core takes one, so no second is paid. */
export const HAND_HAD = "this Hand's thanks was paid for already";
/** The address has no Hand aHand paid to raise that waits for its thanks: aHand pays no more thanks than it paid raises. */
export const NO_FREE_HAND = "no free Hand of this address waits for its thanks";

/** JSON-RPC's codes, and ERC-7769's for an operation a bundler does not take. */
const CODES = { parse: -32700, request: -32600, method: -32601, params: -32602, refused: -32500, limit: -32505, closed: -32000 } as const;

/**
 * How much of a day raises may fill. A Hand aHand paid for is thanked by somebody who may have nothing,
 * and before its expiry: a day full of raises would leave them unable to, so a third is kept for thanks.
 */
export const RAISES = 2 / 3;
/** What a raise leaves in the account, in gwei: a whole day's bound, for thanks alone. An account that runs dry leaves people unable to thank as a full day does. */
const leftFor = (action: "raise" | "thank", dayGwei: number) => (action === "raise" ? BigInt(dayGwei) * 1_000_000_000n : 0n);
/** What a day has to have left for the server to say it is open: about one raise. */
const ONE_GWEI = 4_000;
/** Several raises at the fees of 2026-12-21, and more than a thanks at its largest. */
export const MOST_GWEI = 25_000;
/** How long the checks may take: past it nothing is sent, so the sending always has the rest of the function's time (apps/web/deploy.ts). */
const CHECKS_MS = 12_000;
/**
 * Until when after the request came a turn to send is still waited for: the checks' bound and five
 * seconds more. Checks that took a second leave a turn some sixteen to come in, so a room that
 * presses at once is sent one by one; checks that took long still have their five seconds (`inTurn`).
 * The sending's own time after it stays within the function's (apps/web/deploy.ts).
 */
const TURN_BY_MS = CHECKS_MS + 5_000;
/** How long the answer to "is it open" is kept in this function. */
const OPEN_KEPT_MS = 30_000;

export function sponsorFunction(config: SponsorConfig): (request: Request) => Promise<Response> {
  const { core, entryPoint, paying, whoAsks, dayGwei, mostGwei = MOST_GWEI, now = Date.now, log = () => undefined } = config;
  const upTo = { raise: config.raisesGwei ?? Math.floor(dayGwei * RAISES), thank: dayGwei };
  let opened: { at: number; open: Promise<Open> } | undefined;

  const isOpen = async (): Promise<Open> => {
    if (!paying) return CLOSED;
    if (!opened || now() - opened.at >= OPEN_KEPT_MS) {
      const { chain, store } = paying;
      // Everybody who asks meanwhile waits for this one reading. Not known is closed, and is not kept: the next one asks again.
      const open: Promise<Open> = Promise.all([spentOn(store, dayOf(now())), chain.held()]).then(
        ([spent, held]) => {
          const room = (action: "raise" | "thank") => spent + ONE_GWEI <= upTo[action] && held >= BigInt(ONE_GWEI) * 1_000_000_000n + leftFor(action, dayGwei);
          return { raise: room("raise"), thank: room("thank") };
        },
        () => {
          if (opened?.open === open) opened = undefined;
          return CLOSED;
        },
      );
      opened = { at: now(), open };
    }
    return opened.open;
  };

  return async (request) => {
    if (new URL(request.url).pathname !== SPONSOR_PATH) return plain(404);
    if (request.method === "GET") return Response.json(await isOpen(), { headers: HEADERS });
    if (request.method !== "POST") return plain(405, { allow: "GET, POST" });
    const text = await request.text();
    let id: unknown = null;
    const refuse = (code: number, message: string) => {
      log(`sponsor: refused, ${message}`);
      return Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { headers: HEADERS });
    };
    const answer = (result: unknown) => Response.json({ jsonrpc: "2.0", id, result }, { headers: HEADERS });
    if (text.length > MAX_BODY) return refuse(CODES.request, "the request is too long");
    let body: { id?: unknown; method?: unknown; params?: unknown };
    try {
      body = JSON.parse(text);
    } catch {
      return refuse(CODES.parse, "not JSON");
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) return refuse(CODES.request, "not one request");
    if (typeof body.id === "number" || typeof body.id === "string") id = body.id;
    if (body.method === "eth_getUserOperationReceipt" || body.method === "eth_getUserOperationByHash") return answer(null);
    if (body.method !== "eth_sendUserOperation") return refuse(CODES.method, "no such method");
    if (!paying) return refuse(CODES.closed, "nothing is paid here");
    const { chain, store, secret } = paying;

    // What needs neither the chain nor Privy first: most of what does not belong here ends at once.
    const [sent, to] = Array.isArray(body.params) ? (body.params as unknown[]) : [];
    if (typeof to !== "string" || to.toLowerCase() !== entryPoint.toLowerCase()) return refuse(CODES.params, "another EntryPoint");
    const op = readOp(sent);
    if (!op) return refuse(CODES.params, "not an operation this server reads");
    const paid = paidFor(op, core);
    if ("refused" in paid) return refuse(CODES.refused, paid.refused);
    if (upTo[paid.action] === 0) return refuse(CODES.closed, "new Hands are not paid for now");

    const began = now();
    let room: Room;
    let tx: { data: Hex; gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
    let authorization;
    const opHash = chain.hashOf(op);
    try {
      const token = /^Bearer ([\w.-]+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
      const person = token ? await whoAsks(token) : undefined;
      if (!person) return refuse(CODES.refused, "nobody is logged in");
      const [day, yesterday] = [dayOf(began), dayOf(began - 86_400_000)];
      // A raise is counted under the person and the address, one a day each; a thanks under its Hand, once,
      // and against the address's free Hands: one thanks for each raise paid.
      const marks = {
        day,
        person: markOf(secret, day, "person", person),
        address: markOf(secret, day, "address", op.sender.toLowerCase()),
        op: markOf(secret, day, "op", opHash),
        free: lastingMarkOf(secret, "address", op.sender.toLowerCase()),
        ...(paid.action === "thank" ? { thanks: { hand: lastingMarkOf(secret, "hand", paid.handId.toString()), op: lastingMarkOf(secret, "op", opHash) } } : {}),
      };
      const had = await before(store, marks, { day: yesterday, op: markOf(secret, yesterday, "op", opHash) });
      // Sent already, perhaps in a block by now: the checks below would call it refused, and it is not.
      if (had === "again") return answer(opHash);
      if (had === "person") return refuse(CODES.limit, PERSON_HAD);
      if (had === "hand") return refuse(CODES.refused, HAND_HAD);
      if (had === "none") return refuse(CODES.refused, NO_FREE_HAND);
      if (paid.action === "thank") {
        const hand = await chain.hand(paid.handId);
        if (hand.reward !== 0n) return refuse(CODES.refused, "the Hand has a reward");
        if (!isAddressEqual(hand.raiser, op.sender)) return refuse(CODES.refused, "the Hand is another's");
      }
      const delegation = await chain.delegation(op);
      if ("refused" in delegation) return refuse(CODES.refused, delegation.refused);
      ({ authorization } = delegation);
      const tried = await chain.tryOut(op, paid, opHash, authorization !== undefined);
      if ("refused" in tried) return refuse(CODES.refused, tried.refused);
      const { most, held, ...fees } = await chain.price(tried.gas, tried.data);
      if (held < most + leftFor(paid.action, dayGwei)) {
        log("sponsor: the account has too little left");
        return refuse(CODES.closed, "nothing is left to pay with");
      }
      const gwei = Number((most + 999_999_999n) / 1_000_000_000n);
      if (gwei > mostGwei) return refuse(CODES.closed, "the network is too dear now");
      if (now() - began > CHECKS_MS) return refuse(CODES.closed, "the checks took too long");
      tx = { ...tried, ...fees };
      room = { ...marks, gwei };
    } catch (error) {
      log(`sponsor: a check failed, ${error instanceof Error ? error.name : "unknown"}`);
      return refuse(CODES.closed, "the checks could not be made");
    }

    let taken: Awaited<ReturnType<typeof take>>;
    try {
      taken = await take(store, room, upTo[paid.action]);
    } catch {
      // The store may have written it before the answer was lost: the room is gone at worst, and nothing was sent.
      return refuse(CODES.closed, "the day's count could not be read");
    }
    if (taken === "person") return refuse(CODES.limit, PERSON_HAD);
    if (taken === "hand") return refuse(CODES.refused, HAND_HAD);
    if (taken === "none") return refuse(CODES.refused, NO_FREE_HAND);
    if (taken === "day") {
      opened = undefined;
      return refuse(CODES.limit, "the day is full");
    }
    // The same operation at the same moment: the other request is sending it.
    if (taken === "again") return answer(opHash);

    let went: "sent" | "refused" | "unknown" | undefined;
    try {
      went = await inTurn(store, chain.nonce, async (nonce, stay) => {
        // The turn may have run out while the nonce was read: then another sends by it, and this one does not.
        if (!(await stay())) return { went: false, value: "refused" as const };
        const value = await chain.send({ ...tx, nonce, ...(authorization ? { authorization } : {}) }).catch(() => "unknown" as const);
        return { went: value === "sent", value };
      }, undefined, () => now() - began < TURN_BY_MS);
    } catch {
      // The store or the nonce did not answer before anything was signed.
      went = undefined;
    }
    if (went === "sent") {
      log(`sponsor: ${paid.action} sent, at most ${room.gwei} gwei`);
      return answer(opHash);
    }
    if (went === "unknown") {
      log(`sponsor: ${paid.action} may have been sent`);
      return plain(502);
    }
    await giveBack(store, room).catch(() => undefined);
    return refuse(CODES.closed, "the network did not take it");
  };
}
