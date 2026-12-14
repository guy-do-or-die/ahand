import { readFileSync } from "node:fs";
import { join } from "node:path";

import { plugin } from "bun";

/**
 * A stand-in for a Farcaster client around the page, for the tests that run in a process of their
 * own (miniapp.test.ts says why): it speaks the wire of the mini app SDK (comlink messages) and can
 * be deaf, slow or silent, as the real ones were seen to be.
 */

/** The app under test takes this configuration of src/config. Called before anything of src is imported. */
export function configured(file: string): void {
  const text = readFileSync(join(import.meta.dir, "../src/config", file), "utf8");
  plugin({
    name: "ahand-config",
    setup(build) {
      build.module("virtual:ahand-config", () => ({ contents: `export default ${text};`, loader: "js" }));
    },
  });
}

export const ACCOUNT = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
export const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface Message {
  id: string;
  type: "GET" | "APPLY";
  path: string[];
  argumentList?: { value: unknown }[];
}

interface Behaviour {
  /** Takes a message: false loses it. `nth` counts the requests for the context since `behave`. */
  hears: (nth: number) => boolean;
  /** How long the answer to a request for the context takes. */
  answersIn: number;
  /** The wallet: an answer to each request, or a promise of one that may never come. */
  wallet: (method: string) => unknown;
  /** What it says it can do. */
  can: string[];
  /** The number it gives of itself: Farcaster's own client's, unless said otherwise. */
  fid: number;
  /** What it answers with an error, by the name of the call. */
  fails: string[];
}

/** The client: how it behaves now, and what it was asked. */
const usual = () => ({ hears: () => true, answersIn: 0, wallet: () => null, can: ["wallet.getEthereumProvider"], fid: 9152, fails: [], contexts: 0, ready: 0, told: [] });
export const client = usual() as Behaviour & { contexts: number; ready: number; /** What it was told, in order. */ told: string[] };
export const behave = (now: Partial<Behaviour>) => Object.assign(client, usual(), now);

async function take(message: Message): Promise<void> {
  const asked = message.path.join(".");
  const nth = asked === "context" ? ++client.contexts : client.contexts;
  if (!client.hears(nth)) return;
  let value: unknown;
  if (asked === "context") {
    await wait(client.answersIn);
    value = { client: { clientFid: client.fid, added: false }, user: { fid: 1 } };
  } else if (asked === "ready") {
    client.ready++;
    client.told.push("ready");
  } else if (asked === "updateBackState") client.told.push(`back ${(message.argumentList![0]!.value as { visible: boolean }).visible}`);
  else if (asked === "close") client.told.push("close");
  else if (asked === "openUrl") client.told.push(`open ${message.argumentList![0]!.value}`);
  else if (asked === "composeCast") client.told.push(`cast ${JSON.stringify(message.argumentList![0]!.value)}`);
  else if (asked === "getCapabilities") value = client.can;
  else if (asked === "ethProviderRequestV2") {
    const request = message.argumentList![0]!.value as { id: number; method: string };
    const answer = await Promise.resolve(client.wallet(request.method)).then(
      (result) => ({ result }),
      (error: { code: number }) => ({ error }),
    );
    value = { jsonrpc: "2.0", id: request.id, ...answer };
  }
  const error = { isError: true, value: { name: "Error", message: "no" } };
  const data = client.fails.includes(asked) ? { id: message.id, type: "HANDLER", name: "throw", value: error } : { id: message.id, type: "RAW", value };
  window.dispatchEvent(new MessageEvent("message", { data }));
  document.dispatchEvent(new MessageEvent("FarcasterFrameCallback", { data }));
}

const page = globalThis as { parent?: unknown; ReactNativeWebView?: unknown };
const own = { parent: undefined as unknown };

/** Remembers the page as it is with no client around it: called once it exists. */
export function pageMade(): void {
  own.parent = page.parent;
}

/** Puts the page in the web client's frame, in a phone app's webview, or in neither. */
export function place(where: "frame" | "webview" | "none"): void {
  page.parent = where === "frame" ? { postMessage: (message: Message) => void take(message) } : own.parent;
  if (where === "webview") page.ReactNativeWebView = { postMessage: (message: string) => void take(JSON.parse(message) as Message) };
  else delete page.ReactNativeWebView;
}

/** What the client's wallet says by itself (its provider's events), as the web client sends it on. */
export function announce(event: string, params: unknown[]): void {
  window.dispatchEvent(new MessageEvent("message", { data: { type: "frameEthProviderEvent", event, params } }));
}

/** The phone's own Back, pressed while the client hands it over. */
export function pressBack(): void {
  document.dispatchEvent(new MessageEvent("FarcasterFrameEvent", { data: { event: "back_navigation_triggered" } }));
}

/** A request the client leaves open until the test answers it. */
export function open() {
  let give!: (accounts: string[]) => void;
  let refuse!: () => void;
  const answer = new Promise<string[]>((resolve, reject) => {
    give = resolve;
    refuse = () => reject({ code: 4001 });
  });
  return { ask: () => answer, give, refuse };
}
