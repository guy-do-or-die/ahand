/** Test helpers: ports in this package's range, the stand relay as its own process, a stand-in Farcaster client, a stand-in browser with its push service. */
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from "node:crypto";

import type { Subprocess } from "bun";

const RELAY = `${import.meta.dir}/../../../infra/relay/relay.ts`;
const [FROM, TO] = (process.env.NOTIFY_TEST_PORTS ?? "15150-15159").split("-").map(Number) as [number, number];
const handedOut = new Set<number>();

/** A port nobody listens on, from this package's range (README "Test ports"). */
export function freePort(): number {
  for (let port = FROM; port <= TO; port++) {
    if (handedOut.has(port)) continue;
    try {
      const probe = Bun.listen({ hostname: "127.0.0.1", port, socket: { data() {} } });
      probe.stop(true);
      handedOut.add(port);
      return port;
    } catch {
      // taken
    }
  }
  throw new Error(`no free port in ${FROM}–${TO}`);
}

export interface RelayProcess {
  url: string;
  stop(): Promise<void>;
}

/** Starts `infra/relay/relay.ts` and waits until it listens. */
export async function spawnRelay(port = freePort()): Promise<RelayProcess> {
  const proc: Subprocess<"ignore", "pipe", "inherit"> = Bun.spawn(["bun", RELAY], { env: { ...process.env, PORT: String(port) }, stdout: "pipe", stderr: "inherit" });
  const reader = proc.stdout.getReader();
  let out = "";
  const deadline = Date.now() + 10_000;
  while (!out.includes("listening")) {
    if (Date.now() > deadline) throw new Error("relay did not start");
    const { value, done } = await reader.read();
    if (done) throw new Error(`relay exited: ${out}`);
    out += new TextDecoder().decode(value);
  }
  // Read on to the end: a relay whose output nobody takes stands still once the pipe is full.
  void (async () => {
    while (!(await reader.read()).done);
  })();
  return {
    url: `ws://127.0.0.1:${port}`,
    async stop() {
      proc.kill();
      await proc.exited;
    },
  };
}

export interface Posted {
  url: string;
  body: { notificationId: string; title: string; body: string; targetUrl: string; tokens: string[] };
}

/**
 * A stand-in for a Farcaster client's notification URL, as a `fetch`: records each POST and
 * answers as the client would, every token taken unless `answer` says otherwise.
 */
export function fakeClient(answer?: (tokens: string[]) => Record<string, unknown>): { fetch: typeof fetch; posted: Posted[] } {
  const posted: Posted[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as Posted["body"];
    posted.push({ url: String(input), body });
    const result = answer ? answer(body.tokens) : { successfulTokens: body.tokens, invalidTokens: [], rateLimitedTokens: [] };
    return new Response(JSON.stringify({ result }), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { fetch: fetchFn, posted };
}

export interface Pushed {
  url: string;
  headers: Record<string, string>;
  body: Uint8Array;
}

/**
 * A stand-in for a browser and its push service: a subscription with its own keys, and a `fetch`
 * that records each POST to the service and answers 201 unless `answer` says otherwise. `open`
 * decrypts what was posted as the browser does (RFC 8291, aes128gcm).
 */
export function fakeBrowser(endpoint: string, answer?: () => number) {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const auth = randomBytes(16);
  const pushed: Pushed[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    pushed.push({ url: String(input), headers: Object.fromEntries([...(new Headers(init?.headers) as unknown as Iterable<[string, string]>)]), body: new Uint8Array(init?.body as ArrayBuffer) });
    return new Response(null, { status: answer?.() ?? 201 });
  }) as typeof fetch;
  const open = (body: Uint8Array): unknown => {
    const all = Buffer.from(body);
    const salt = all.subarray(0, 16);
    const idLength = all[20]!;
    const from = all.subarray(21, 21 + idLength);
    const sealed = all.subarray(21 + idLength);
    const shared = ecdh.computeSecret(from);
    const info = Buffer.concat([Buffer.from("WebPush: info\0"), ecdh.getPublicKey(), from]);
    const ikm = Buffer.from(hkdfSync("sha256", shared, auth, info, 32));
    const cek = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
    const nonce = Buffer.from(hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
    const decipher = createDecipheriv("aes-128-gcm", cek, nonce);
    decipher.setAuthTag(sealed.subarray(sealed.length - 16));
    const plain = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()]);
    return JSON.parse(plain.subarray(0, plain.lastIndexOf(2)).toString("utf8"));
  };
  /** The VAPID header's JWT, when it verifies with `publicKey` (base64url, 65 bytes): its claims. */
  const vapid = (header: string, publicKey: string): Record<string, unknown> | undefined => {
    const [, jwt, k] = /^vapid t=([^,]+), k=(.+)$/.exec(header) ?? [];
    if (!jwt || k !== publicKey) return undefined;
    const [head, claims, signature] = jwt.split(".");
    const point = Buffer.from(publicKey, "base64url");
    const key = createPublicKey({ key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") }, format: "jwk" });
    const good = verify("sha256", Buffer.from(`${head}.${claims}`), { key, dsaEncoding: "ieee-p1363" }, Buffer.from(signature!, "base64url"));
    return good ? JSON.parse(Buffer.from(claims!, "base64url").toString("utf8")) : undefined;
  };
  return { endpoint, p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url"), fetch: fetchFn, pushed, open, vapid };
}
