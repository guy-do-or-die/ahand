import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolve } from "node:path";

import type { PublicClient } from "viem";

import { configFromEnv, type ViewConfig } from "./config.ts";
import { baseHeaders, cspFor, inlineScriptHashes } from "./headers.ts";
import { cardOf, withCard } from "./meta.ts";
import { codingFor, compress, compressible, fileCompressor, type Coding } from "./compress.ts";
import { cardCache, modelOf, shapeOf } from "./og.tsx";
import { GENERIC, SITE, inkOf, isTransient, readerFor, withoutMark, type Reader } from "./preview.ts";
import { cacheControlOf, fileIn, readDist, typeOf } from "./static.ts";
import { renderPool } from "./render-pool.ts";
import { LANGS, langOf, type Lang } from "./words.ts";

/**
 * The view server: the optional front of the site, and the one server that shows a Hand to
 * preview robots.
 *
 * It serves the built app's files, and for an address of a Hand it adds what a messenger's
 * preview robot reads: Open Graph and Twitter tags, and a 1200×630 card at /og/…png. It sees only
 * what stands before `#` (a browser never sends the link itself) and holds no key. Everything it
 * says about a Hand is read from the chain, and its title only after `d` matched the dataHash
 * Core keeps. Anything it cannot check gives the generic card, never an error page.
 *
 *   GET /healthz                                200 "ok"
 *   GET /<hand>[?d=…]                           index.html with the Hand's card; another chain and
 *                                               Core before the number as in an address
 *   GET /<card key>, GET /<open key>            the same, for a short link
 *   GET /og/<the Hand's path>.png[?d=…]         the card as a PNG; th=d for dark, ar=3x2 for 1200×800
 *   GET /og/generic.png, /og/site.png           the generic card, the site's card
 *   GET anything else                           the file when it exists, else index.html with the
 *                                               generic card on /h/ (a bare link's) and the site's
 *                                               card on every other page
 *
 * Cards are drawn by a small pool of worker threads (render-pool.ts), so a burst of cold cards
 * never holds up any other answer; beyond the pool's queue a card request gets the generic card
 * (no-store) or 503 at once. Text is sent in brotli or gzip when the request accepts it
 * (compress.ts). GET /index.html is the built file byte for byte; every app path that is not a
 * file (/, /raise, a Hand's address) carries the added tags: the Hand's, a bare link's generic card on
 * /h/, or the site's card.
 *
 * It logs one line at the start (the address and port it listens on), then one line per request:
 * method, path without the query, status. Nothing else.
 *
 *   VIEW_PORT=… VIEW_DIST=… VIEW_RPC=… VIEW_CHAIN=… VIEW_CORES=… VIEW_CANONICAL=… VIEW_SITE=… \
 *     bun apps/view/src/server.ts
 */

export interface ViewOptions {
  /** A client of the chain to read instead of one over VIEW_RPC (tests). */
  client?: PublicClient;
  /** Where the one line per request goes; stdout by default. */
  log?: (line: string) => void;
  /** How long one reading of a Hand answers for the same address (preview.ts; default 5 000 ms). */
  previewTtlMs?: number;
  /** Card renderers (worker threads) and how many cards may wait for one (default 2 and 16). */
  renderers?: number;
  renderQueue?: number;
}

const OG_PATH = /^\/og(\/.+)\.png$/;

const TEXT = "text/plain; charset=utf-8";

export function createView(config: ViewConfig, options: ViewOptions = {}): Server {
  const reader: Reader = readerFor(config, options.client, { ttlMs: options.previewTtlMs });
  const pool = renderPool({ workers: options.renderers, queue: options.renderQueue });
  const render = cardCache((model, shape) => pool.render(model, shape));
  const files = fileCompressor();
  const log = options.log ?? ((line: string) => console.log(line));
  const appCsp = cspFor(config);
  const https = config.site.startsWith("https:");

  // The generic card in each language and theme, drawn once at the start and never forgotten: it
  // is the answer when the renderers are all busy, so it must not need one.
  const generic = new Map<string, Uint8Array>();
  const genericKey = (lang: Lang, dark: boolean) => `${lang}${dark ? "d" : "l"}`;
  for (const lang of LANGS) {
    for (const dark of [false, true]) {
      pool.render(modelOf(GENERIC, lang, dark))?.then(
        (png) => generic.set(genericKey(lang, dark), png),
        () => undefined,
      );
    }
  }
  void files.warm(config.dist, typeOf);

  async function respond(req: IncomingMessage, res: ServerResponse): Promise<number> {
    const target = req.url ?? "/";
    const mark = target.indexOf("?");
    const pathname = mark < 0 ? target : target.slice(0, mark);
    const rawQuery = mark < 0 ? "" : target.slice(mark + 1);
    const query = new URLSearchParams(rawQuery);
    const head = req.method === "HEAD";
    const coding = codingFor(req.headers["accept-encoding"]);

    const send = (status: number, headers: Record<string, string>, body: string | Uint8Array, csp = appCsp) => {
      const bytes = typeof body === "string" ? Buffer.from(body, "utf8") : body;
      res.writeHead(status, { ...baseHeaders(csp, { https }), ...headers, "Content-Length": String(bytes.byteLength) });
      res.end(head ? undefined : bytes);
      return status;
    };

    /**
     * Text in the coding the request accepts. `compressed` gives the coded bytes (from memory for
     * a file of the build, made now for a page the server wrote). Vary names Accept-Encoding whenever
     * the answer could have been coded, so a shared cache keeps each form apart.
     */
    const sendText = async (
      status: number,
      headers: Record<string, string>,
      bytes: Uint8Array,
      csp: string,
      compressed: (coding: Coding) => Promise<Uint8Array>,
    ) => {
      const type = headers["Content-Type"] ?? "";
      if (!compressible(type, bytes.byteLength)) return send(status, headers, bytes, csp);
      const vary = [headers.Vary, "Accept-Encoding"].filter(Boolean).join(", ");
      if (!coding) return send(status, { ...headers, Vary: vary }, bytes, csp);
      return send(status, { ...headers, Vary: vary, "Content-Encoding": coding }, await compressed(coding), csp);
    };

    if (req.method !== "GET" && !head) {
      return send(405, { Allow: "GET, HEAD", "Content-Type": TEXT }, "only GET and HEAD\n");
    }
    if (!pathname.startsWith("/")) return send(400, { "Content-Type": TEXT }, "bad request\n");

    if (pathname === "/healthz") return send(200, { "Content-Type": TEXT, "Cache-Control": "no-store" }, "ok\n");

    const lang = langOf(query, req.headers["accept-language"]);
    const dark = query.get("th") === "d";

    const og = OG_PATH.exec(pathname);
    if (og) {
      const preview = og[1] === "/generic" ? GENERIC : og[1] === "/site" ? SITE : await reader.preview(og[1]!, rawQuery);
      const shape = shapeOf(query);
      // The generic card kept in memory is the 1200×630 one; a 3:2 one is drawn like any other.
      const ready = preview.kind === "generic" && shape === "og" ? generic.get(genericKey(lang, dark)) : undefined;
      const drawing = ready ? Promise.resolve(ready) : render(modelOf(preview, lang, dark), shape);
      if (drawing) {
        return send(200, {
          "Content-Type": "image/png",
          // The card follows the chain (a state, a reward that grew), so robots keep it only briefly.
          // A generic card that stands for a failed or late reading is not this Hand's: nobody keeps it.
          "Cache-Control": isTransient(preview) ? "no-store" : "public, max-age=300",
          Vary: "Accept-Language",
        }, await drawing);
      }
      // Every renderer is busy and the queue is full: answer at once rather than wait. The generic
      // card is true of every Hand, but it is not this one's, so nobody may keep it.
      const fallback = generic.get(genericKey(lang, dark));
      if (fallback) return send(200, { "Content-Type": "image/png", "Cache-Control": "no-store", Vary: "Accept-Language" }, fallback);
      return send(503, { "Content-Type": TEXT, "Cache-Control": "no-store", "Retry-After": "5" }, "busy drawing cards, try again shortly\n");
    }

    // A file of the build, exactly as built: /index.html too, so the bytes a visitor gets can be
    // hashed against build.json. Only the app's own paths (/, a Hand's address) get preview tags.
    const file = await fileIn(config.dist, pathname);
    if (file) {
      const bytes = await readDist(file);
      const type = typeOf(file);
      let csp = appCsp;
      if (type.startsWith("text/html")) {
        // exit.html and the copy people keep (ahand.html) are whole in one file and take any RPC their reader types.
        const own = file === resolve(config.dist, "exit.html") || file === resolve(config.dist, "ahand.html");
        csp = cspFor(config, { inline: inlineScriptHashes(bytes.toString("utf8")), anyRpc: own });
      }
      const headers = { "Content-Type": type, "Cache-Control": cacheControlOf(pathname) };
      return sendText(200, headers, bytes, csp, (c) => files.compressed(file, bytes, c));
    }

    const index = await fileIn(config.dist, "/index.html");
    if (!index) return send(404, { "Content-Type": TEXT, "Cache-Control": "no-store" }, "the app is not built here\n");
    const html = (await readDist(index)).toString("utf8");
    // The scripts allowed are the built file's, hashed before any tag is written into it: were
    // escaping ever to slip, a script written in would not be among them.
    const csp = cspFor(config, { inline: inlineScriptHashes(html) });
    const asked = withoutMark(pathname, rawQuery);
    const preview = await reader.preview(asked.pathname, asked.rawQuery);
    const page = Buffer.from(withCard(html, cardOf(preview, config.site, lang, inkOf(preview, dark), asked.pathname)), "utf8");
    return sendText(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
      Vary: "Accept-Language",
    }, page, csp, (c) => compress(page, c, "fast"));
  }

  const server = createServer((req, res) => {
    const pathname = (req.url ?? "/").split("?")[0];
    respond(req, res)
      .catch(() => {
        // Nothing about the failure is written: it could carry what the address held.
        if (!res.headersSent) {
          res.writeHead(500, { ...baseHeaders(appCsp, { https }), "Content-Type": TEXT });
          res.end("something went wrong\n");
        } else res.end();
        return 500;
      })
      .then((status) => log(`${req.method} ${pathname} ${status}`));
  });
  server.on("close", () => void pool.close());
  return server;
}

/** Starts the view server from the environment; VIEW_HOST (default 127.0.0.1) is where it listens. */
export function main(env = process.env): Server {
  const config = configFromEnv(env);
  const server = createView(config);
  const host = env.VIEW_HOST?.trim() || "127.0.0.1";
  server.listen(config.port, host, () => {
    // No folder is named: the line says where to reach the server, not where it lives.
    console.log(`view on http://${host.includes(":") ? `[${host}]` : host}:${config.port}`);
  });
  const stop = () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  return server;
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    // A wrong setting: its one sentence, naming the variable, and nothing more.
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
