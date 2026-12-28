import { isAddressEqual, type Address, type Hex } from "viem";

import { TRANSFER_GAS, type SponsorChain } from "./chain.ts";
import type { FarcasterAsks, WhoAsks } from "./login.ts";
import { paidFor, readOp } from "./rules.ts";
import { before, dayOf, giveBack, inTurn, lastingMarkOf, markOf, spentOn, take, type Command, type Room } from "./store.ts";

/**
 * The sponsor server as one web-standard handler (docs/sponsor.md). It speaks the part of a bundler's
 * JSON-RPC the app already speaks (ERC-7769), so an operation sent here is followed like any other:
 *
 *   GET  /api/sponsor   {"raise": true, "thank": true}: what there is something left of the day to pay for
 *   POST /api/sponsor   eth_sendUserOperation, with the person's Privy token as a bearer; the two
 *                       lookups answer null, since the app reads the chain itself
 *   POST /api/sponsor   ahand_topUp [address, "raise" | "thank"], with a Farcaster Quick Auth token as a
 *                       bearer: inside a Farcaster phone app, whose wallet takes no paymaster, the
 *                       cost of a raise of a Hand with no reward, or of its thanks, is put on the
 *                       address first (`topUp` below); the answer is what was sent and the balance
 *                       the address holds at least once it lands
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
  /** Who asks from inside a Farcaster client (Quick Auth); undefined where the site names no domain for it: nothing is put on an address. */
  whoFarcaster?: FarcasterAsks;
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

/**
 * What is sent to an address inside a Farcaster phone app for one action: a raise with no reward, or
 * a thanks, from a plain account at today's fee, four times over for the wallet's own estimate (which
 * asks for more than it uses), and twice its part for Ethereum; never less than `TOP_UP_LEAST_GWEI`.
 */
export const TOP_UP_GAS = 250_000n;
const TOP_UP_TIMES = 4n;
export const TOP_UP_LEAST_GWEI = 6_000;
/** The most one top-up may cost, the transfer with it: past it the network is too dear, or a node's word on the fee is wrong. */
export const TOP_UP_MOST_GWEI = 60_000;
export const needOf = (maxFeePerGas: bigint, l1: bigint): bigint => {
  const counted = TOP_UP_GAS * maxFeePerGas * TOP_UP_TIMES + 2n * l1;
  const least = BigInt(TOP_UP_LEAST_GWEI) * 1_000_000_000n;
  return counted > least ? counted : least;
};

export function sponsorFunction(config: SponsorConfig): (request: Request) => Promise<Response> {
  const { core, entryPoint, paying, whoAsks, whoFarcaster, dayGwei, mostGwei = MOST_GWEI, now = Date.now, log = () => undefined } = config;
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

  /**
   * Inside a Farcaster phone app the person's wallet is the client's, which takes no paymaster
   * (miniapps.farcaster.xyz, wallets: "No paymaster support yet") and signs no operation of ours. So
   * aHand sends the cost of the one action to the address right before the person sends it as anyone
   * does: a raise of a Hand with no reward, or a thanks for one, each at most once a day (UTC) for a
   * Farcaster account and for an address, counted apart from what the server pays otherwise and
   * within the same part of the day's bound (`upTo`). Whatever the address holds already, the cost is
   * sent: what aHand says is free is paid by what it sent. An address with code is not sent to. Unlike
   * a paid operation, the ether is the person's once it lands and may go elsewhere: what can be lost
   * so is the day's bound.
   */
  const topUp = async (request: Request, params: unknown, say: { refuse: (code: number, message: string) => Response; answer: (result: unknown) => Response }): Promise<Response> => {
    const { refuse, answer } = say;
    if (!paying || !whoFarcaster) return refuse(CODES.closed, "nothing is paid here");
    const { chain, store, secret } = paying;
    const [address, what] = Array.isArray(params) ? (params as unknown[]) : [];
    if (typeof address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(address)) return refuse(CODES.params, "not an address");
    if (what !== "raise" && what !== "thank") return refuse(CODES.params, "not a raise or a thanks");
    if (upTo[what] === 0) return refuse(CODES.closed, "new Hands are not paid for now");
    const to = address.toLowerCase() as Address;
    const began = now();
    let room: Room;
    let fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
    let value: bigint;
    let target: bigint;
    try {
      const token = /^Bearer ([\w.-]+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
      const fid = token ? await whoFarcaster(token) : undefined;
      if (!fid) return refuse(CODES.refused, "nobody is logged in");
      const [price, held, has, code] = await Promise.all([chain.transferPrice(), chain.held(), chain.balanceOf(to), chain.codeOf(to)]);
      // A plain transfer leaves an account with code no gas to take it: it would come to nothing, and the day's room with it.
      if (code) return refuse(CODES.refused, "the address has code");
      fees = { maxFeePerGas: price.maxFeePerGas, maxPriorityFeePerGas: price.maxPriorityFeePerGas };
      value = needOf(price.maxFeePerGas, price.l1);
      target = has + value;
      const day = dayOf(began);
      // Counted apart from everything else the server pays, by kind: once a day for an account and for an address.
      const marks = {
        day,
        person: markOf(secret, day, "person", `top-up:${what}:${fid}`),
        address: markOf(secret, day, "address", `top-up:${what}:${to}`),
        op: markOf(secret, day, "op", `top-up:${what}:${fid}`),
        // One counter for all of them, which nothing reads: the store's script counts a raise's free Hand there.
        free: lastingMarkOf(secret, "address", "top-ups"),
      };
      // The same day's mark stands for "the day before": a top-up has no hash of its own to find again tomorrow.
      const had = await before(store, marks, { day, op: marks.op });
      if (had === "person" || had === "again") return refuse(CODES.limit, PERSON_HAD);
      const cost = value + price.most;
      if (held < cost + leftFor("raise", dayGwei)) {
        log("sponsor: the account has too little left");
        return refuse(CODES.closed, "nothing is left to pay with");
      }
      const gwei = Number((cost + 999_999_999n) / 1_000_000_000n);
      if (gwei > TOP_UP_MOST_GWEI) return refuse(CODES.closed, "the network is too dear now");
      if (now() - began > CHECKS_MS) return refuse(CODES.closed, "the checks took too long");
      room = { ...marks, gwei };
    } catch (error) {
      log(`sponsor: a check failed, ${error instanceof Error ? error.name : "unknown"}`);
      return refuse(CODES.closed, "the checks could not be made");
    }
    let taken: Awaited<ReturnType<typeof take>>;
    try {
      taken = await take(store, room, upTo[what]);
    } catch {
      return refuse(CODES.closed, "the day's count could not be read");
    }
    if (taken === "person" || taken === "again") return refuse(CODES.limit, PERSON_HAD);
    if (taken === "day") {
      opened = undefined;
      return refuse(CODES.limit, "the day is full");
    }
    if (taken !== "taken") return refuse(CODES.refused, "not paid");
    let went: "sent" | "refused" | "unknown" | undefined;
    try {
      went = await inTurn(store, chain.nonce, async (nonce, stay) => {
        if (!(await stay())) return { went: false, value: "refused" as const };
        const sent = await chain.send({ to, value, data: "0x", gas: TRANSFER_GAS, nonce, ...fees }).catch(() => "unknown" as const);
        return { went: sent === "sent", value: sent };
      }, undefined, () => now() - began < TURN_BY_MS);
    } catch {
      went = undefined;
    }
    if (went === "sent") {
      log(`sponsor: top-up for a ${what} sent, ${room.gwei} gwei at most`);
      return answer({ value: `0x${value.toString(16)}`, atLeast: `0x${target.toString(16)}` });
    }
    if (went === "unknown") {
      log("sponsor: a top-up may have been sent");
      return plain(502);
    }
    await giveBack(store, room).catch(() => undefined);
    return refuse(CODES.closed, "the network did not take it");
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
    if (body.method === "ahand_topUp") return topUp(request, body.params, { refuse, answer });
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
