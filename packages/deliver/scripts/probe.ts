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
 *    filter that names nobody must bring nothing. Never against a public relay: a relay that takes
 *    the note publishes it.
 *
 * Prints each step's time in ms (publish and read, as RECOMMENDED_RELAYS records them) and exits 1
 * when the relay cannot carry delivery or short links.
 */
import { fetchBlob, fetchWrap, newBlobSigner, newChatKey, nostrTransport, sealBlob, storeBlobs, unwrapEnvelope, wrapEnvelope } from "../src/index.ts";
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
const sign = newBlobSigner();
const rcpt = newChatKey().secret;
const text = `/84532/1?d=${crypto.randomUUID()}#${crypto.randomUUID()}`;
const [stored, storeMs] = await time(() => storeBlobs([url], [sealBlob({ sign, rcpt }, text)], { need: 1, timeoutMs: 8000 }));
say(`blob stored and read back by id: ${stored.ok ? "yes" : "no"}, ${storeMs} ms`);
if (!stored.ok) failures.push("the blob was not stored");
const read = await fetchBlob([url], rcpt, { timeoutMs: 8000 });
say(`blob read by #p: ${read === text ? "yes" : "no"}`);
if (read !== text) failures.push("the blob was not given back to its #p filter");

// 3. What aHand's own relay refuses.
const own = process.argv.includes("--own");
const note = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000), tags: [], content: "probe" }, generateSecretKey());
const [noteAnswer] = own ? await nostrTransport([url], { timeoutMs: 8000 }).publish(note) : [undefined];
if (noteAnswer) {
  say(`a kind 1 note: ${noteAnswer.ok ? "taken" : `refused (${noteAnswer.reason})`}`);
  if (noteAnswer.ok) failures.push("aHand's own relay took a kind 1 note");
}
/** What a filter that names nobody brings: the events stored, and one published while it listens. A relay may close it or say nothing, but it hands over no event. */
async function given(filter: Record<string, unknown>): Promise<string> {
  return new Promise((resolve) => {
    const ws = new WebSocket(url!);
    let events = 0;
    let said = "no answer";
    const end = (text: string) => {
      ws.close();
      resolve(text);
    };
    const timer = setTimeout(() => end(said), 8000);
    ws.onopen = () => ws.send(JSON.stringify(["REQ", "probe", filter]));
    ws.onmessage = async (m) => {
      const msg = JSON.parse(String(m.data)) as unknown[];
      if (msg[1] !== "probe") return;
      if (msg[0] === "EVENT") events++;
      if (msg[0] === "CLOSED") said = `closed (${String(msg[2])})`;
      if (msg[0] !== "EOSE" && msg[0] !== "CLOSED") return;
      if (msg[0] === "EOSE") {
        said = "answered with nothing";
        const live = wrapEnvelope(newChatKey().pub, { v: 1, kind: "note", hand: { chainId: 84532, core: "0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7", handId: "1" }, text: crypto.randomUUID(), replyTo: sender.pub }, sender.secret, Math.floor(Date.now() / 1000));
        await nostrTransport([url!], { timeoutMs: 5000 }).publish(live.wrap);
        await new Promise((done) => setTimeout(done, 1000));
      }
      clearTimeout(timer);
      end(events > 0 ? `gave ${events} events` : said);
    };
    ws.onerror = () => end("connection failed");
  });
}
if (own) {
  for (const [name, filter] of Object.entries({ "a kind alone": { kinds: [1059] }, "a kind and a time": { kinds: [1059], since: 1 }, "nothing at all": { limit: 100 } })) {
    const answer = await given(filter);
    say(`a filter of ${name}: ${answer}`);
    if (answer.startsWith("gave") || answer === "no answer" || answer === "connection failed") failures.push(`aHand's own relay, asked for ${name}: ${answer}`);
  }
}

say(failures.length === 0 ? `OK: publish ${publishMs} ms, read ${readMs} ms` : `FAILED:\n- ${failures.join("\n- ")}`);
process.exit(failures.length === 0 ? 0 : 1);
