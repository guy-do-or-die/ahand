/**
 * The node of an aHand community on Bitsocial (README.md): it keeps the community, takes a public
 * Hand's post signed by its raiser at `POST /relay`, lets in only a post whose link opens a live
 * public Hand with the same words, and closes the post when Core says the Hand is over. It signs no
 * Hand's post itself. Its settings are the app's own configuration file of the site it serves.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import PKC from "@pkcprotocol/pkc-js";

import { bsoResolver, handsOf, type Checked } from "./check.ts";
import { domainOf, keeperDoor, pagesOf, publicDoor, type Relayed } from "./http.ts";
import { Bucket, remembered } from "./limits.ts";
import { teller } from "./tell.ts";
import { boardOf, handAt, keepSaid, placeKey, saidOf, threadOf, whyHolds, whyNotSaid, whySaid, type DownPlace, type Talk } from "./talk.ts";
import { watcher, type Post } from "./watch.ts";

const DATA = process.env.DATA ?? "/data";
const PORT = Number(process.env.PORT ?? 18500);
const app = JSON.parse(readFileSync(process.env.SETTINGS ?? "/app/settings.json", "utf8"));
const list = app.lists?.find((one: { kind: string }) => one.kind === "bitsocial");
if (!list) throw new Error("the site's configuration names no Bitsocial list");
const test = app.chain.id !== 8453;

const log = (event: string, fields: Record<string, unknown> = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), event, ...fields }));
const said = (error: unknown) => String((error as Error)?.message ?? error).slice(0, 300);

/* ── what the node keeps: the community's database and key are pkc-js's, in pkc/communities ── */
interface State extends Talk {
  community?: string;
  botKey?: string;
  paused?: boolean;
}
const STATE = join(DATA, "node-state.json");
mkdirSync(DATA, { recursive: true });
const state: State = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : { posts: {} };
const save = () => {
  // Whole or not at all: a stop in the middle of a write must not cost the moderator's key.
  writeFileSync(`${STATE}.new`, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  renameSync(`${STATE}.new`, STATE);
};

/* ── the check, asked at most twice a second over time and once for the same post ── */
const hands = handsOf({ site: app.site, ...(test ? { also: domainOf(app.site) } : {}), rpcs: app.chain.rpcUrls, chainId: app.chain.id, core: app.cores.canonical, relays: app.relays, tokens: app.tokens, ...(app.signals?.address ? { signals: app.signals.address } : {}) });
const budget = new Bucket(60, 500);
const check = remembered((post: { link: string; title: string; content: string }): Promise<Checked> => (budget.take() ? hands.check(post) : Promise.resolve({ ok: false, reason: "busy" })), 20_000, (checked) => checked.ok || !["busy", "chain-unreachable"].includes(checked.reason));
const taking = new Set<string>();

const NOT_WORDS = { vote: true, commentModeration: true, communityEdit: true };
type Request = { challengeRequestMessage: { comment?: { link?: string; title?: string; content?: string; author?: { wallets?: Record<string, { address: string }> } }; commentEdit?: Record<string, unknown> } };

const publicHand = () => ({
  type: "ahand/public-hand",
  description: "A post must link a live public Hand on aHand and carry the Hand's own words.",
  optionInputs: [],
  async getChallenge({ challengeRequestMessage: { comment } }: Request) {
    const no = (reason: string) => ({ success: false, error: `aHand: ${reason}` });
    if (state.paused) return no("paused");
    const checked = await check({ link: comment?.link ?? "", title: comment?.title ?? "", content: comment?.content ?? "" });
    if (!checked.ok) return no(checked.reason);
    const wallets = Object.values(comment?.author?.wallets ?? {}).map(({ address }) => String(address).toLowerCase());
    if (wallets.length > 0 && !wallets.includes(checked.raiser.toLowerCase())) return no("wallet-not-raiser");
    if (state.posts[checked.key] || taking.has(checked.key)) return no("already-posted");
    taking.add(checked.key);
    setTimeout(() => taking.delete(checked.key), 120_000);
    return { success: true, comment: { ahand: { key: checked.key, handId: checked.handId, expiry: checked.expiry, address: checked.address } }, commentUpdate: { flairs: [{ text: "open" }] } };
  },
});
/** Comments from other clients come with nobody's address to count by, so all of them share one limit. The door counts its own. */
const strangers = new Bucket(30, 20_000);
const fromDoor = new Set<string>();
/** The door's comments whose words were proven the why of a 👎: pkc-js asks the challenge again of each. */
const provenAtDoor = new Set<string>();
/** The places of the 👎 whose why is on its way into the community (`placeKey`): a copy sent meanwhile is the same why again. */
const whysGoing = new Set<string>();
const words = () => ({
  type: "ahand/comment",
  description: "A comment is words alone, under an open Hand. An answer for the reward goes privately through the Hand's link.",
  optionInputs: [],
  async getChallenge({ challengeRequestMessage: { comment } }: Request) {
    const said = comment as (Record<string, unknown> & { signature?: { signature?: string } }) | undefined;
    const signature = said?.signature?.signature ?? "";
    const reason = whyNotSaid(state, said, provenAtDoor.has(signature)) ?? (fromDoor.has(signature) || strangers.take() ? undefined : "too-many");
    return reason ? { success: false, error: `aHand: ${reason}` } : { success: true };
  },
});
/** An author may take their words back. Changing them after others answered is what this refuses. */
const takeBack = () => ({
  type: "ahand/take-back",
  description: "A post or a comment can be deleted by its author, not rewritten.",
  optionInputs: [],
  async getChallenge({ challengeRequestMessage: { commentEdit } }: Request) {
    const changes = Object.keys(commentEdit ?? {}).filter((field) => ["content", "flairs", "spoiler", "nsfw"].includes(field));
    return commentEdit?.deleted === true && changes.length === 0 ? { success: true } : { success: false, error: "aHand: delete it and write again" };
  },
});

/* ── the community ── */
const pkc = await PKC({
  kuboRpcClientsOptions: [process.env.KUBO_API ?? "http://127.0.0.1:5001/api/v0"],
  // OFFLINE=1: no trackers and no gateways, for a run that must not touch the network.
  ...(process.env.OFFLINE === "1" ? { httpRoutersOptions: [], ipfsGatewayUrls: [] } : {}),
  dataPath: join(DATA, "pkc"),
  resolveAuthorNames: false,
  nameResolvers: [bsoResolver(process.env.ETH_RPC ?? "https://ethereum-rpc.publicnode.com")],
  challenges: { "ahand-public-hand": publicHand, "ahand-comment": words, "ahand-take-back": takeBack },
});
pkc.on("error", (error: unknown) => log("pkc-error", { message: said(error) }));
const bot = await pkc.createSigner(state.botKey ? { type: "ed25519", privateKey: state.botKey } : undefined);
state.botKey = bot.privateKey;

const about = {
  title: test ? "aHand: open Hands (test)" : "aHand: open Hands",
  description: `Open asks with a reward on aHand${test ? ", on a test network with test money" : ""}. Each post links a live public Hand. The node checks it against the contract and closes the post when the Hand is over. Ask and discuss in the comments, everyone sees them. An answer for the reward goes through the Hand's link.${list.report ? ` Report a post: ${list.report}` : ""}`,
};
const community = await pkc.createCommunity(state.community ? { address: state.community } : about);
state.community = community.address;
// Kept before the question below: a new community asked about twice is the same one.
save();
const publicKey: string = community.publicKey ?? community.signer?.address ?? community.address;
// A community with a name answers by it, and takes only a post signed with it.
const name: string | undefined = community.address === publicKey ? undefined : community.address;
if (publicKey !== list.community || name !== list.name) {
  // Started with another folder's data, or with none: the site's posts are signed for a community this node does not hold.
  const message = `this node holds the community ${publicKey} (${name ?? "no name"}), the site's configuration names ${list.community} (${list.name ?? "no name"})`;
  if (process.env.NEW_COMMUNITY !== "1") throw new Error(`${message}. NEW_COMMUNITY=1 starts it all the same`);
  log("other-community", { message });
}
await community.edit({
  ...about,
  roles: { [bot.address]: { role: "moderator" } },
  settings: {
    // The card of a Hand's page, by its og:image.
    fetchThumbnailUrls: true,
    challenges: [
      { name: "ahand-public-hand", exclude: [{ publicationType: { reply: true, commentEdit: true, ...NOT_WORDS } }] },
      { name: "ahand-comment", exclude: [{ publicationType: { post: true, commentEdit: true, ...NOT_WORDS } }] },
      { name: "ahand-take-back", exclude: [{ publicationType: { post: true, reply: true, ...NOT_WORDS } }] },
    ],
  },
});
save();
community.on("error", (error: unknown) => log("community-error", { message: said(error) }));

/** What authors asked to delete and is not settled yet, by the exchange's own id. */
const deleting = new Map<string, string>();
community.on("challengerequest", ({ challengeRequestId, commentEdit }: { challengeRequestId: Uint8Array; commentEdit?: { commentCid: string } }) => {
  if (!commentEdit) return;
  if (deleting.size >= 1_000) deleting.delete(deleting.keys().next().value!);
  deleting.set(String(challengeRequestId), commentEdit.commentCid);
});

// Everything let in, by whichever way it came, is written down here: from the app or from any other client.
const tell = teller({ fetch, pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), log });
type Taken = { challengeRequestId: Uint8Array; challengeSuccess: boolean; comment?: Record<string, unknown> & { link?: string; postCid?: string; parentCid?: string; ahand?: { key: string; handId: string; expiry: number; address: string } }; commentUpdate?: { cid?: string } };
community.on("challengeverification", (answer: Taken) => {
  const deleted = deleting.get(String(answer.challengeRequestId));
  deleting.delete(String(answer.challengeRequestId));
  if (!answer.challengeSuccess) return;
  if (deleted) {
    const said = saidOf(state, deleted);
    const post = Object.values(state.posts).find(({ cid }) => cid === deleted);
    if (said) said.gone = true;
    if (post) post.state = "removed";
    save();
    log("deleted", { cid: deleted });
    return;
  }
  const [hand, cid] = [answer.comment?.ahand, answer.commentUpdate?.cid];
  if (!cid) return;
  if (answer.comment?.parentCid) {
    keepSaid(state, cid, answer.comment);
    save();
    log("said", { cid });
    const under = Object.entries(state.posts).find(([, post]) => post.cid === answer.comment?.postCid);
    if (under)
      void tell(under[1].link, under[0], cid, () => {
        const said = saidOf(state, cid);
        return said !== undefined && !said.gone && !said.raiser;
      });
    return;
  }
  if (!hand) return;
  state.posts[hand.key] = { handId: hand.handId, cid, link: answer.comment?.link ?? "", address: hand.address, state: "open", expiry: hand.expiry };
  taking.delete(hand.key);
  watch.added(hand.key);
  save();
  log("listed", { handId: hand.handId, cid });
});

type Verified = { challengeSuccess: boolean; reason?: string; challengeErrors?: Record<string, string>; commentUpdate?: { cid?: string } };
type Publication = { on(event: string, listen: (value: never) => void): void; publish(): Promise<void>; stop?(): Promise<void> };
function verified(publication: Publication): Promise<Verified> {
  return new Promise<Verified>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("the community did not answer in 60 s")), 60_000);
    const done = (end: () => void) => {
      clearTimeout(timer);
      end();
    };
    publication.on("challengeverification", ((answer: Verified) => done(() => resolve(answer))) as never);
    publication.on("error", ((error: unknown) => log("publication-error", { message: said(error) })) as never);
    publication.publish().catch((error: unknown) => done(() => reject(error)));
  }).finally(() => publication.stop?.().catch(() => undefined));
}
const whyNot = (answer: Verified) => String(Object.values(answer.challengeErrors ?? {})[0] ?? answer.reason ?? "refused").slice(0, 200);

/** What the app's signed post is made of (packages/sdk/src/bitsocial.ts); anything else in the request is dropped. */
const FIELDS = ["communityPublicKey", "communityName", "protocolVersion", "timestamp", "title", "content", "link", "postCid", "parentCid", "author", "signature"];

async function say(publication: Record<string, unknown>, raiser?: string, down?: DownPlace): Promise<Relayed> {
  const signature = String((publication.signature as { signature?: string } | undefined)?.signature ?? "");
  // A 👎's why is proven by its own receipt before anything else is asked of it.
  const hand = handAt(state, publication.postCid);
  const proven = down !== undefined && hand !== undefined && whyHolds(await hands.down(down.tx, down.log).catch(() => undefined), hand, publication.content);
  const why = publication.parentCid === publication.postCid ? whyNotSaid(state, publication, proven) ?? (proven && whySaid(state, publication.postCid, down, whysGoing) ? "why-said" : undefined) : "not-a-comment";
  if (why) return { ok: false, reason: why };
  // Nothing is awaited between the check and this: a copy that comes while this one goes is refused.
  const going = proven ? placeKey(down) : undefined;
  if (going) whysGoing.add(going);
  fromDoor.add(signature);
  if (proven) provenAtDoor.add(signature);
  try {
    const relayed = await publish(publication);
    const said = relayed.ok ? saidOf(state, relayed.cid) : undefined;
    if (said && (raiser || proven)) {
      if (raiser) said.raiser = raiser;
      if (proven) said.down = down;
      save();
    }
    return relayed;
  } finally {
    fromDoor.delete(signature);
    provenAtDoor.delete(signature);
    if (going) whysGoing.delete(going);
  }
}

async function publish(publication: Record<string, unknown>): Promise<Relayed> {
  let post: Publication;
  try {
    post = await pkc.createComment(Object.fromEntries(FIELDS.filter((field) => field in publication).map((field) => [field, publication[field]])));
  } catch {
    // pkc-js refuses a publication whose shape is not a post's.
    return { ok: false, reason: "not-a-post" };
  }
  let answer: Verified;
  try {
    answer = await verified(post);
  } catch (error) {
    // Checked by pkc-js before anything is sent: changed after it was signed, or with an account that did not sign for this author.
    if (/signature|wallet/i.test(`${(error as { code?: string }).code} ${said(error)}`)) return { ok: false, reason: "bad-signature" };
    throw error;
  }
  const cid = answer.commentUpdate?.cid;
  return answer.challengeSuccess && cid ? { ok: true, cid } : { ok: false, reason: whyNot(answer) };
}

async function moderate(cid: string, commentModeration: Record<string, unknown>): Promise<boolean> {
  try {
    const answer = await verified(await pkc.createCommentModeration({ signer: bot, communityAddress: community.address, commentCid: cid, commentModeration }));
    if (!answer.challengeSuccess) log("moderation-refused", { cid, reason: whyNot(answer) });
    return answer.challengeSuccess;
  } catch (error) {
    log("moderation-error", { cid, message: said(error) });
    return false;
  }
}

/* ── Core ── */
const FLAIR: Record<string, string> = { thanked: "thanked", refunded: "refunded", expired: "time's up" };
const watch = watcher(
  hands,
  state,
  async (post: Post, now) => {
    const ok = await moderate(post.cid, { locked: true, flairs: [{ text: FLAIR[now.state] ?? now.state }], reason: `Core: ${now.state} at block ${now.block}` });
    log("closed", { handId: post.handId, state: now.state, ok });
    return ok;
  },
  save,
);
let readAt = Date.now();
const round = () =>
  watch.round().then(
    () => (readAt = Date.now()),
    (error) => log("watch-error", { message: said(error) }),
  );

/* ── the keeper's commands (keeper.ts) ── */
const postOf = (which: string | undefined) => {
  const found = Object.values(state.posts).find((post) => post.handId === which || post.cid === which);
  if (!found) throw new Error("no post of that Hand's number or CID");
  return found;
};
async function keep(command: string, which: string | undefined): Promise<unknown> {
  switch (command) {
    case "posts":
      return Object.values(state.posts);
    case "pause":
    case "resume":
      state.paused = command === "pause";
      save();
      log(command);
      return { paused: state.paused };
    case "quiet":
    case "talk":
      state.quiet = command === "quiet";
      save();
      log(command);
      return { quiet: state.quiet };
    case "comments":
      return state.comments?.[postOf(which).cid] ?? [];
    case "remove":
    case "purge":
    case "restore": {
      const said = saidOf(state, which);
      if (said) {
        const ok = await moderate(said.id, command === "purge" ? { purged: true } : { removed: command === "remove" });
        if (ok && command === "restore") delete said.gone;
        else if (ok) said.gone = true;
        save();
        log(command, { cid: said.id, ok });
        return { ok, cid: said.id };
      }
      const post = postOf(which);
      const ok = await moderate(post.cid, command === "purge" ? { purged: true } : { removed: command === "remove" });
      if (ok) {
        // A Hand taken out stays written down, so it cannot be posted again. One put back is read again.
        post.state = command === "restore" ? "open" : "removed";
        if (command === "restore") for (const [key, one] of Object.entries(state.posts)) if (one === post) watch.added(key);
        save();
      }
      log(command, { handId: post.handId, ok });
      return { ok, handId: post.handId, cid: post.cid };
    }
    default:
      throw new Error("posts, comments <hand>, remove <hand or comment>, restore <…>, purge <…>, pause, resume, quiet, talk");
  }
}

// Posts taken before the board was kept have no address yet. One that cannot be read now is tried at the next start.
const addresses = Promise.all(
  Object.values(state.posts)
    .filter((post) => post.state === "open" && !post.address)
    .map(async (post) => (post.address = await hands.addressOf(post.link))),
).then(save, (error) => log("address-error", { message: said(error) }));

await community.start();
await Promise.all([round(), addresses]);
setInterval(round, 4_000);
publicDoor({
  from: pagesOf(app.site, test),
  community: publicKey,
  paused: () => state.paused === true,
  check,
  publish,
  say,
  board: (is) => boardOf(state, is),
  thread: (hand) => threadOf(state, hand),
  // Not well once Core has not been read for two minutes: posts would stay open past their Hands.
  health: () => ({ ok: Date.now() - readAt < 120_000, community: publicKey, paused: state.paused === true, block: state.lastBlock ?? null, updatedAt: community.updatedAt ?? null }),
  log,
}).listen(PORT, "127.0.0.1", () => log("started", { community: community.address, publicKey, site: app.site, port: PORT }));
const SOCKET = join(DATA, "keeper.sock");
rmSync(SOCKET, { force: true });
keeperDoor(keep).listen(SOCKET, () => chmodSync(SOCKET, 0o600));

const stop = async () => {
  await community.stop().catch(() => undefined);
  await pkc.destroy().catch(() => undefined);
  save();
  process.exit(0);
};
process.on("SIGTERM", stop);
process.on("SIGINT", stop);
