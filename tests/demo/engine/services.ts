/**
 * The site's own servers, for a scenario that needs them (`Scenario.site`): a stand serves pages
 * and nothing else, so a build on it has no notify server, no sponsor and no open list. Here the
 * servers' own code runs in the test process against the stand's chain and relay, and every
 * persona's browser gets the built app told of them: the same bundle with the settings a public
 * build has, under the policy the app itself writes for those settings (apps/web/csp.ts).
 *
 *   - "sponsor": apps/sponsor pays for Hands with no reward. Farcaster's token server is stood in
 *     for: it signs a token for the account the client signed in, and the sponsor checks it as it
 *     checks Farcaster's. The network's fee is Base's, since anvil's own is a hundred times that.
 *   - "notify": apps/notify tells a person of what came. Farcaster's notification address is stood
 *     in for, and the notification comes up on the persona's phone (farcaster-host.ts).
 *   - "list": infra/bitsocial-node's door and checks over a community kept in memory, with no
 *     peer-to-peer network behind it.
 *   - "handy": for a picture of the conversation (atlas.ts): Handy's server is another repository's and
 *     asks a model, so the answer is one written here.
 */
import { createHash, createSign, generateKeyPairSync } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";

import type { BrowserContext, Request as PageRequest, Route } from "@playwright/test";
import { readHandComment, signHandComment } from "@ahand/sdk";
import { numberToHex, type Address } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { chainPaid } from "../../../apps/notify/src/chain";
import { notifyFunction } from "../../../apps/notify/src/notify";
import { viemChain } from "../../../apps/sponsor/src/chain";
import { DAY_ETH } from "../../../apps/sponsor/src/config";
import { farcasterLogin, QUICK_AUTH } from "../../../apps/sponsor/src/login";
import { sponsorFunction } from "../../../apps/sponsor/src/sponsor";
import { memoryStore } from "../../../apps/sponsor/tests/store";
import { appCsp, cspMetaTag, cspSourcesOf } from "../../../apps/web/csp";
import { handsOf } from "../../../infra/bitsocial-node/check";
import { publicDoor, type Relayed } from "../../../infra/bitsocial-node/http";
import { boardOf, keepSaid, saidOf, threadOf, whyNotSaid, type Talk } from "../../../infra/bitsocial-node/talk";
import { watcher } from "../../../infra/bitsocial-node/watch";
import type { SiteServer } from "./scenario";

/** What a Farcaster client is told to show. */
export interface Rung {
  token: string;
  title: string;
  body: string;
  target: string;
}

/** The stand the servers run beside. */
export interface Place {
  site: string;
  relay: string;
  rpcUrl: string;
  chainId: number;
  core: Address;
  /** The configuration the stand's app was built with. */
  config: Record<string, unknown>;
}

/** What Handy says in a picture, in the page's language. */
const HANDY_SAYS = {
  en: "A hand is a request with a link. You write what you need and send the link to someone who may know. They answer, or pass it on. When an answer helps, you thank it, and the reward goes to whoever helped and to those who passed the link on.",
  ru: "Рука — это просьба со ссылкой. Вы пишете, что нужно, и отправляете ссылку тому, кто может знать. Человек отвечает или передаёт её дальше. Когда ответ помог, вы благодарите за него, и награда уходит помощнику и тем, кто передал ссылку.",
};

type Handler = (request: Request) => Promise<Response>;

/** Base's fee, about what it was in December 2026: what the sponsor counts with and the client's wallet pays. */
export const FEE = { maxFeePerGas: 6_000_000n, maxPriorityFeePerGas: 1_000_000n } as const;
/** A community's public key by its shape; nobody has its private half, and nothing here is signed with it. */
const COMMUNITY = `12D3KooW${"Demo".repeat(11)}`;
const ZERO: Address = "0x0000000000000000000000000000000000000001";
const FIRST_SETTING = /"?notShown"?:\s*\[/;

const headersOf = (request: PageRequest) => {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers())) if (!name.startsWith(":")) headers.set(name, value);
  return headers;
};

/** Hands a page's request to a server's own function, and its answer to the page. */
async function through(route: Route, handler: Handler): Promise<void> {
  const request = route.request();
  const body = request.postData();
  const answer = await handler(new Request(request.url(), { method: request.method(), headers: headersOf(request), ...(body === null ? {} : { body }) }));
  const headers: Record<string, string> = {};
  answer.headers.forEach((value, name) => (headers[name] = value));
  await route.fulfill({ status: answer.status, headers, body: Buffer.from(await answer.arrayBuffer()) });
}

const base64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

export class SiteServers {
  private readonly site: string;
  private readonly settings: Record<string, unknown> = {};
  private readonly handlers = new Map<string, Handler>();
  private readonly tokens = generateKeyPairSync("rsa", { modulusLength: 2048 });
  private list: { server: Server; timer: ReturnType<typeof setInterval> } | undefined;
  private publish: ((publication: Record<string, unknown>) => Promise<Relayed>) | undefined;
  private say: ((publication: Record<string, unknown>, raiser?: string) => Promise<Relayed>) | undefined;
  /** What the sponsor put on addresses, in the order it did. */
  readonly paid: { to: Address; value: bigint }[] = [];
  /** What the notify server told clients. */
  readonly rung: Rung[] = [];

  constructor(
    private readonly place: Place,
    private readonly wanted: readonly (SiteServer | "handy")[],
    /** Shows a notification on the phone whose client gave that token; false when no phone here did. */
    private readonly ring: (note: Rung) => Promise<boolean> = async () => false,
  ) {
    this.site = new URL(place.site).origin;
  }

  async start(): Promise<void> {
    if (this.wanted.includes("sponsor")) await this.sponsor();
    if (this.wanted.includes("notify")) this.notify();
    if (this.wanted.includes("list")) await this.openList();
    if (this.wanted.includes("handy")) this.handy();
  }

  async stop(): Promise<void> {
    if (!this.list) return;
    clearInterval(this.list.timer);
    this.list.server.closeAllConnections();
    await new Promise<void>((done) => this.list!.server.close(() => done()));
    this.list = undefined;
  }

  private async rpc(method: string, params: unknown[]): Promise<void> {
    const answer = await fetch(this.place.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const { error } = (await answer.json()) as { error?: { message: string } };
    if (error) throw new Error(`${method}: ${error.message}`);
  }

  /** Puts a public Hand into the list by its whole link, as its raiser's page does. */
  async offer(post: { link: string; title: string; content?: string }): Promise<string> {
    const answer = await this.publish!({ ...post });
    if (!answer.ok) throw new Error(`the list did not take ${post.title}: ${answer.reason}`);
    return answer.cid;
  }

  /** Says something under a Hand of the list, as an author who has no account. */
  async comment(postCid: string, content: string): Promise<void> {
    const answer = await this.say!({ ...signHandComment(generatePrivateKey(), { communityPublicKey: COMMUNITY, postCid, content }) });
    if (!answer.ok) throw new Error(`the list did not take a comment: ${answer.reason}`);
  }

  private handy(): void {
    this.settings.handy = { origin: this.site };
    this.handlers.set("/api/handy/", async (request) => {
      const russian = /[а-я]/i.test(await request.text());
      return new Response(`CALM\n${HANDY_SAYS[russian ? "ru" : "en"]}`, { headers: { "content-type": "text/plain; charset=utf-8" } });
    });
  }

  private async sponsor(): Promise<void> {
    const { chainId, core, rpcUrl } = this.place;
    const account = privateKeyToAccount(generatePrivateKey());
    await this.rpc("anvil_setBalance", [account.address, "0xde0b6b3a7640000"]);
    // The stand's blocks are empty, so its base fee stays where it is put, below what everyone here pays.
    await this.rpc("anvil_setNextBlockBaseFeePerGas", ["0x4c4b40"]);
    const own = viemChain({ chainId, rpcUrls: [rpcUrl], core, entryPoint: ZERO, implementation: ZERO }, account);
    const chain: typeof own = {
      ...own,
      transferPrice: async () => ({ ...FEE, most: 21_000n * FEE.maxFeePerGas, l1: 0n }),
      send: async (tx) => {
        const sent = await own.send(tx);
        if (sent === "sent" && tx.to && tx.value) this.paid.push({ to: tx.to, value: tx.value });
        return sent;
      },
    };
    this.settings.sponsor = true;
    this.handlers.set(
      "/api/sponsor",
      sponsorFunction({
        core,
        entryPoint: ZERO,
        paying: { chain, store: memoryStore().command, secret: generatePrivateKey() },
        whoAsks: async () => undefined,
        whoFarcaster: farcasterLogin(new URL(this.site).host, this.tokens.publicKey as never),
        dayGwei: Math.floor(DAY_ETH * 1e9),
      }),
    );
  }

  /** Farcaster's Quick Auth server: a nonce, and a token for the account whose client signed it. */
  private async quickAuth(route: Route): Promise<void> {
    const request = route.request();
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    if (new URL(request.url()).pathname === "/nonce") return route.fulfill({ json: { nonce: createHash("sha256").update(generatePrivateKey()).digest("hex").slice(0, 16) }, headers: cors });
    const { message, domain } = request.postDataJSON() as { message: string; domain: string };
    const fid = Number(/farcaster:\/\/fid\/(\d+)/.exec(message)?.[1]);
    const now = Math.floor(Date.now() / 1000);
    const said = `${base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${base64url(JSON.stringify({ iss: QUICK_AUTH, sub: fid, aud: domain, iat: now, exp: now + 3_600 }))}`;
    const token = `${said}.${base64url(createSign("RSA-SHA256").update(said).sign(this.tokens.privateKey))}`;
    return route.fulfill({ json: { token }, headers: cors });
  }

  private notify(): void {
    const { chainId, core, rpcUrl, relay } = this.place;
    this.settings.notify = true;
    const tell = notifyFunction({
      relays: [relay],
      key: generatePrivateKey(),
      readPaid: chainPaid([rpcUrl], chainId, [core]),
      // The address a client gives for its notifications, as Farcaster's own answers it.
      fetch: (async (_url: unknown, init?: RequestInit) => {
        const { tokens, title, body, targetUrl } = JSON.parse(String(init?.body)) as { tokens: string[]; title: string; body: string; targetUrl: string };
        const taken: string[] = [];
        for (const token of tokens) {
          const note = { token, title, body, target: targetUrl };
          if (!(await this.ring(note))) continue;
          taken.push(token);
          this.rung.push(note);
        }
        return Response.json({ result: { successfulTokens: taken, invalidTokens: tokens.filter((token) => !taken.includes(token)), rateLimitedTokens: [] } });
      }) as typeof fetch,
    });
    this.handlers.set("/api/notify/", tell);
  }

  private async openList(): Promise<void> {
    const { chainId, core, rpcUrl, relay } = this.place;
    const tokens = (this.place.config.tokens as { address: Address; decimals: number }[] | undefined) ?? [];
    const hands = handsOf({ site: this.site, rpcs: [rpcUrl], chainId, core, relays: [relay], tokens });
    const talk: Talk = { posts: {} };
    const idOf = (publication: Record<string, unknown>) => `Qm${createHash("sha256").update(JSON.stringify(publication)).digest("hex").slice(0, 44)}`;
    this.publish = async (publication) => {
      const post = { link: String(publication.link), title: String(publication.title), content: String(publication.content ?? "") };
      const checked = await hands.check(post);
      if (!checked.ok) return { ok: false, reason: checked.reason };
      const cid = idOf(publication);
      talk.posts[checked.key] ??= { handId: checked.handId, cid, link: post.link, address: checked.address, state: "open", expiry: checked.expiry };
      return { ok: true, cid: talk.posts[checked.key]!.cid };
    };
    this.say = async (publication, raiser) => {
      const why = whyNotSaid(talk, publication);
      if (why) return { ok: false, reason: why };
      // The peer-to-peer network checks the author's signature; here the SDK's own reading does.
      if (!readHandComment(publication, { communityPublicKey: COMMUNITY, postCid: String(publication.postCid) })) return { ok: false, reason: "bad-signature" };
      const cid = idOf(publication);
      keepSaid(talk, cid, publication);
      if (raiser) saidOf(talk, cid)!.raiser = raiser;
      return { ok: true, cid };
    };
    const server = publicDoor({
      from: (origin) => origin === this.site,
      community: COMMUNITY,
      paused: () => false,
      check: hands.check,
      publish: this.publish,
      say: this.say,
      board: (state) => boardOf(talk, state),
      thread: (hand) => threadOf(talk, hand),
      health: () => ({ ok: true }),
      log: () => undefined,
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { round } = watcher(hands, talk, async () => true, () => undefined);
    this.list = { server, timer: setInterval(() => void round().catch(() => undefined), 1_000) };
    this.settings.lists = [{ kind: "bitsocial", node: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, community: COMMUNITY }];
  }

  /** Tells the built app in this browser of the servers, and answers for them. After the client's own routes (farcaster.ts `serve`), whose frame it takes over. */
  async serve(context: BrowserContext): Promise<void> {
    // A page answered from here reads the stand's chain on 127.0.0.1: Chromium asks for that (Local Network Access).
    await context.grantPermissions(["local-network-access"]).catch(() => undefined);
    const sources = cspSourcesOf({ ...this.place.config, ...this.settings });
    const settings = Object.entries(this.settings)
      .map(([name, value]) => `${JSON.stringify(name)}:${JSON.stringify(value)},`)
      .join("");
    await context.route(`${this.site}/**`, async (route) => {
      const request = route.request();
      const { pathname } = new URL(request.url());
      for (const [path, handler] of this.handlers) if (pathname === path || (path.endsWith("/") && pathname.startsWith(path))) return through(route, handler);
      const kind = request.resourceType();
      if ((kind !== "script" && kind !== "document") || pathname.startsWith("/__demo")) return route.fallback();
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      const text = await response.text();
      if (kind === "script") return route.fulfill({ response, body: text.replace(FIRST_SETTING, (found) => settings + found) });
      const headers = { ...response.headers() };
      // A persona's client is framed by the stand-in, which is not farcaster.xyz: that one directive goes.
      headers["content-security-policy"] = appCsp(sources).replace(/; frame-ancestors .*$/, request.frame().parentFrame() ? "" : "$&");
      delete headers["content-length"];
      return route.fulfill({ response, headers, body: text.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, () => cspMetaTag(sources)) });
    });
    if (!this.wanted.includes("sponsor")) return;
    await context.route(`${QUICK_AUTH}/**`, (route) => this.quickAuth(route));
    // The app counts with the price the network names: anvil's has a tip of a whole gwei, a thousand of Base's.
    const prices: Record<string, bigint> = { eth_gasPrice: FEE.maxFeePerGas, eth_maxPriorityFeePerGas: FEE.maxPriorityFeePerGas };
    await context.route(`${new URL(this.place.rpcUrl).origin}/**`, async (route) => {
      const asked = route.request().postData() ?? "";
      if (!Object.keys(prices).some((method) => asked.includes(method))) return route.fallback();
      const response = await route.fetch();
      const [calls, answers] = [JSON.parse(asked), await response.json()].map((one) => (Array.isArray(one) ? one : [one])) as [{ id: unknown; method: string }[], { id: unknown; result?: unknown }[]];
      const priceOf = new Map(calls.filter(({ method }) => method in prices).map(({ id, method }) => [id, numberToHex(prices[method]!)]));
      const said = answers.map((answer) => (priceOf.has(answer.id) ? { ...answer, result: priceOf.get(answer.id) } : answer));
      return route.fulfill({ response, json: asked.trimStart().startsWith("[") ? said : said[0] });
    });
  }
}

