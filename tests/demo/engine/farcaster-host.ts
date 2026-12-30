/**
 * A stand-in Farcaster client, bundled into the page farcaster.ts serves: the persona's phone in a
 * show of the mini app. It answers the mini app SDK with Farcaster's own host library, so the app
 * runs as it does in a client: `ready`, `context` (opened from the launcher, or from a cast's card
 * with the cast's link), `composeCast` (kept in `window.hostLog`, not cast) and an EIP-1193 wallet
 * over the stand's unlocked anvil account. Its look is no real client's: a plain bar over the app,
 * and a plain feed with one cast.
 *
 * With `phone=1` it is Farcaster's phone app, which shows a mini app in a webview: the app then
 * speaks through `ReactNativeWebView` (farcaster.ts puts it in the frame), as it does there, and not
 * to the page around it. The person may close the app (`clientHome`), and a notification comes up
 * over whatever is on the screen (`clientNotify`); pressed, it opens the app where it leads.
 *
 *   ?view=app&app=<url>&rpc=<anvil>&account=<address>[&embed=<cast link>][&phone=1][&fid=<number>][&token=<its notifications' token>]
 *   ?view=home&…
 *   ?view=feed&cast=<json: from, color, text, embed, title, reward>&rpc=…&account=…
 */
import { exposeToEndpoint, exposeToIframe } from "@farcaster/miniapp-host";

type Listener = (...args: unknown[]) => void;
interface Cast {
  from: string;
  color: string;
  text: string;
  embed: string;
  title: string;
  reward: string;
  reward_word: string;
  open_word: string;
}

const q = new URLSearchParams(location.search);
const rpc = q.get("rpc")!;
const account = q.get("account")!;
const phone = q.get("phone") === "1";
const fid = Number(q.get("fid") ?? 4242);
const token = q.get("token") ?? "";
const ru = document.documentElement.lang === "ru";
/** What opened the app: a notification, or the launcher and a cast's card (`embed`). */
const byNotification = q.get("by") === "notification";
/** This client's other views, with who the person is kept. */
const to = (more: Record<string, string>) => {
  const next = new URLSearchParams({ rpc, account, ...(phone ? { phone: "1" } : {}), fid: String(fid), ...(token ? { token } : {}), ...more });
  location.search = next.toString();
};
const log: unknown[] = [];
(window as unknown as { hostLog: unknown[] }).hostLog = log;
const note = (entry: unknown) => void log.push(entry);
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

let id = 0;
async function rpcCall(method: string, params: unknown[] = []): Promise<unknown> {
  const response = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  const body = (await response.json()) as { result?: unknown; error?: { code: number; message: string } };
  if (body.error) throw { code: body.error.code, message: body.error.message };
  return body.result;
}

/** Farcaster's notifications for this person: on once aHand is added, and kept by the client. */
const NOTIFICATIONS = "https://api.farcaster.xyz/v1/frame-notifications";
const added = () => localStorage.getItem(`demo-added-${account}`) === "1";
const details = () => ({ url: NOTIFICATIONS, token });

/** The client's own question whether to add the app. It stays until the person answers. */
function askToAdd(): Promise<{ notificationDetails?: { url: string; token: string } }> {
  note({ addMiniApp: true });
  return new Promise((resolve) => {
    const sheet = document.createElement("div");
    sheet.className = "sheet";
    sheet.innerHTML = `<div class="ask"><div class="mark">🙌</div><b>${ru ? "Добавить aHand?" : "Add aHand?"}</b><p>${ru ? "aHand сможет присылать вам уведомления." : "aHand will be able to send you notifications."}</p><button data-demo="add-app">${ru ? "Добавить" : "Add"}</button></div>`;
    document.body.append(sheet);
    sheet.querySelector("button")!.addEventListener("click", () => {
      localStorage.setItem(`demo-added-${account}`, "1");
      sheet.remove();
      resolve(token ? { notificationDetails: details() } : {});
    });
  });
}

/** The wire of a phone app's webview: the app writes to `ReactNativeWebView`, and is answered by events on its document. */
function webview(iframe: HTMLIFrameElement, origin: string) {
  const heard = new Set<(event: unknown) => void>();
  (window as unknown as { fromWebview: (text: string) => void }).fromWebview = (text) => {
    const data = JSON.parse(text) as unknown;
    for (const one of [...heard]) one({ data, origin });
  };
  const say = (name: string, data: unknown) => {
    const inside = iframe.contentWindow as (Window & typeof globalThis) | null;
    if (inside) inside.document.dispatchEvent(new inside.MessageEvent(name, { data }));
  };
  return {
    postMessage: (data: unknown) => say("FarcasterFrameCallback", data),
    addEventListener: (_: string, listener: (event: unknown) => void) => void heard.add(listener),
    removeEventListener: (_: string, listener: (event: unknown) => void) => void heard.delete(listener),
    emit: (event: unknown) => say("FarcasterFrameEvent", event),
    emitEthProvider: (event: string, params: unknown) => say("FarcasterFrameEthProviderEvent", { event, params }),
  };
}

function app(url: string, embed: string | undefined): void {
  const listeners = new Map<string, Set<Listener>>();
  const ethProvider = {
    async request({ method, params }: { method: string; params?: unknown[] }) {
      note({ eth: method });
      if (method === "eth_requestAccounts" || method === "eth_accounts") return [account];
      if (method === "wallet_switchEthereumChain") {
        const wanted = (params?.[0] as { chainId: string }).chainId;
        if (wanted !== (await rpcCall("eth_chainId"))) throw { code: 4902, message: "Unrecognized chain" };
        return null;
      }
      if (method === "wallet_getCapabilities") return {};
      if (method === "wallet_sendCalls") throw { code: 4200, message: "not supported here" };
      // A phone's wallet offers the network's own fee; here Base's (services.ts FEE), since what aHand puts on an address is counted by it.
      if (method === "eth_sendTransaction") return rpcCall(method, [{ ...(params?.[0] as object), from: account, ...(phone ? { gasPrice: undefined, maxFeePerGas: "0x5b8d80", maxPriorityFeePerGas: "0xf4240" } : {}) }]);
      return rpcCall(method, params ?? []);
    },
    on(event: string, listener: Listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    removeListener(event: string, listener: Listener) {
      listeners.get(event)?.delete(listener);
    },
  };
  const sdk = {
    context: {
      user: { fid, username: "you" },
      client: { clientFid: 9152, added: added(), platformType: "mobile", ...(added() && token ? { notificationDetails: details() } : {}) },
      location: byNotification ? { type: "notification", notification: { notificationId: "demo", title: "aHand", body: "" } } : embed ? { type: "cast_embed", embed, cast: { author: { fid: 1 }, hash: "0x01", text: "" } } : { type: "launcher" },
      features: { haptics: false },
    },
    ready: async () => {
      note({ ready: true });
      document.body.dataset.ready = "1";
      document.getElementById("splash")?.remove();
    },
    composeCast: async (options: unknown) => {
      note({ composeCast: options });
      return { cast: { hash: "0xcast", text: "" } };
    },
    addMiniApp: askToAdd,
    signIn: async ({ nonce }: { nonce: string }) => {
      note({ signIn: true });
      const message = [
        `${new URL(url).host} wants you to sign in with your Ethereum account:`,
        account,
        "",
        "Farcaster Auth",
        "",
        `URI: ${new URL(url).origin}/`,
        "Version: 1",
        "Chain ID: 10",
        `Nonce: ${nonce}`,
        `Issued At: ${new Date().toISOString()}`,
        "Resources:",
        `- farcaster://fid/${fid}`,
      ].join("\n");
      const hex = `0x${[...new TextEncoder().encode(message)].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
      return { message, signature: (await rpcCall("personal_sign", [hex, account])) as string, authMethod: "custody" };
    },
    getCapabilities: async () => ["wallet.getEthereumProvider", "actions.ready", "actions.composeCast"],
    getChains: async () => ["eip155:31337", "eip155:84532", "eip155:8453"],
    close: () => note({ close: true }),
    openUrl: (u: string) => note({ openUrl: u }),
    eip6963RequestProvider: () => undefined,
    updateBackState: async () => undefined,
    setPrimaryButton: () => undefined,
    impactOccurred: async () => undefined,
    notificationOccurred: async () => undefined,
    selectionChanged: async () => undefined,
  };
  document.getElementById("main")!.innerHTML = `<div class="bar"><span class="x">✕</span><span class="name">aHand</span><span class="dots">···</span></div>
    <div class="stage"><iframe id="app" allow="clipboard-read; clipboard-write; local-network-access; loopback-network"></iframe><div id="splash">🙌</div></div>`;
  const iframe = document.getElementById("app") as HTMLIFrameElement;
  const miniAppOrigin = new URL(url).origin;
  if (phone) exposeToEndpoint({ endpoint: webview(iframe, miniAppOrigin) as never, sdk: sdk as never, ethProvider: ethProvider as never, miniAppOrigin });
  else exposeToIframe({ iframe, sdk: sdk as never, ethProvider: ethProvider as never, miniAppOrigin });
  iframe.src = url;
  note({ open: url.replace(/#.*/, "#…"), embed: embed ? "cast_embed" : "launcher" });
}

/** The client with aHand closed: its own home, with nothing in it that a story needs. */
function home(): void {
  const row = `<article class="cast blank"><span class="avatar"></span><div class="body"><i></i><i></i><i class="short"></i></div></article>`;
  document.getElementById("main")!.innerHTML = `<div class="bar"><span class="name">${ru ? "Лента" : "Home"}</span></div><div class="feed">${row.repeat(6)}</div>`;
  document.body.dataset.ready = "1";
}

const client = window as unknown as { clientHome: () => void; clientNotify: (note: { title: string; body: string; target: string }) => void };
client.clientHome = () => to({ view: "home" });
/** One notification on the screen at a time, the newest: it stays until it is pressed. */
client.clientNotify = ({ title, body, target }) => {
  note({ notified: title });
  document.querySelector(".notice")?.remove();
  const notice = document.createElement("button");
  notice.className = "notice";
  notice.dataset.demo = "notice";
  notice.innerHTML = `<span class="mark">🙌</span><span class="text"><span class="top"><b>${esc(title)}</b><span>${ru ? "сейчас" : "now"}</span></span><span class="said">${esc(body)}</span></span>`;
  notice.addEventListener("click", () => to({ view: "app", app: target, by: "notification" }));
  document.body.append(notice);
};

function feed(cast: Cast): void {
  const time = new Date().toLocaleTimeString(document.documentElement.lang === "ru" ? "ru-RU" : "en-GB", { hour: "2-digit", minute: "2-digit" });
  document.getElementById("main")!.innerHTML = `<div class="bar"><span class="name">${esc(cast.open_word)}</span></div>
    <div class="feed"><article class="cast">
      <span class="avatar" style="background:${esc(cast.color)}">${esc(cast.from.slice(0, 1))}</span>
      <div class="body"><div class="who"><b>${esc(cast.from)}</b> <span class="time">· ${esc(time)}</span></div>
        <p>${esc(cast.text)}</p>
        <a class="card" data-demo="cast-card" href="#"><div class="site">aHand</div><div class="title">${esc(cast.title)}</div>${Number(cast.reward) > 0 ? `<div class="meta">${esc(cast.reward_word)} $${esc(cast.reward)}</div>` : ""}</a>
      </div></article></div>`;
  document.querySelector('[data-demo="cast-card"]')!.addEventListener("click", (event) => {
    event.preventDefault();
    // A client opens the card's page at its address; the part after # comes in the context.
    to({ view: "app", app: cast.embed.split("#")[0]!, embed: cast.embed });
  });
}

if (q.get("view") === "home") home();
else if (q.get("view") === "feed") feed(JSON.parse(q.get("cast")!) as Cast);
else app(q.get("app")!, q.get("embed") ?? undefined);
