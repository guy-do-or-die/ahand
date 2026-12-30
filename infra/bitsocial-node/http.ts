import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import type { Checked } from "./check.ts";
import { Bucket } from "./limits.ts";
import type { DownPlace, Listed, Thread } from "./talk.ts";

/** What became of a signed post handed to the community. */
export type Relayed = { ok: true; cid: string } | { ok: false; reason: string };

export interface Doors {
  /** Whether pages of this origin may post from a browser (`pagesOf`). */
  from(origin: string): boolean;
  /** The community's public key: a post signed for another one is refused before anything is read. */
  community: string;
  paused(): boolean;
  check(post: { link: string; title: string; content: string }): Promise<Checked>;
  publish(publication: Record<string, unknown>): Promise<Relayed>;
  /** Passes on a comment, with the raiser's mark when it came with one, and the 👎 its words are the why of. */
  say(publication: Record<string, unknown>, raiser?: string, down?: DownPlace): Promise<Relayed>;
  board(state: "open" | "thanked"): Listed[];
  thread(hand: string): Thread;
  health(): { ok: boolean } & Record<string, unknown>;
  log(event: string, fields?: Record<string, unknown>): void;
}

/** A Hand's words fit in far less: 160 and 1,000 characters, a link and a signature. */
export const MAX_BODY = 32 * 1024;
/** Posts handled at the same time. */
const AT_ONCE = 8;

/** The domain a test site stands under, as an address (`https://test.ahand.in`: `https://ahand.in`), or undefined when it has none. */
export function domainOf(site: string): string | undefined {
  const { protocol, host } = new URL(site);
  const domain = host.slice(host.indexOf(".") + 1);
  return protocol === "https:" && host.includes(".") && domain.includes(".") ? `https://${domain}` : undefined;
}

/**
 * Whose pages may post: the site's own, and for a test site its neighbours under the same domain too,
 * so a branch's preview (`https://<branch>.ahand.in`) can be tried whole. Whatever page it comes from,
 * the check asks the same of the post.
 */
export function pagesOf(site: string, test: boolean): (origin: string) => boolean {
  const domain = test ? domainOf(site)?.slice(8) : undefined;
  return (origin) => {
    if (origin === site) return true;
    if (!domain) return false;
    const name = origin.startsWith("https://") && origin.endsWith(`.${domain}`) ? origin.slice(8, -domain.length - 1) : "";
    return /^[a-z0-9-]+$/.test(name);
  };
}

class Answer extends Error {
  readonly status: number;
  constructor(status: number, reason: string) {
    super(reason);
    this.status = status;
  }
}

async function jsonOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) throw new Answer(415, "not-json");
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > MAX_BODY) throw new Answer(413, "too-large");
    parts.push(part);
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
    if (typeof value === "object" && value !== null && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Said below.
  }
  throw new Answer(400, "not-json");
}

function send(res: ServerResponse, status: number, body: unknown): void {
  // What is left of a body nobody reads is not waited for.
  if (status === 413) res.setHeader("connection", "close");
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}

/** Who asks, by the proxy in front (Caddy writes the address it saw last). Kept in memory for the limit alone, never logged. */
const askerOf = (req: IncomingMessage) => String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)!.trim() || (req.socket.remoteAddress ?? "");

/**
 * The public door: `POST /relay {publication}` takes a Hand's post, `POST /comment {publication, raiser?}`
 * a comment under one, `GET /hands` gives the open Hands and the thanked ones, `GET /comments?hand=<chain>/<core>/<number>` what is
 * said of a Hand, and `GET /health`. Nothing else. Twenty posts or comments at once from one address and
 * one more every ten seconds: a room behind one address can raise Hands together, a script cannot spend
 * the node's reads of the chain. Reading costs the node no chain, and is held to 120 at once, two a second.
 */
export function publicDoor(doors: Doors, limit = new Bucket(20, 10_000), reads = new Bucket(120, 500)): Server {
  let busy = 0;
  const server = createServer(async (req, res) => {
    try {
      res.setHeader("vary", "origin");
      if (req.headers.origin && doors.from(req.headers.origin)) res.setHeader("access-control-allow-origin", req.headers.origin);
      const [path, query] = (req.url ?? "").split("?");
      if (path === "/health" && req.method === "GET") {
        const health = doors.health();
        return send(res, health.ok ? 200 : 503, health);
      }
      if ((path === "/hands" || path === "/comments") && req.method === "GET") {
        if (!reads.take(askerOf(req))) throw new Answer(429, "too-many");
        return send(res, 200, path === "/hands" ? { hands: doors.board("open"), thanked: doors.board("thanked") } : doors.thread(new URLSearchParams(query).get("hand")?.toLowerCase() ?? ""));
      }
      if (path !== "/relay" && path !== "/comment") throw new Answer(404, "no-such-route");
      if (req.method === "OPTIONS") {
        res.writeHead(204, { "access-control-allow-methods": "POST", "access-control-allow-headers": "content-type", "access-control-max-age": "600" });
        return res.end();
      }
      if (req.method !== "POST") throw new Answer(405, "post-only");
      if (doors.paused()) throw new Answer(503, "paused");
      if (!limit.take(askerOf(req))) throw new Answer(429, "too-many");
      if (busy >= AT_ONCE) throw new Answer(503, "busy");
      busy++;
      try {
        const body = await jsonOf(req);
        const publication = body.publication as Record<string, unknown> | undefined;
        if (path === "/comment") {
          if (typeof publication?.content !== "string" || typeof publication.postCid !== "string") throw new Answer(400, "not-a-comment");
          if (publication.communityPublicKey !== doors.community) throw new Answer(422, "other-community");
          const down = body.down as { tx?: unknown; log?: unknown } | undefined;
          const place = typeof down?.tx === "string" && /^0x[0-9a-f]{64}$/.test(down.tx) && Number.isSafeInteger(down.log) && (down.log as number) >= 0 ? { tx: down.tx, log: down.log as number } : undefined;
          const said = await doors.say(publication, typeof body.raiser === "string" && /^0x[0-9a-f]{128}$/.test(body.raiser) ? body.raiser : undefined, place);
          doors.log("commented", { ok: said.ok, ...(said.ok ? {} : { reason: said.reason }) });
          return send(res, said.ok ? 201 : 422, said);
        }
        const { title, content = "", link, communityPublicKey } = publication ?? {};
        if (typeof title !== "string" || typeof content !== "string" || typeof link !== "string") throw new Answer(400, "not-a-post");
        if (communityPublicKey !== doors.community) throw new Answer(422, "other-community");
        const checked = await doors.check({ link, title, content });
        if (!checked.ok) {
          doors.log("refused", { reason: checked.reason });
          return send(res, checked.reason === "chain-unreachable" || checked.reason === "busy" ? 503 : 422, { ok: false, reason: checked.reason });
        }
        const relayed = await doors.publish(publication!);
        doors.log("relayed", { handId: checked.handId, ...relayed });
        return send(res, relayed.ok ? 201 : 422, relayed);
      } finally {
        busy--;
      }
    } catch (error) {
      if (error instanceof Answer) return send(res, error.status, { ok: false, reason: error.message });
      doors.log("door-error", { message: String((error as Error)?.message ?? error).slice(0, 300) });
      return send(res, 500, { ok: false, reason: "broken" });
    }
  });
  server.requestTimeout = 15_000;
  server.headersTimeout = 10_000;
  return server;
}

/** The keeper's door, on a socket file only this machine's keeper can open: one command, one answer. */
export function keeperDoor(run: (command: string, argument: string | undefined) => Promise<unknown>): Server {
  return createServer(async (req, res) => {
    try {
      const { command, argument } = await jsonOf(req);
      send(res, 200, await run(String(command), argument === undefined ? undefined : String(argument)));
    } catch (error) {
      send(res, 400, { error: String((error as Error)?.message ?? error) });
    }
  });
}
