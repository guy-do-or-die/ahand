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
const handle = notifyFunction(configOf(settings, process.env, (line) => console.log(line)));

export default { fetch: handle };
