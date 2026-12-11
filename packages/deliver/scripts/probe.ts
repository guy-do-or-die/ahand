/**
 * Probes one relay with what aHand writes and reads, before it enters the recommended list
 * (packages/deliver/src/relays.ts) and after any change to it:
 *
 *   bun packages/deliver/scripts/probe.ts wss://relay.ahand.in --own
 *
 * 1. a gift wrap (kind 1059) back-dated 47 hours to a fresh key: published, then read back on new
 *    connections by its id (the notify server's read) and by `#p` (a listener's), and opened;
 * 2. a short link's blob: stored (the store reads it back by id itself), then read by author and
 *    `#p` and opened;
 * 3. with `--own` only, for aHand's own relay (infra/own-relay/config.toml): a kind 1 note and a
 *    filter of a kind alone must both be refused. Never against a public relay: a relay that takes
 *    the note publishes it.
 *
 * Prints each step's time in ms (publish and read, as RECOMMENDED_RELAYS records them) and exits 1
 * when the relay cannot carry delivery or short links.
 */
import { fetchBlob, fetchWrap, newBlobAuthor, newChatKey, nostrTransport, sealBlob, storeBlobs, unwrapEnvelope, wrapEnvelope } from "../src/index.ts";
import { finalizeEvent, generateSecretKey } from "nostr-tools/pure";

const url = process.argv[2];
if (!url || !/^wss?:\/\//.test(url)) {
  console.error("usage: bun packages/deliver/scripts/probe.ts wss://relay.example");
  process.exit(2);
}

const failures: string[] = [];
const say = (line: string) => console.log(line);
const time = async <T>(what: () => Promise<T>): Promise<[T, number]> => {
  const started = performance.now();
  const value = await what();
  return [value, Math.round(performance.now() - started)];
};

// 1. A gift wrap, as delivery sends it.
const inbox = newChatKey();
const sender = newChatKey();
const { wrap, id } = wrapEnvelope(inbox.pub, { v: 1, kind: "note", hand: { chainId: 84532, core: "0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7", handId: "1" }, text: crypto.randomUUID(), replyTo: sender.pub }, sender.secret, Math.floor(Date.now() / 1000));
const [answers, publishMs] = await time(() => nostrTransport([url], { timeoutMs: 8000 }).publish(wrap));
const answer = answers[0]!;
say(`wrap published: ${answer.ok ? "ok" : `refused (${answer.reason})`}, ${publishMs} ms`);
if (!answer.ok) failures.push(`the wrap was refused: ${answer.reason}`);
const [byId, readMs] = await time(() => fetchWrap([url], wrap.id, inbox.pub, { timeoutMs: 8000 }));
say(`wrap read by id: ${byId ? "found" : "missing"}, ${readMs} ms`);
if (!byId) failures.push("the wrap was not given back by its id");
const heard = await new Promise<string | undefined>((resolve) => {
  const timer = setTimeout(() => {
    stop();
    resolve(undefined);
  }, 10_000);
  const stop = nostrTransport([url], { timeoutMs: 8000 }).listen(inbox.secret, (_envelope, _from, meta) => {
    clearTimeout(timer);
    stop();
    resolve(meta.id);
  });
});
say(`wrap read by #p and opened: ${heard === id ? "yes" : "no"}`);
if (heard !== id) failures.push("the wrap was not given back to a listener's #p filter");
if (byId) {
  try {
    unwrapEnvelope(byId, inbox.secret);
  } catch (error) {
    failures.push(`the copy given back does not open: ${(error as Error).message}`);
  }
}

// 2. A short link's blob.
const { sign, author } = newBlobAuthor();
const rcpt = newChatKey().secret;
const text = `/84532/1?d=${crypto.randomUUID()}#${crypto.randomUUID()}`;
const [stored, storeMs] = await time(() => storeBlobs([url], [sealBlob({ sign, rcpt }, text)], { need: 1, timeoutMs: 8000 }));
say(`blob stored and read back by id: ${stored.ok ? "yes" : "no"}, ${storeMs} ms`);
if (!stored.ok) failures.push("the blob was not stored");
const read = await fetchBlob([url], { author: `0x${Buffer.from(author).toString("hex")}`, rcpt }, { timeoutMs: 8000 });
say(`blob read by author and #p: ${read === text ? "yes" : "no"}`);
if (read !== text) failures.push("the blob was not given back to its author and #p filter");

// 3. What aHand's own relay refuses.
const own = process.argv.includes("--own");
const note = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: "probe" }, generateSecretKey());
const [noteAnswer] = own ? await nostrTransport([url], { timeoutMs: 8000 }).publish(note) : [undefined];
if (noteAnswer) {
  say(`a kind 1 note: ${noteAnswer.ok ? "taken" : `refused (${noteAnswer.reason})`}`);
  if (noteAnswer.ok) failures.push("aHand's own relay took a kind 1 note");
}
const kindOnly = !own ? "not asked" : await new Promise<string>((resolve) => {
  const ws = new WebSocket(url);
  const timer = setTimeout(() => {
    ws.close();
    resolve("no answer");
  }, 8000);
  ws.onopen = () => ws.send(JSON.stringify(["REQ", "probe", { kinds: [1059], limit: 1 }]));
  ws.onmessage = (m) => {
    const msg = JSON.parse(String(m.data)) as unknown[];
    if (msg[1] !== "probe") return;
    clearTimeout(timer);
    ws.close();
    resolve(msg[0] === "CLOSED" ? `refused (${String(msg[2])})` : `answered (${String(msg[0])})`);
  };
  ws.onerror = () => resolve("connection failed");
});
if (own) {
  say(`a filter of a kind alone: ${kindOnly}`);
  if (!kindOnly.startsWith("refused")) failures.push("aHand's own relay answered a filter of a kind alone");
}

say(failures.length === 0 ? `OK: publish ${publishMs} ms, read ${readMs} ms` : `FAILED:\n- ${failures.join("\n- ")}`);
process.exit(failures.length === 0 ? 0 : 1);
