import type { BrowserContext, Page } from "@playwright/test";

import { account } from "./accounts";
import { readStand } from "./stand";

/**
 * Farcaster's phone app around every page of a context: it speaks the mini app SDK's own wire in the
 * webview's place (apps/web/src/miniapp.ts), so the app under test is the built one, untouched. Its
 * wallet is one of the stand's test accounts, which anvil signs for, so a person is in as the page
 * opens. What the client is asked to open and to cast is kept (`asked`), not done.
 */
export interface Phone {
  /** Which of the stand's test accounts the client's wallet holds. */
  account: number;
  /** Whether the device has a share sheet the client lets its pages open. */
  shares?: boolean;
  /**
   * What the client's wallet answers every signature with, as the phone apps' wallet sometimes does:
   * an error ("wallets:connect"); `{ afterMs }`, the signature (or, with `refuse`, a no) that late;
   * `{ afterMs: Infinity }`, nothing at all. By default it signs at once.
   */
  signs?: { code: number; message: string } | { afterMs: number; refuse?: boolean };
  /** The client's own account as its context says it (`context.user`); fid 1 with no name by default. */
  user?: { fid: number; username?: string };
}

export async function insideFarcaster(context: BrowserContext, { account: index, shares = false, signs, user = { fid: 1 } }: Phone): Promise<void> {
  const said = { rpc: readStand().rpc, holder: account(index).address, shares, signs: signs && "afterMs" in signs && !Number.isFinite(signs.afterMs) ? { afterMs: -1 } : (signs ?? null), user };
  await context.addInitScript(({ rpc, holder, shares, signs, user }) => {
    const asked: string[] = [];
    const page = window as unknown as Record<string, unknown>;
    page.clientAsked = asked;
    const wallet = async (method: string, params: unknown) => {
      if (method === "eth_accounts" || method === "eth_requestAccounts") return { result: [holder] };
      if (signs && (method === "personal_sign" || method === "eth_signTypedData_v4")) {
        if (!("afterMs" in signs)) return { error: signs };
        if (signs.afterMs < 0) return new Promise<never>(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, signs.afterMs));
        if (signs.refuse) return { error: { code: 4001, message: "User rejected the request." } };
      }
      const answer = (await (await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params ?? [] }) })).json()) as { result?: unknown; error?: unknown };
      return answer.error ? { error: answer.error } : { result: answer.result };
    };
    const answer = async (name: string, value: unknown): Promise<unknown> => {
      if (name === "context") return { client: { platformType: "mobile", clientFid: 9152, added: false }, user };
      if (name === "getCapabilities") return ["wallet.getEthereumProvider", "actions.ready", "actions.openUrl", "actions.composeCast", "actions.viewProfile"];
      if (name === "ethProviderRequestV2") {
        const request = value as { id: number; method: string; params?: unknown };
        return { jsonrpc: "2.0", id: request.id, ...(await wallet(request.method, request.params)) };
      }
      if (name === "openUrl" || name === "composeCast" || name === "viewProfile") asked.push(`${name} ${JSON.stringify(value)}`);
      return undefined;
    };
    page.ReactNativeWebView = {
      postMessage: (text: string) => {
        const message = JSON.parse(text) as { id: string; path: string[]; argumentList?: { value: unknown }[] };
        void answer(message.path.join("."), message.argumentList?.[0]?.value).then((value) => document.dispatchEvent(new MessageEvent("FarcasterFrameCallback", { data: { id: message.id, type: "RAW", value } })));
      },
    };
    const share = shares ? async (data: { text: string }) => void asked.push(`share ${JSON.stringify(data.text)}`) : undefined;
    Object.defineProperty(navigator, "share", { configurable: true, value: share });
    Object.defineProperty(navigator, "canShare", { configurable: true, value: shares ? () => true : undefined });
  }, said);
}

/** What the client was asked to open, to cast and to share on this page, in order. */
export const asked = (page: Page): Promise<string[]> => page.evaluate(() => (window as unknown as { clientAsked: string[] }).clientAsked.splice(0));
