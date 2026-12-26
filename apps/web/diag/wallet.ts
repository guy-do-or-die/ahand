/**
 * A page that asks a Farcaster client's own wallet a few requests, one after another, and writes
 * down what each answered and how long it took. It exists to learn why the phone apps' wallet
 * refuses aHand's keys confirmation now and then ("Origin not allowed", "wallets:connect"), and
 * keeps nothing: no request leaves the page but to the client, and no signature is shown, only
 * its length. Each wait is written every 5 s, and each failure whole (code, message, details,
 * data). "Full round" also asks one transaction of 0 to the account itself, which the wallet shows
 * before anything is sent, to tell a failure of signatures from one of the wallet as a whole; "After
 * 3 min of quiet" asks nothing for three minutes, then signs, to tell a cold wallet from a broken
 * one. The person writes down with two buttons whether the wallet showed its window. Built by
 * `bun run diag` in apps/web into public/diag/wallet.js.
 */
import { miniAppHost, sdk } from "@farcaster/miniapp-sdk";

const CORE = "0x313469E9EC48AaEAE9470496841c50446E28dB49";
const CHAIN = 8453;
const PURPOSE = "Rebuilds my aHand links and opens replies to me. I sign this only on a site I trust.";

type Ask = (method: string, params?: unknown) => Promise<unknown>;

const out = document.getElementById("log") as HTMLPreElement;
const started = performance.now();
const lines: string[] = [];

function say(line: string): void {
  const at = ((performance.now() - started) / 1000).toFixed(1).padStart(6);
  lines.push(`${at}s ${line}`);
  out.textContent = lines.join("\n");
}

function wordsOf(error: unknown): string {
  if (!error || typeof error !== "object") return String(error);
  const e = error as { code?: unknown; message?: unknown; details?: unknown; data?: unknown };
  const data = e.data === undefined ? undefined : typeof e.data === "string" ? e.data : JSON.stringify(e.data);
  return [e.code, e.message, e.details, data].filter((x) => x !== undefined && x !== "").map(String).join(" · ").slice(0, 600);
}

/** What an answer is, without giving away a signature: its kind and length. */
function shapeOf(value: unknown): string {
  if (typeof value === "string") return value.startsWith("0x") && value.length > 70 ? `0x… (${value.length} chars)` : value.slice(0, 80);
  if (Array.isArray(value)) return `[${value.map((x) => (typeof x === "string" ? `${x.slice(0, 6)}…${x.slice(-4)}` : typeof x)).join(", ")}]`;
  return JSON.stringify(value)?.slice(0, 120) ?? String(value);
}

/** The SDK's provider, and the client's bridge the app uses (wallet/client-provider.ts). */
let sdkAsk: Ask | undefined;
let id = 0;
const bridgeAsk: Ask = async (method, params) => {
  const response = (await miniAppHost.ethProviderRequestV2({ jsonrpc: "2.0", id: ++id, method, ...(params !== undefined ? { params } : {}) } as never)) as { error?: unknown; result?: unknown };
  if (response && typeof response === "object" && response.error) throw response.error;
  return response?.result;
};

/** The longest a request is waited for before the page goes on (and says that what follows may queue behind it). */
const LONGEST_MS = 180_000;
/** "Give up waiting": ends the wait for the request now standing. */
let giveUp: (() => void) | undefined;

async function timed(label: string, ask: Ask, method: string, params?: unknown): Promise<unknown> {
  const t = performance.now();
  const tick = setInterval(() => say(`…    ${label}: no answer yet, ${Math.round((performance.now() - t) / 1000)} s`), 5_000);
  const stop = new Promise<"stopped">((resolve) => {
    giveUp = () => resolve("stopped");
    setTimeout(() => resolve("stopped"), LONGEST_MS);
  });
  try {
    const value = await Promise.race([ask(method, params).then((v) => ({ v })), stop]);
    if (value === "stopped") {
      say(`STOP ${label} ${Math.round(performance.now() - t)}ms: no answer; what follows may queue behind it`);
      return undefined;
    }
    say(`ok   ${label} ${Math.round(performance.now() - t)}ms → ${shapeOf(value.v)}`);
    return value.v;
  } catch (error) {
    say(`FAIL ${label} ${Math.round(performance.now() - t)}ms → ${wordsOf(error)}`);
    return undefined;
  } finally {
    clearInterval(tick);
    giveUp = undefined;
  }
}

const hexOf = (text: string) => "0x" + [...new TextEncoder().encode(text)].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Fresh after opening: plain reads, a signature, one transaction of 0 to itself, the signature again. */
async function full(ask: Ask): Promise<void> {
  say("— full round over the client's bridge (as aHand)");
  const accounts = (await timed("eth_accounts", ask, "eth_accounts")) as string[] | undefined;
  const asked = (await timed("eth_requestAccounts", ask, "eth_requestAccounts")) as string[] | undefined;
  await timed("eth_chainId", ask, "eth_chainId");
  await timed("eth_blockNumber", ask, "eth_blockNumber");
  const me = accounts?.[0] ?? asked?.[0];
  if (!me) return say("no account, round stops");
  await timed("personal_sign", ask, "personal_sign", [hexOf("aHand wallet check"), me]);
  say("next: a transaction of 0 to yourself on Base, shown by the wallet first; confirm it if the window comes");
  await timed("eth_sendTransaction 0 to self", ask, "eth_sendTransaction", [{ from: me, to: me, value: "0x0", chainId: "0x2105" }]);
  await timed("personal_sign, again", ask, "personal_sign", [hexOf("aHand wallet check, again"), me]);
  say("— full round done");
}

/** Nothing asked for three minutes, then the two signatures aHand asks. */
async function quiet(ask: Ask): Promise<void> {
  say("— quiet: nothing is asked for 180 s");
  for (let left = 180; left > 0; left -= 15) {
    say(`quiet, ${left} s left`);
    await new Promise((r) => setTimeout(r, 15_000));
  }
  const accounts = (await timed("eth_accounts", ask, "eth_accounts")) as string[] | undefined;
  const me = accounts?.[0];
  if (!me) return say("no account, round stops");
  await timed("personal_sign", ask, "personal_sign", [hexOf("aHand wallet check"), me]);
  await timed("typed, aHand keys exactly", ask, "eth_signTypedData_v4", [me, JSON.stringify(keysTyped(me, PURPOSE))]);
  say("— quiet round done");
}

function keysTyped(raiser: string, purpose: string) {
  return {
    domain: { name: "aHand keys", version: "1", chainId: CHAIN, verifyingContract: CORE },
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      Keys: [
        { name: "purpose", type: "string" },
        { name: "raiser", type: "address" },
      ],
    },
    primaryType: "Keys",
    message: { purpose, raiser },
  };
}

function plainTyped() {
  return {
    domain: { name: "diag" },
    types: { EIP712Domain: [{ name: "name", type: "string" }], Note: [{ name: "text", type: "string" }] },
    primaryType: "Note",
    message: { text: "a test, not a key" },
  };
}

async function round(ask: Ask, via: string): Promise<void> {
  say(`— round over ${via}`);
  const accounts = (await timed("eth_accounts", ask, "eth_accounts")) as string[] | undefined;
  await timed("eth_chainId", ask, "eth_chainId");
  const me = accounts?.[0] ?? ((await timed("eth_requestAccounts", ask, "eth_requestAccounts")) as string[] | undefined)?.[0];
  if (!me) return say("no account, round stops");
  await timed("personal_sign", ask, "personal_sign", ["0x" + [...new TextEncoder().encode("aHand wallet check")].map((b) => b.toString(16).padStart(2, "0")).join(""), me]);
  await timed("typed, plain", ask, "eth_signTypedData_v4", [me, JSON.stringify(plainTyped())]);
  await timed("typed, keys shape, other words", ask, "eth_signTypedData_v4", [me, JSON.stringify(keysTyped(me, "A wallet check of aHand. It opens nothing."))]);
  await timed("typed, aHand keys exactly", ask, "eth_signTypedData_v4", [me, JSON.stringify(keysTyped(me, PURPOSE))]);
}

async function main(): Promise<void> {
  document.addEventListener("visibilitychange", () => say(`page ${document.visibilityState}`));
  window.addEventListener("pageshow", () => say("pageshow"));
  say(`page ${location.origin}${location.pathname}`);
  const t = performance.now();
  try {
    const context = await Promise.race([sdk.context, new Promise<undefined>((r) => setTimeout(() => r(undefined), 3000))]);
    if (!context) say("no client answered in 3 s: not inside a Farcaster client");
    else say(`client fid ${context.client.clientFid} ${context.client.platformType ?? ""} added ${context.client.added} in ${Math.round(performance.now() - t)}ms`);
    await sdk.actions.ready();
    const provider = await sdk.wallet.getEthereumProvider();
    if (provider) sdkAsk = (method, params) => provider.request({ method, params } as never) as Promise<unknown>;
    say(provider ? "wallet provider present" : "no wallet provider");
  } catch (error) {
    say(`start failed: ${wordsOf(error)}`);
  }
}

document.getElementById("bridge")?.addEventListener("click", () => void round(bridgeAsk, "the client's bridge (as aHand)"));
document.getElementById("full")?.addEventListener("click", () => void full(bridgeAsk));
document.getElementById("quiet")?.addEventListener("click", () => void quiet(bridgeAsk));
document.getElementById("shown")?.addEventListener("click", () => say("person: the wallet showed its window"));
document.getElementById("none")?.addEventListener("click", () => say("person: no window came"));
document.getElementById("stop")?.addEventListener("click", () => (giveUp ? giveUp() : say("nothing is being waited for")));
document.getElementById("sdk")?.addEventListener("click", () => (sdkAsk ? void round(sdkAsk, "the SDK provider") : say("no SDK provider")));
document.getElementById("copy")?.addEventListener("click", () => void navigator.clipboard?.writeText(lines.join("\n")).then(() => say("copied"), () => say("copy refused")));
void main();
