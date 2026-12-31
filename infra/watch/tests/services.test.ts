/**
 * The service checks against stand-ins on this machine. Each stand-in is right in everything, and
 * every test breaks one thing in it: that check fails, and the others still hold.
 */
import { afterEach, describe, expect, test } from "bun:test";

import { usdcGasOf, usdcOf } from "@ahand/abi";
import type { PublicClient } from "viem";

import raw from "../../../apps/web/src/config/base-sepolia.json";
import { parseConfig } from "../../../apps/web/src/config/load.ts";
import type { AppConfig } from "../../../apps/web/src/config/schema.ts";
import { startRelay } from "../../relay/relay.ts";
import type { Found } from "../found.ts";
import { lookAtGas, lookAtPrivy, lookAtRelays, lookAtRpcs, lookAtSite } from "../services.ts";
import { emptyMemory, type Memory } from "../memory.ts";
import { clientOf, siteSettings } from "../settings.ts";
import { lookAtServices } from "../watch.ts";
import { HASTY, nodeWith, startTown } from "./town.ts";

const NOW = 1_800_000_000;
const COMMIT = "a".repeat(40);
const config = parseConfig(raw);
const failing = (found: Found[]) => found.filter((each) => each.holds === false).map((each) => each.check);
const unseen = (found: Found[]) => found.filter((each) => each.holds === undefined).map((each) => each.check);

const ends: (() => unknown)[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
});

/** A server whose answers are a table of paths; what is not in it is a 404. */
function serve(table: Record<string, () => Response | Promise<Response>>, asked: string[] = []) {
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const { pathname } = new URL(request.url);
      asked.push(pathname);
      return table[pathname]?.() ?? new Response("not here", { status: 404 });
    },
  });
  ends.push(() => server.stop(true));
  return `http://127.0.0.1:${server.port}`;
}

const sha256 = (bytes: string, as: "hex" | "base64" = "hex") => new Bun.CryptoHasher("sha256").update(bytes).digest(as);

/** A PNG's first bytes as far as its width and height. */
function png(width: number, height: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(64);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x89504e47);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe("the site", () => {
  const SCRIPT = "start()";
  const pages = { "index.html": "<p>aHand</p>", "exit.html": `<script>${SCRIPT}</script>`, "ahand.html": "<p>a copy</p>" };
  const policy = `script-src 'sha256-${sha256(SCRIPT, "base64")}'`;
  const build = {
    hash: "b".repeat(64),
    commit: COMMIT,
    dirty: false,
    files: Object.entries(pages).map(([path, text]) => ({ path, sha256: sha256(text) })),
    copy: { file: "ahand.html", sha256: sha256(pages["ahand.html"]) },
  };
  const table = (change: Record<string, () => Response> = {}): Record<string, () => Response> => ({
    "/build.json": () => Response.json(build),
    "/": () => new Response(pages["index.html"]),
    "/exit.html": () => new Response(pages["exit.html"]),
    "/ahand.html": () => new Response(pages["ahand.html"]),
    "/29": () => new Response('<meta property="og:image" content="https://elsewhere.example/og/84532/29.png?l=en&amp;v=1" />'),
    "/og/84532/29.png": () => new Response(png(1200, 630)),
    "/api/notify/ready": () => Response.json({ ok: true, key: `0x${"c".repeat(64)}` }),
    ...change,
  });
  const look = async (change?: Record<string, () => Response>, options: { kept?: { hash: string; at: number }; hand?: number; vercelJson?: () => string | undefined; sponsor?: boolean } = {}) => {
    const asked: string[] = [];
    const site = serve(table(change), asked);
    const { hand = 29, kept, vercelJson = () => policy, sponsor = false } = options;
    const result = await lookAtSite({ ...config, site, sponsor }, { commit: COMMIT, vercelJson }, { now: NOW, hand, kept, patience: HASTY });
    return { ...result, asked };
  };

  test("a site that is as it should be, in seven requests, and five while the big files are known", async () => {
    const { found, kept, asked } = await look();
    expect(found.map((each) => [each.check, each.holds])).toEqual([
      ["site-seen", true],
      ["site-commit", true],
      ["site-files", true],
      ["site-card", true],
      ["site-notify", true],
    ]);
    expect(asked).toHaveLength(7);
    expect(kept).toEqual({ hash: build.hash, at: NOW });
    expect((await look(undefined, { kept: { hash: build.hash, at: NOW - 60 } })).asked).toHaveLength(5);
    // A day later, or with another build, they are fetched again.
    expect((await look(undefined, { kept: { hash: build.hash, at: NOW - 25 * 3_600 } })).asked).toHaveLength(7);
    expect((await look(undefined, { kept: { hash: "other", at: NOW } })).asked).toHaveLength(7);
  });

  const json = (value: unknown) => () => Response.json(value);
  const broken: [string, Record<string, () => Response>, string[]][] = [
    ["another commit than main's", { "/build.json": json({ ...build, commit: "d".repeat(40) }) }, ["site-commit"]],
    ["a build with changes beside its commit", { "/build.json": json({ ...build, dirty: true }) }, ["site-commit"]],
    ["no build.json: nothing to hold the files to either", { "/build.json": () => new Response("", { status: 500 }) }, ["site-commit", "site-files"]],
    ["another first page", { "/": () => new Response("<p>else</p>") }, ["site-files"]],
    ["no exit page", { "/exit.html": () => new Response("", { status: 404 }) }, ["site-files"]],
    ["another exit page", { "/exit.html": () => new Response(`${pages["exit.html"]} `) }, ["site-files"]],
    ["another copy to keep", { "/ahand.html": () => new Response("else") }, ["site-files"]],
    ["a copy recorded twice with two hashes", { "/build.json": json({ ...build, copy: { file: "ahand.html", sha256: "e".repeat(64) } }) }, ["site-files"]],
    ["the general card in the Hand's place", { "/29": () => new Response('<meta property="og:image" content="https://elsewhere.example/og/generic.png" />') }, ["site-card"]],
    ["a page with no picture", { "/29": () => new Response("<p></p>") }, ["site-card"]],
    ["a card that is no picture", { "/og/84532/29.png": () => new Response("<p>an error page, long enough to be read as bytes</p>") }, ["site-card"]],
    ["a card of another size", { "/og/84532/29.png": () => new Response(png(1, 1)) }, ["site-card"]],
    ["a notify server without its key", { "/api/notify/ready": () => Response.json({ ok: false }, { status: 503 }) }, ["site-notify"]],
    ["a notify server whose key is no key", { "/api/notify/ready": json({ ok: true, key: "" }) }, ["site-notify"]],
  ];
  for (const [name, change, checks] of broken) {
    test(name, async () => {
      const { found, kept } = await look(change);
      expect(failing(found)).toEqual(checks);
      if (checks.includes("site-files")) expect(kept).toBeUndefined();
    });
  }

  test("an exit page the host records as its own and the repository does not", async () => {
    const other = "<script>other()</script>";
    const files = build.files.map((file) => (file.path === "exit.html" ? { path: file.path, sha256: sha256(other) } : file));
    const change = { "/exit.html": () => new Response(other), "/build.json": json({ ...build, files }) };
    expect(failing((await look(change)).found)).toEqual(["site-files"]);
    // A clone without the served commit has only the host's own word, and says so.
    const blind = await look(change, { vercelJson: () => undefined });
    expect(failing(blind.found)).toEqual([]);
    expect(blind.found.find((each) => each.check === "site-files")!.detail).toContain("build.json only");
  });

  test("the server that pays for free Hands: held to thanks alone, and only where the site has it", async () => {
    const says = (value: unknown) => look({ "/api/sponsor": json(value) }, { sponsor: true });
    // The most the public site is asked: the numbers docs/watch.md gives.
    expect((await says({ thank: true, raise: true })).asked).toHaveLength(8);
    expect(failing((await says({ raise: false, thank: true })).found)).toEqual([]);
    for (const value of [{ raise: true, thank: false }, { open: true }]) expect(failing((await says(value)).found)).toEqual(["site-sponsor"]);
    expect((await look()).found.map((each) => each.check)).not.toContain("site-sponsor");
  });

  test("what the notify server says is wrong is passed on", async () => {
    const { found } = await look({ "/api/notify/ready": () => Response.json({ ok: false, why: "this server has no key" }, { status: 503 }) });
    expect(found.find((each) => each.check === "site-notify")!.detail).toBe("it answers 503: this server has no key");
  });

  test("a second look asks the parts named and no other", async () => {
    const asked: string[] = [];
    const only = { ...siteSettings("test"), config: { ...config, site: serve(table(), asked), sponsor: false } };
    const memory: Memory = { ...emptyMemory(), books: { hands: 29 } as Memory["books"] };
    const expected = { commit: COMMIT, vercelJson: () => policy };
    const checks = (found: Found[]) => found.map((each) => each.check);
    expect(checks(await lookAtServices(only, memory, expected, ["site-files"]))).toEqual(["site-seen", "site-commit", "site-files", "site-card", "site-notify"]);
    expect(asked).toHaveLength(7);
    expect(await lookAtServices({ ...only, config: { ...only.config, privy: undefined } }, memory, expected, ["privy"])).toEqual([]);
    expect(asked).toHaveLength(7);
  });

  test("a stumble is asked about once more, and is no trouble", async () => {
    let times = 0;
    const { found } = await look({ "/api/notify/ready": () => (times++ ? Response.json({ ok: true, key: "c".repeat(64) }) : new Response("", { status: 502 })) });
    expect(failing(found)).toEqual([]);
  });

  test("a host that asks the watcher for a challenge says nothing about the site, and is asked no more", async () => {
    const { found, asked } = await look({ "/build.json": () => new Response("", { status: 403, headers: { "x-vercel-mitigated": "challenge" } }) });
    expect(failing(found)).toEqual(["site-seen"]);
    expect(unseen(found)).toEqual(["site-commit", "site-files", "site-card", "site-notify"]);
    expect(asked).toHaveLength(1);
  });

  test("with no Hand yet there is no card to ask for; with Core unread that is said", async () => {
    expect((await look(undefined, { hand: 0 })).found.map((each) => each.check)).not.toContain("site-card");
    const site = serve(table());
    const { found } = await lookAtSite({ ...config, site, sponsor: false }, { commit: COMMIT, vercelJson: () => policy }, { now: NOW, patience: HASTY });
    expect(unseen(found)).toEqual(["site-card"]);
  });

  test("a site that does not answer at all", async () => {
    const { found } = await lookAtSite({ ...config, site: "http://127.0.0.1:1", sponsor: false }, { commit: COMMIT, vercelJson: () => policy }, { now: NOW, hand: 29, patience: HASTY });
    expect(failing(found)).toEqual(["site-commit", "site-files", "site-card", "site-notify"]);
  });
});

describe("the app's RPCs", () => {
  const right: Record<string, (params: unknown[]) => unknown> = {
    eth_chainId: () => "0x14a34",
    eth_getBlockByNumber: () => ({ number: "0x1000", timestamp: `0x${(NOW - 5).toString(16)}`, transactions: [] }),
    eth_getLogs: () => [],
    eth_call: () => `0x${"0".repeat(64)}`,
  };
  const look = (change: Partial<typeof right> = {}) => {
    const answers = { ...right, ...change };
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const { id, method, params } = (await request.json()) as { id: number; method: string; params: unknown[] };
        try {
          return Response.json({ jsonrpc: "2.0", id, result: answers[method]!(params) });
        } catch (error) {
          return Response.json({ jsonrpc: "2.0", id, error: { code: -32_614, message: (error as Error).message } });
        }
      },
    });
    ends.push(() => server.stop(true));
    const url = `http://127.0.0.1:${server.port}`;
    return lookAtRpcs({ ...config, chain: { ...config.chain, rpcUrls: [url] } }, [{ url, client: clientOf(url, 84_532) }], { now: NOW, patience: HASTY });
  };

  test("one that is right, asked for the window the app asks for", async () => {
    let range = 0;
    const [found] = await look({
      eth_getLogs: ([filter]) => {
        const { fromBlock, toBlock } = filter as { fromBlock: string; toBlock: string };
        range = Number(toBlock) - Number(fromBlock) + 1;
        return [];
      },
    });
    expect(found).toMatchObject({ holds: true });
    expect(range).toBe(config.chain.logWindow!);
  });

  const broken: [string, Partial<typeof right>, string][] = [
    ["another chain", { eth_chainId: () => "0x2105" }, "it is chain 8453"],
    ["a head that stands still", { eth_getBlockByNumber: () => ({ number: "0x1000", timestamp: `0x${(NOW - 61).toString(16)}`, transactions: [] }) }, "61 s old"],
    [
      "a smaller window of logs",
      {
        eth_getLogs: () => {
          throw new Error("eth_getLogs is limited to a 100 range");
        },
      },
      "",
    ],
  ];
  for (const [name, change, says] of broken) {
    test(name, async () => {
      const [found] = await look(change);
      expect(found).toMatchObject({ check: expect.stringMatching(/^rpc:127\.0\.0\.1/), holds: false, detail: expect.stringContaining(says) });
    });
  }

  test("one that leaves out the raises Core's state names, all of them or some, does not hold", async () => {
    const town = await startTown();
    ends.push(() => town.stop());
    const raise = () => town.world.raise({ mode: "unlisted", title: "Who can tune a piano?", reward: 0n });
    const logsOf = async (change: (logs: unknown[]) => unknown[]) => {
      const node = nodeWith(town.chain.rpc, (method, _params, result) => (method === "eth_getLogs" ? change(result as unknown[]) : result));
      ends.push(() => node.stop());
      const settings = town.settings([node.url]);
      return (await lookAtRpcs(settings.config, settings.nodes, { now: (await town.world.now()).timestamp, patience: HASTY }))[0];
    };
    expect(await logsOf((logs) => logs)).toMatchObject({ holds: true, detail: expect.stringContaining("no recent Hand") });
    for (let i = 0; i < 4; i++) await raise();
    expect(await logsOf((logs) => logs)).toMatchObject({ holds: true, detail: expect.stringContaining("Hand 4's raise") });
    expect(await logsOf(() => [])).toMatchObject({ holds: false, detail: "it leaves out 4 of 4 raises in 2000 blocks of logs" });
    expect(await logsOf((logs) => logs.filter((_, i) => i % 2))).toMatchObject({ holds: false, detail: expect.stringContaining("leaves out 2 of 4") });
    // Logs of long ago may be gone everywhere.
    await town.world.jumpTo((await town.world.now()).timestamp + 15 * 86_400);
    expect(await logsOf(() => [])).toMatchObject({ holds: true });
    await raise();
    expect(await logsOf(() => [])).toMatchObject({ holds: false });
  }, 30_000);

  test("a spare for plain reads holds on the chain and the head, and its logs are not asked", async () => {
    let asked = false;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (request) => {
        const { id, method, params } = (await request.json()) as { id: number; method: string; params: unknown[] };
        if (method === "eth_getLogs") asked = true;
        if (method === "eth_getLogs") return Response.json({ jsonrpc: "2.0", id, error: { code: -32_011, message: "request limit reached" } });
        return Response.json({ jsonrpc: "2.0", id, result: right[method as keyof typeof right]!(params) });
      },
    });
    ends.push(() => server.stop(true));
    const url = `http://127.0.0.1:${server.port}`;
    const settings = { ...config, chain: { ...config.chain, rpcUrls: [url] } };
    const [spare] = await lookAtRpcs(settings, [{ url, client: clientOf(url, 84_532) }], { now: NOW, patience: HASTY, readsOnly: [`127.0.0.1:${server.port}`] });
    expect(spare).toMatchObject({ holds: true, detail: expect.stringContaining("logs are not asked") });
    expect(asked).toBe(false);
    const [full] = await lookAtRpcs(settings, [{ url, client: clientOf(url, 84_532) }], { now: NOW, patience: HASTY, readsOnly: [] });
    expect(full).toMatchObject({ holds: false, detail: expect.stringContaining("request limit reached") });
  });

  test("one that is gone", async () => {
    const url = "http://127.0.0.1:1";
    const client = { getChainId: () => Promise.reject(new Error("no connection")) } as unknown as PublicClient;
    const [found] = await lookAtRpcs({ ...config, chain: { ...config.chain, rpcUrls: [url] } }, [{ url, client }], { now: NOW, patience: HASTY });
    expect(found).toMatchObject({ holds: false });
  });
});

describe("the relays", () => {
  /** A relay that answers OK and keeps nothing, or refuses. */
  const odd = (takes: boolean) => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request, self) => (self.upgrade(request) ? undefined : new Response("", { status: 400 })),
      websocket: {
        message(socket, text) {
          const [verb, second] = JSON.parse(String(text)) as [string, { id?: string } | string];
          if (verb === "EVENT") socket.send(JSON.stringify(["OK", (second as { id: string }).id, takes, takes ? "" : "blocked: not today"]));
          if (verb === "REQ") socket.send(JSON.stringify(["EOSE", second]));
        },
      },
    });
    ends.push(() => server.stop(true));
    return `ws://127.0.0.1:${server.port}`;
  };

  test("one that keeps the event holds; one that only says so, one that refuses and one that is gone do not", async () => {
    const relay = startRelay({ port: 0, log: () => {} });
    ends.push(() => relay.stop());
    const relays = [relay.url, odd(true), odd(false), "ws://127.0.0.1:1"];
    const found = await lookAtRelays({ ...config, relays } as AppConfig, { patience: HASTY });
    expect(found.map((each) => each.holds)).toEqual([true, false, false, false]);
    expect(found[1]!.detail).toContain("did not give it back");
    expect(found[2]!.detail).toContain("blocked: not today");
  });
});

describe("gas in USDC", () => {
  const gas = usdcGasOf(84_532)!;
  const rightChain: Record<string, unknown> = { token: usdcOf(84_532)!.address, paused: false, fetchPrice: 3_000_000_000n, feeSpread: 0, additionalGasCharge: 35_000 };
  const look = (bundler: Record<string, unknown> = {}, chain: Record<string, unknown> = {}) => {
    const answers: Record<string, unknown> = { eth_chainId: "0x14a34", eth_supportedEntryPoints: [gas.entryPoint.toLowerCase()], ...bundler };
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (request) => Response.json({ jsonrpc: "2.0", id: 1, result: answers[((await request.json()) as { method: string }).method] }),
    });
    ends.push(() => server.stop(true));
    const client = { readContract: ({ functionName }: { functionName: string }) => Promise.resolve({ ...rightChain, ...chain }[functionName]) } as unknown as PublicClient;
    return lookAtGas({ ...config, gas: { bundler: `http://127.0.0.1:${server.port}` } }, client, { patience: HASTY });
  };

  test("both right; a configuration without gas in USDC is not asked about", async () => {
    expect((await look()).map((each) => each.holds)).toEqual([true, true]);
    expect(await lookAtGas({ ...config, gas: undefined }, {} as PublicClient)).toEqual([]);
  });

  const broken: [string, Parameters<typeof look>, string][] = [
    ["a bundler on another chain", [{ eth_chainId: "0x2105" }], "gas-bundler"],
    ["a bundler that dropped the app's EntryPoint", [{ eth_supportedEntryPoints: ["0x0000000071727De22E5E9d8BAf0edAc6f37da032"] }], "gas-bundler"],
    ["a bundler that answers no result", [{ eth_chainId: undefined }], "gas-bundler"],
    ["a paused paymaster", [{}, { paused: true }], "gas-paymaster"],
    ["a paymaster of another token", [{}, { token: gas.entryPoint }], "gas-paymaster"],
    ["a paymaster without a price", [{}, { fetchPrice: 0n }], "gas-paymaster"],
  ];
  for (const [name, change, check] of broken) {
    test(name, async () => {
      expect(failing(await look(...change))).toEqual([check]);
    });
  }
});

describe("Privy", () => {
  const { appId, origins } = config.privy!;
  const look = async (change: { status?: number; origin?: string; body?: Record<string, unknown> } = {}) => {
    const privy = serve({
      [`/api/v1/apps/${appId}`]: () =>
        Response.json({ id: appId, allowed_domains: [...origins!, "https://farcaster.xyz"], ...change.body }, { status: change.status ?? 200, headers: { "access-control-allow-origin": change.origin ?? config.site } }),
    });
    return lookAtPrivy(config, { patience: HASTY, privy });
  };

  test("right; a configuration without Privy is not asked about", async () => {
    expect((await look()).map((each) => each.holds)).toEqual([true]);
    expect(await lookAtPrivy({ ...config, privy: undefined })).toEqual([]);
  });

  const broken: [string, Parameters<typeof look>[0]][] = [
    ["refuses", { status: 403 }],
    ["does not let the site read it", { origin: "https://elsewhere.example" }],
    ["answers with another app", { body: { id: "another" } }],
    // The test site is let in by its own address or by the wildcard over the site's: with neither, only this machine's ports are left.
    ["no longer lists the site", { body: { allowed_domains: origins!.filter((origin) => !origin.startsWith("https://")) } }],
  ];
  for (const [name, change] of broken) {
    test(name, async () => {
      expect(failing(await look(change))).toEqual(["privy"]);
    });
  }
});
