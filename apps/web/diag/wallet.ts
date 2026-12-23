/**
 * A page that asks a Farcaster client's own wallet a few requests, one after another, and writes
 * down what each answered and how long it took. It exists to learn why the phone apps' wallet
 * refuses aHand's keys confirmation now and then ("Origin not allowed", "wallets:connect"), and
 * keeps nothing: no request leaves the page but to the client, and no signature is shown, only
 * its length. Built by `bun run diag` in apps/web into public/diag/wallet.js.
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
  const e = error as { code?: unknown; message?: unknown; details?: unknown; shortMessage?: unknown };
  return [e.code, e.message, e.details].filter((x) => x !== undefined && x !== "").map(String).join(" · ").slice(0, 300);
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

async function timed(label: string, ask: Ask, method: string, params?: unknown): Promise<unknown> {
  const t = performance.now();
  try {
    const value = await ask(method, params);
    say(`ok   ${label} ${Math.round(performance.now() - t)}ms → ${shapeOf(value)}`);
    return value;
  } catch (error) {
    say(`FAIL ${label} ${Math.round(performance.now() - t)}ms → ${wordsOf(error)}`);
    return undefined;
  }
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
document.getElementById("sdk")?.addEventListener("click", () => (sdkAsk ? void round(sdkAsk, "the SDK provider") : say("no SDK provider")));
document.getElementById("copy")?.addEventListener("click", () => void navigator.clipboard?.writeText(lines.join("\n")).then(() => say("copied"), () => say("copy refused")));
void main();
