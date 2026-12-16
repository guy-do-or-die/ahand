import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { checkSettings, configOf } from "./config.ts";
import { notifyFunction } from "./notify.ts";

/**
 * The entry of the notify server bundled as one serverless function, for the site's host (Vercel).
 * The app's deploy build bundles this file and puts `notify.json` beside it: the public
 * configuration's relays, chain, RPC and trusted Cores (config.ts). The server's own key comes
 * from the host's environment (NOTIFY_KEY). The exported object is the web-standard handler: `{ fetch }`.
 */
const settings = checkSettings(JSON.parse(readFileSync(fileURLToPath(new URL("./notify.json", import.meta.url)), "utf8")));

/**
 * The host's waitUntil, read where @vercel/functions reads it: the context of the request being
 * answered, on a global symbol. Work handed to it keeps the function running after the answer, up
 * to its maxDuration (apps/web/deploy.ts). With no such context (node alone, a test) the work runs
 * on as long as the process does.
 */
const REQUEST_CONTEXT = Symbol.for("@vercel/request-context");
type RequestContext = { get?: () => { waitUntil?: (work: Promise<unknown>) => void } | undefined };
const later = (work: Promise<unknown>) => (globalThis as { [REQUEST_CONTEXT]?: RequestContext })[REQUEST_CONTEXT]?.get?.()?.waitUntil?.(work);

const handle = notifyFunction({ ...configOf(settings, process.env, (line) => console.log(line)), later });

export default { fetch: handle };
