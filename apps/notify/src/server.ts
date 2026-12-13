import { readFileSync } from "node:fs";

import { newChatKey } from "@ahand/deliver";

import { checkSettings, configOf } from "./config.ts";
import { notifyFunction } from "./notify.ts";

/**
 * The notify server on this machine, for a stand or a by-hand check:
 *
 *   NOTIFY_SETTINGS=notify.json PORT=8790 bun apps/notify/src/server.ts
 *
 * The settings file is what the deploy build writes beside the function (config.ts). Without
 * NOTIFY_KEY it makes a key of its own, and the watches written for it go silent when it stops.
 * It listens on 127.0.0.1 only.
 */
const file = process.env.NOTIFY_SETTINGS;
if (!file) throw new Error("NOTIFY_SETTINGS names the settings file");
const config = configOf(checkSettings(JSON.parse(readFileSync(file, "utf8"))), process.env, (line) => console.log(line));
if (!config.key) {
  config.key = newChatKey().secret;
  console.log("notify: no NOTIFY_KEY, so a key for this run alone");
}
const handle = notifyFunction(config);
const server = Bun.serve({ port: Number(process.env.PORT ?? 8790), hostname: "127.0.0.1", fetch: handle });
console.log(`notify: listening on http://127.0.0.1:${server.port}`);
