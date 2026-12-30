/**
 * The stand's plain file server: what serves a slot's built app when
 * the view server is off. Existing files are served as they are (`/exit.html`, `/build.json`, `/assets/…`);
 * every other path gets `index.html`, so `/31337/1` opens the Hand view. A missing path whose last
 * part has a file extension (`/assets/gone.js`) is a 404, not the index: a browser must never run
 * an HTML page as a script or a style.
 *
 * Every answer carries the app's CSP (with the configuration's RPC and relay URLs in
 * `connect-src`), `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`,
 * `Cross-Origin-Opener-Policy: same-origin` and the Permissions-Policy the view server sends. It logs
 * method, path without the query, and status; nothing else.
 *
 * Two additions to the CSP, the same as the view server's (apps/view/src/headers.ts), for the build's pages
 * that carry their code inline (exit.html is one self-contained file): an HTML answer's
 * `script-src` also names the sha256 of each inline script of that very file, so exactly the
 * shipped code runs and nothing injected does; and exit.html, which takes any RPC address its
 * reader types, may connect to any https address and to this machine.
 *
 * With a configuration that logs in through Privy (`privy`), the app's pages also name Privy's
 * sources (apps/web/csp.ts PRIVY_CSP), as the build's own meta tag and face do: two policies both
 * apply, so a header without them would keep Privy's window from loading. exit.html never gets them.
 *
 * With a configuration that keeps the site in the browser (`keep`), the app's pages say
 * `worker-src 'self'`, as their meta tag does, so the page may register /sw.js. exit.html never does.
 *
 *   bun infra/stand/static.ts --dir <folder> --port <port> [--config <app config.json>] [--host 127.0.0.1]
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";

import { PRIVY_CSP, QUICK_AUTH_CSP } from "../../apps/web/csp.ts";

/** The sha256 sources of the inline scripts of an HTML file, as CSP writes them. */
export function inlineScriptHashes(html: string): string[] {
  const hashes: string[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(match[1]!)) continue;
    const body = match[2]!;
    if (body === "") continue;
    hashes.push(`'sha256-${createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
  return hashes;
}

/** The extra sources a served page may need: its own inline scripts, and any RPC (exit.html). */
export interface PageSources {
  inline?: readonly string[];
  anyRpc?: boolean;
  /** The app logs in through Privy: its sources, except on a page that takes any RPC (exit.html). */
  privy?: boolean;
  /** aHand pays the gas of Hands with no reward: its pages may ask Farcaster's token server; exit.html never. */
  sponsor?: boolean;
  /** The app keeps itself in the browser: its pages may register the site's own worker; exit.html never. */
  keep?: boolean;
  /** The app is told by Web Push: its pages may register the site's own push worker; exit.html never. */
  push?: boolean;
}

/**
 * The app's policy, word for word; `connect` are the RPC and relay URLs of the configuration.
 * `page` adds the two exceptions described at the top of this file.
 */
export function contentSecurityPolicy(connect: readonly string[], page: PageSources = {}): string {
  for (const source of connect) {
    if (!/^(https?|wss?):\/\/[A-Za-z0-9.\-:[\]]+\/?$/.test(source)) throw new Error(`not a source for connect-src: ${source}`);
  }
  const privy = page.privy === true && !page.anyRpc;
  const connectSources = [...connect, ...(page.sponsor === true && !page.anyRpc ? [QUICK_AUTH_CSP] : []), ...(privy ? PRIVY_CSP.connect : [])];
  if (page.anyRpc) connectSources.push("https:", "http://127.0.0.1:*", "http://localhost:*");
  return [
    "default-src 'self'",
    ["script-src 'self'", ...(page.inline ?? [])].join(" "),
    "style-src 'self' 'unsafe-inline'",
    ["img-src 'self' data:", ...(privy ? PRIVY_CSP.img : [])].join(" "),
    page.anyRpc ? "font-src 'self' data:" : "font-src 'self'",
    ["connect-src 'self'", ...new Set(connectSources)].join(" "),
    ...(privy ? [`frame-src ${PRIVY_CSP.frame.join(" ")}`, `child-src ${PRIVY_CSP.frame.join(" ")}`] : []),
    `worker-src ${(page.keep === true || page.push === true) && !page.anyRpc ? "'self'" : "'none'"}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    // Farcaster's web client may frame the app (a mini app); a page that takes any RPC, nobody.
    `frame-ancestors ${page.anyRpc ? "'none'" : "https://farcaster.xyz"}`,
  ].join("; ");
}

export function securityHeaders(connect: readonly string[], page: PageSources = {}): Record<string, string> {
  return {
    "Content-Security-Policy": contentSecurityPolicy(connect, page),
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  };
}

/** The RPC and relay URLs of an app configuration (apps/web/src/config/schema.ts), its bundler's origin when it pays gas in USDC, its index of names and the nodes of its open lists. */
export function connectSourcesOf(config: { chain: { rpcUrls: string[] }; relays: string[]; gas?: { bundler: string } | null; names?: { resolver: string } | null; lists?: { node: string }[] | null }): string[] {
  return [
    ...config.chain.rpcUrls,
    ...config.relays,
    ...(config.gas?.bundler ? [new URL(config.gas.bundler).origin] : []),
    ...(config.names?.resolver ? [new URL(config.names.resolver).origin] : []),
    ...(config.lists ?? []).map((list) => new URL(list.node).origin),
  ].map((url) => url.replace(/\/$/, ""));
}

export type Resolution = { file: string; fallback: boolean } | { status: 400 | 404 };

/**
 * Where a request path leads inside `root`: an existing file, the index (fallback), a 404 for a
 * missing file with an extension, or a 400 for a path that does not decode or would leave `root`.
 * Symbolic links are not followed.
 */
export function resolvePath(root: string, pathname: string): Resolution {
  const base = resolve(root);
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return { status: 400 };
  }
  if (decoded.includes("\0") || decoded.includes("\\")) return { status: 400 };
  const parts = decoded.split("/").filter((part) => part !== "" && part !== ".");
  if (parts.includes("..")) return { status: 400 };

  const index = { file: join(base, "index.html"), fallback: false };
  if (parts.length === 0) return index;
  const file = join(base, ...parts);
  if (file !== base && !file.startsWith(base + sep)) return { status: 400 };

  if (existsSync(file)) {
    const stat = lstatSync(file);
    if (stat.isFile()) return { file, fallback: false };
  }
  if (extname(parts[parts.length - 1]!) !== "") return { status: 404 };
  return { file: index.file, fallback: true };
}

export interface StaticOptions {
  dir: string;
  port: number;
  hostname?: string;
  /** RPC and relay URLs for connect-src. */
  connect?: readonly string[];
  /** The app logs in through Privy (its configuration has `privy`). */
  privy?: boolean;
  /** aHand pays the gas of Hands with no reward (its configuration has `sponsor`). */
  sponsor?: boolean;
  /** The app keeps itself in the browser (its configuration has `keep`). */
  keep?: boolean;
  /** The app is told by Web Push (its configuration has `notify`). */
  push?: boolean;
  log?: (line: string) => void;
}

/** Starts the server; `stop()` on the result frees the port. */
export function startStatic(options: StaticOptions) {
  const headers = securityHeaders(options.connect ?? [], { privy: options.privy, sponsor: options.sponsor, keep: options.keep, push: options.push });
  const log = options.log ?? ((line: string) => console.log(line));
  const answer = (method: string, path: string, status: number, body: BodyInit | null, extra: Record<string, string> = {}) => {
    log(`${method} ${path} ${status}`);
    return new Response(body, { status, headers: { ...headers, ...extra } });
  };

  return Bun.serve({
    port: options.port,
    hostname: options.hostname ?? "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url);
      const method = request.method;
      if (method !== "GET" && method !== "HEAD") return answer(method, url.pathname, 405, "Method not allowed\n", { Allow: "GET, HEAD", "Content-Type": "text/plain; charset=utf-8" });

      const found = resolvePath(options.dir, url.pathname);
      if ("status" in found) {
        const text = found.status === 404 ? "Not found\n" : "Bad request\n";
        return answer(method, url.pathname, found.status, method === "HEAD" ? null : text, { "Content-Type": "text/plain; charset=utf-8" });
      }
      if (!existsSync(found.file)) return answer(method, url.pathname, 404, method === "HEAD" ? null : "No build here yet\n", { "Content-Type": "text/plain; charset=utf-8" });

      const file = Bun.file(found.file);
      const html = found.file.endsWith(".html");
      const page: Record<string, string> = {};
      if (html) {
        const inline = inlineScriptHashes(readFileSync(found.file, "utf8"));
        // exit.html and the copy people keep (ahand.html): each whole in one file, each takes any RPC its reader types.
        const anyRpc = !found.fallback && (found.file === resolve(options.dir, "exit.html") || found.file === resolve(options.dir, "ahand.html"));
        if (inline.length > 0 || anyRpc) page["Content-Security-Policy"] = contentSecurityPolicy(options.connect ?? [], { inline, anyRpc, privy: options.privy, sponsor: options.sponsor, keep: options.keep, push: options.push });
      }
      const cache = url.pathname.startsWith("/assets/") && !found.fallback ? "public, max-age=31536000, immutable" : "no-cache";
      const type = file.type || "application/octet-stream";
      return answer(method, url.pathname, 200, method === "HEAD" ? null : file, {
        "Content-Type": html ? "text/html; charset=utf-8" : type,
        "Content-Length": String(file.size),
        "Cache-Control": cache,
        ...page,
      });
    },
  });
}

function flag(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(name);
  if (at < 0) return undefined;
  const value = argv[at + 1];
  if (value === undefined || value.startsWith("--")) throw new Error(`${name} needs a value`);
  return value;
}

if (import.meta.main) {
  try {
    const argv = process.argv.slice(2);
    const dir = flag(argv, "--dir");
    const port = Number(flag(argv, "--port"));
    if (!dir || !Number.isInteger(port) || port <= 0 || port > 65535) {
      throw new Error("usage: bun infra/stand/static.ts --dir <folder> --port <port> [--config <config.json>] [--host 127.0.0.1]");
    }
    const configPath = flag(argv, "--config");
    const config = configPath ? JSON.parse(readFileSync(configPath, "utf8")) : undefined;
    const connect = config ? connectSourcesOf(config) : [];
    const server = startStatic({ dir: resolve(dir), port, hostname: flag(argv, "--host"), connect, privy: Boolean(config?.privy), sponsor: config?.sponsor === true, keep: config?.keep === true, push: config?.notify === true });
    console.log(`static: serving ${resolve(dir)} on http://${server.hostname}:${server.port} (all paths to index.html)`);
    const stop = () => {
      server.stop(true);
      process.exit(0);
    };
    process.on("SIGTERM", stop);
    process.on("SIGINT", stop);
  } catch (error) {
    console.error(`static: ${(error as Error).message}`);
    process.exit(1);
  }
}
