import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { countFunction, type CountedBuild } from "./count.ts";
import { commandOf } from "./store.ts";

/**
 * The entry of the count server bundled as one serverless function, for the site's host (Vercel).
 * The app's deploy build bundles this file and puts `count.json` beside it: the build's commit and
 * the names of its scripts. The store comes from the host's environment (store.ts). The exported
 * object is the web-standard handler: `{ fetch }`.
 */
const own = JSON.parse(readFileSync(fileURLToPath(new URL("./count.json", import.meta.url)), "utf8")) as CountedBuild;

export default { fetch: countFunction({ ...own, store: commandOf(process.env) }) };
