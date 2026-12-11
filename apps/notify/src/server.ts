import { readFileSync } from "node:fs";

import { checkSettings, configOf } from "./config.ts";
import { notifyFunction } from "./notify.ts";
import { memoryStore } from "./store.ts";

/**
 * The notify server on this machine, for a stand or a by-hand check:
 *
 *   NOTIFY_SETTINGS=notify.json PORT=8790 bun apps/notify/src/server.ts
 *
 * The settings file is what the deploy build writes beside the function (config.ts). With the
 * store's variables set it uses that store, otherwise one in memory, lost when it stops.
 * It listens on 127.0.0.1 only.
 */
const file = process.env.NOTIFY_SETTINGS;
if (!file) throw new Error("NOTIFY_SETTINGS names the settings file");
const config = configOf(checkSettings(JSON.parse(readFileSync(file, "utf8"))), process.env, (line) => console.log(line));
if (!config.store) {
  config.store = memoryStore();
  console.log("notify: the store is this process's memory");
}
const handle = notifyFunction(config);
const server = Bun.serve({ port: Number(process.env.PORT ?? 8790), hostname: "127.0.0.1", fetch: handle });
console.log(`notify: listening on http://127.0.0.1:${server.port}`);
