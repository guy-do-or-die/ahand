/**
 * The copy people keep: the whole app as one file, `ahand.html`, written beside the build it was
 * made with (vite.copy.config.ts, the fourth build). Its code, styles, fonts and pictures are
 * inside it, so it opens from any folder of any address, or from disk, and it moves money with no
 * site of ours: thank, send back, take out.
 *
 * It is the app's own page, built again with three differences:
 *
 * - everything is inlined, and the files the site serves from its root (public/) are written in
 *   as data: addresses, so the page asks its own address for nothing;
 * - its Content-Security-Policy, in a `<meta>` tag since no server of ours sends its headers, lets
 *   the one inline script run by its sha256 and no other, takes fonts from the page itself, and
 *   lets the page connect to any https address and to this machine (csp.ts `COPY_CONNECT`): a
 *   copy reads the network at an address its person may type (src/config/own-rpc.ts);
 * - it carries `<meta name="ahand-copy">`, by which the app knows it is a copy: its router then
 *   carries the screen in the page's query (src/router.ts), since the page's path is the file's.
 *
 * Logging in by email is not in it: Privy lets its window work only at the addresses its
 * dashboard lists, and a file a person keeps is at none of them. A wallet in the browser is.
 *
 * The site's build.json names the file's sha256 under `copy`: one number, checked with
 * `sha256sum ahand.html`.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { appCsp, type CspSources } from "./csp.ts";
import { COPY_FILE } from "./keep/logic.ts";

export { COPY_FILE };
/** The mark in a copy's page (src/config/own-rpc.ts reads it). */
export const COPY_MARK = '<meta name="ahand-copy" content="1" />';

/** What the site's build.json says of its copy. */
export interface CopyRecord {
  /** The file's path beside the build. */
  file: string;
  bytes: number;
  /** sha256 of the file. */
  sha256: string;
}

const REFERRER = /<meta name="referrer"[^>]*>/;
const TYPES: Record<string, string> = { svg: "image/svg+xml", png: "image/png", ico: "image/x-icon", webp: "image/webp", webmanifest: "application/manifest+json" };

/** What makes the site an app of the Home Screen (index.html): a file is none, and it would carry the icon twice. */
const HOME_SCREEN = /\n?[ \t]*<!--[^>]*Home Screen[^>]*-->|\n?[ \t]*<link rel="(?:manifest|apple-touch-icon)"[^>]*>/g;

/** The sha256 sources of a page's inline scripts, as a policy writes them. */
function inlineScriptSources(html: string): string[] {
  const sources: string[] = [];
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\bsrc\s*=/i.test(match[1]!)) throw new Error("pack: the copy's page loads a script from an address");
    if (match[2] !== "") sources.push(`'sha256-${createHash("sha256").update(match[2]!, "utf8").digest("base64")}'`);
  }
  return sources;
}

/** The policy of a copy's page: the app's, with its inline scripts by hash, fonts from the page itself and any network address a person may type. */
export function copyCsp(sources: Pick<CspSources, "rpcUrls" | "relays" | "bundler" | "names" | "lists">, html: string): string {
  const inline = inlineScriptSources(html);
  if (inline.length === 0) throw new Error("pack: the copy's page carries no code");
  // The bundler and the index of names stay named as on every other page (the stand's server and the view server name it too).
  return appCsp({ rpcUrls: sources.rpcUrls, relays: sources.relays, ...(sources.bundler ? { bundler: sources.bundler } : {}), ...(sources.names ? { names: sources.names } : {}), ...(sources.lists ? { lists: sources.lists } : {}), copy: true }, "meta")
    .replace("script-src 'self'", ["script-src 'self'", ...inline].join(" "))
    .replace("font-src 'self'", "font-src 'self' data:");
}

/**
 * The page the one-file build made, as the copy carries it: the site's root files written in, then
 * the copy's policy and its mark, placed before any code. `rootFiles` are the files the site
 * serves from its root (public/), by name.
 */
export function copyPage(html: string, sources: Pick<CspSources, "rpcUrls" | "relays">, rootFiles: Record<string, Uint8Array> = {}): string {
  if (html.includes('name="ahand-copy"')) throw new Error("pack: this page is already a copy's");
  if (/http-equiv="Content-Security-Policy"/i.test(html)) throw new Error("pack: the page already carries a policy");
  if (!REFERRER.test(html)) throw new Error("pack: the page has no referrer meta tag to place the policy after");

  let page = html.replace(HOME_SCREEN, "");
  for (const [name, bytes] of Object.entries(rootFiles)) {
    const type = TYPES[name.slice(name.lastIndexOf(".") + 1)];
    if (!type) throw new Error(`pack: ${name} is a kind of file the copy cannot carry inside itself`);
    const inside = `data:${type};base64,${Buffer.from(bytes).toString("base64")}`;
    // The file's address as the app writes it: a quoted "/name", whole.
    page = page.replaceAll(new RegExp(`(["'\`])/${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=\\1)`, "g"), (_all, quote: string) => `${quote}${inside}`);
  }
  // Nothing of the page may be left at an address: one file is all there is. Tags are looked for
  // outside the code (a library's own text may spell one out), a built file's address anywhere.
  const tags = page.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "");
  const asked = /<link\b[^>]*\brel="(?:stylesheet|modulepreload)"[^>]*>/i.exec(tags) ?? /["'`]\/assets\/[^"'`]{0,80}/.exec(page);
  if (asked) throw new Error(`pack: the copy's page still asks an address for a file (${asked[0].slice(0, 120)})`);

  const policy = copyCsp(sources, page).replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const head = `<meta http-equiv="Content-Security-Policy" content="${policy}" />\n    ${COPY_MARK}`;
  const placed = page.replace(REFERRER, (found) => `${found}\n    ${head}`);
  if (placed.indexOf("http-equiv=") > placed.search(/<script\b/i)) throw new Error("pack: the page's code stands before its policy");
  return placed;
}

/** The copy beside a finished build, as the build's record names it. */
export function copyRecordOf(dist: string): CopyRecord {
  const file = join(resolve(dist), COPY_FILE);
  if (!existsSync(file)) throw new Error(`pack: the build made no ${COPY_FILE} in ${resolve(dist)}`);
  const bytes = readFileSync(file);
  if (!bytes.includes(COPY_MARK)) throw new Error(`pack: ${file} is not a copy's page`);
  return { file: COPY_FILE, bytes: statSync(file).size, sha256: createHash("sha256").update(bytes).digest("hex") };
}
