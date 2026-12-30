import "fake-indexeddb/auto";

import { plugin } from "bun";
import { afterAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { newChatKey, publicKeyOf, type OutboxEntry } from "@ahand/deliver";

/** Run by send.test.ts in a process of its own: a process opens the tab's outbox once, and this one's goes to its own relay. */

/** A relay that takes the event and says nothing until it is let: a first try lasts until its answer or the time limit. */
let took: (() => void) | undefined;
const relay = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch: (request, server) => (server.upgrade(request) ? undefined : new Response("a relay", { status: 400 })),
  websocket: {
    message(ws, data) {
      const [type, event] = JSON.parse(String(data));
      if (type === "EVENT") took = () => ws.send(JSON.stringify(["OK", event.id, true, ""]));
    },
  },
});
const example = JSON.stringify({ ...JSON.parse(readFileSync(join(import.meta.dir, "../../config/config.example.json"), "utf8")), relays: [`ws://127.0.0.1:${relay.port}`] });
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});
afterAll(() => void relay.stop(true));

test("the details are on the device before the answer leaves, while its first try still runs", async () => {
  const { all, configureDb, outboxStore } = await import("../../store/db");
  const { giverOutbox } = await import("./deliver");
  const { sendAnswer } = await import("./send");
  configureDb({ name: `ahand-send-${process.pid}` });
  const hand = { chainId: 31337, core: "0x62b211df8cee1b1b30e2bc0e265dd22238c78251" as const, handId: "7" };
  const giver = "0x00000000000000000000000000000000000b0b01";
  const reply = "0x00000000000000000000000000000000000a11ce";
  let done = false;
  const sending = sendAnswer(newChatKey().pub, { v: 1, kind: "give", hand, giveLink: "https://ahand.test/#g", text: "I know a flat" }, `0x${"ab".repeat(32)}`, { giver, reply, hook: "I know a flat", gist: "Ask for Rosa, 555 0100" }).then((entry) => {
    done = true;
    return entry;
  });
  for (let i = 0; i < 100 && !took; i++) await Bun.sleep(20);
  expect(took).toBeDefined(); // the relay holds the answer; a page closed now loses whatever is not written down
  expect(done).toBe(false);

  const [key] = await outboxStore().keys();
  const { chatKey } = (await outboxStore<OutboxEntry>().get(key!))!;
  expect(await all("held")).toEqual([{ id: publicKeyOf(chatKey!).toLowerCase(), hand, giveLink: "https://ahand.test/#g", giver, reply, hook: "I know a flat", gist: "Ask for Rosa, 555 0100", at: expect.any(Number) }]);

  took!();
  expect((await sending).chatKey).toBe(chatKey!);
  (await giverOutbox()).close();
}, 20_000);

test("a record is this tab's from the moment it is written, though the store is read meanwhile, and a late read brings no older one back", async () => {
  const { configureDb, get } = await import("../../store/db");
  const { allHeld, heldOf, keepHeld, letGoHeld, onHeldGone } = await import("./signed-reply");
  configureDb({ name: `ahand-held-${process.pid}` });
  const { tellCopies } = await import("../../store/copies");
  const record = { id: `0x${"5e".repeat(32)}`, hand: { chainId: 31337, core: "0x62b211df8cee1b1b30e2bc0e265dd22238c78251", handId: "7" }, giveLink: "https://ahand.test/#g", giver: "0x00000000000000000000000000000000000b0b01" as const, gist: "Ask for Rosa", at: 1 };
  // The store is read again while the first write still goes, then while a later one does.
  const first = keepHeld(record);
  tellCopies();
  expect(await heldOf(record.id)).toEqual(record);
  await first;
  tellCopies();
  const second = keepHeld({ ...record, sent: 2 });
  expect((await allHeld()).find(({ id }) => id === record.id)?.sent).toBe(2);
  await second;
  expect((await get("held", record.id))?.sent).toBe(2);

  let gone = 0;
  const stop = onHeldGone(record.id, () => gone++);
  letGoHeld(record.id);
  stop();
  expect(gone).toBe(1);
  // What comes after it is let go of writes nothing back.
  const { remove } = await import("../../store/db");
  await remove("held", record.id);
  tellCopies();
  expect(await heldOf(record.id)).toBeUndefined();
});
