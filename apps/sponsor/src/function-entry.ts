import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { checkSettings, configOf } from "./config.ts";
import { sponsorFunction } from "./sponsor.ts";

/**
 * The entry of the sponsor server bundled as one serverless function, for the site's host (Vercel).
 * The app's deploy build bundles this file and puts `sponsor.json` beside it (config.ts). The key and
 * the store come from the host's environment. The exported object is the web-standard handler: `{ fetch }`.
 */
const settings = checkSettings(JSON.parse(readFileSync(fileURLToPath(new URL("./sponsor.json", import.meta.url)), "utf8")));

export default { fetch: sponsorFunction(configOf(settings, process.env, (line) => console.log(line))) };
