import { isAddressEqual, type Address, type Hex } from "viem";

import type { SponsorChain } from "./chain.ts";
import type { WhoAsks } from "./login.ts";
import { paidFor, readOp } from "./rules.ts";
import { dayOf, giveBack, hadBefore, inTurn, markOf, spentOn, take, type Command, type Room } from "./store.ts";

/**
 * The sponsor server as one web-standard handler (docs/sponsor.md). It speaks the part of a bundler's
 * JSON-RPC the app already speaks (ERC-7769), so an operation sent here is followed like any other:
 *
 *   GET  /api/sponsor   {"open": true} while there is something left of the day to pay with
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
  now?: () => number;
  log?: (line: string) => void;
}

const HEADERS = { "cache-control": "no-store" };
const plain = (status: number, more: Record<string, string> = {}) => new Response(null, { status, headers: { ...HEADERS, ...more } });

/** JSON-RPC's codes, and ERC-7769's for an operation a bundler does not take. */
const CODES = { parse: -32700, request: -32600, method: -32601, params: -32602, refused: -32500, limit: -32505, closed: -32000 } as const;

/** What a day has to have left for the server to say it is open: about one raise. */
const ONE_GWEI = 4_000;
/** How long the answer to "is it open" is kept in this function. */
const OPEN_KEPT_MS = 10_000;

export function sponsorFunction(config: SponsorConfig): (request: Request) => Promise<Response> {
  const { core, entryPoint, paying, whoAsks, dayGwei, now = Date.now, log = () => undefined } = config;
  let opened: { at: number; open: boolean } | undefined;

  const isOpen = async (): Promise<boolean> => {
    if (!paying) return false;
    if (opened && now() - opened.at < OPEN_KEPT_MS) return opened.open;
    let open = false;
    try {
      const [spent, { held }] = await Promise.all([spentOn(paying.store, dayOf(now())), paying.chain.price(0n, "0x")]);
      open = spent + ONE_GWEI <= dayGwei && held >= BigInt(ONE_GWEI) * 1_000_000_000n;
    } catch {
      // Not known: the app then pays as it does anywhere else.
    }
    opened = { at: now(), open };
    return open;
  };

  return async (request) => {
    if (new URL(request.url).pathname !== SPONSOR_PATH) return plain(404);
    if (request.method === "GET") return Response.json({ open: await isOpen() }, { headers: HEADERS });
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

    let person: string | undefined;
    let room: Room;
    let tx: { data: Hex; gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint };
    let authorization;
    const opHash = chain.hashOf(op);
    try {
      const token = /^Bearer ([\w.-]+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
      person = token ? await whoAsks(token) : undefined;
      if (!person) return refuse(CODES.refused, "nobody is logged in");
      // Sent already, perhaps in a block by now: the checks below would call it refused, and it is not.
      if (await hadBefore(store, now(), opHash)) return answer(opHash);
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
      if (held < most) {
        log("sponsor: the account has too little left");
        return refuse(CODES.closed, "nothing is left to pay with");
      }
      tx = { ...tried, ...fees };
      const day = dayOf(now());
      room = { day, person: markOf(secret, day, "person", person), address: markOf(secret, day, "address", op.sender.toLowerCase()), opHash, gwei: Number((most + 999_999_999n) / 1_000_000_000n) };
    } catch (error) {
      log(`sponsor: a check failed, ${error instanceof Error ? error.name : "unknown"}`);
      return refuse(CODES.closed, "the checks could not be made");
    }

    let taken: Awaited<ReturnType<typeof take>>;
    try {
      taken = await take(store, room, dayGwei);
    } catch {
      // The store may have written it before the answer was lost: the room is gone at worst, and nothing was sent.
      return refuse(CODES.closed, "the day's count could not be read");
    }
    if (taken === "person") return refuse(CODES.limit, "this person's day is full");
    if (taken === "day") {
      opened = undefined;
      return refuse(CODES.limit, "the day is full");
    }
    // The same operation at the same moment: the other request is sending it.
    if (taken === "again") return answer(opHash);

    let went: "sent" | "refused" | "unknown" | undefined;
    try {
      went = await inTurn(store, chain.nonce, async (nonce) => {
        const value = await chain.send({ ...tx, nonce, ...(authorization ? { authorization } : {}) }).catch(() => "unknown" as const);
        return { went: value !== "refused", value };
      });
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
