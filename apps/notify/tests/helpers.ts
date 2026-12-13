/** Test helpers: ports in this package's range, the stand relay as its own process, a stand-in Farcaster client. */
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
