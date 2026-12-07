/**
 * A stand-in Farcaster client, bundled into the page farcaster.ts serves: the persona's phone in a
 * show of the mini app. It answers the mini app SDK with Farcaster's own host library, so the app
 * runs as it does in a client: `ready`, `context` (opened from the launcher, or from a cast's card
 * with the cast's link), `composeCast` (kept in `window.hostLog`, not cast) and an EIP-1193 wallet
 * over the stand's unlocked anvil account. Its look is no real client's: a plain bar over the app,
 * and a plain feed with one cast.
 *
 *   ?view=app&app=<url>&rpc=<anvil>&account=<address>[&embed=<cast link>]
 *   ?view=feed&cast=<json: from, color, text, embed, title, reward>&rpc=…&account=…
 */
import { exposeToIframe } from "@farcaster/miniapp-host";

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
      if (method === "eth_sendTransaction") return rpcCall(method, [{ ...(params?.[0] as object), from: account }]);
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
      user: { fid: 4242, username: "you" },
      client: { clientFid: 9152, added: false, platformType: "mobile" },
      location: embed ? { type: "cast_embed", embed, cast: { author: { fid: 1 }, hash: "0x01", text: "" } } : { type: "launcher" },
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
  exposeToIframe({ iframe, sdk: sdk as never, ethProvider: ethProvider as never, miniAppOrigin: new URL(url).origin });
  iframe.src = url;
  note({ open: url.replace(/#.*/, "#…"), embed: embed ? "cast_embed" : "launcher" });
}

function feed(cast: Cast): void {
  const time = new Date().toLocaleTimeString(document.documentElement.lang === "ru" ? "ru-RU" : "en-GB", { hour: "2-digit", minute: "2-digit" });
  document.getElementById("main")!.innerHTML = `<div class="bar"><span class="name">${esc(cast.open_word)}</span></div>
    <div class="feed"><article class="cast">
      <span class="avatar" style="background:${esc(cast.color)}">${esc(cast.from.slice(0, 1))}</span>
      <div class="body"><div class="who"><b>${esc(cast.from)}</b> <span class="time">· ${esc(time)}</span></div>
        <p>${esc(cast.text)}</p>
        <a class="card" data-demo="cast-card" href="#"><div class="site">aHand</div><div class="title">${esc(cast.title)}</div><div class="meta">${esc(cast.reward_word)} $${esc(cast.reward)}</div></a>
      </div></article></div>`;
  document.querySelector('[data-demo="cast-card"]')!.addEventListener("click", (event) => {
    event.preventDefault();
    // A client opens the card's page at its address; the part after # comes in the context.
    const next = new URLSearchParams({ view: "app", app: cast.embed.split("#")[0]!, embed: cast.embed, rpc, account });
    location.search = next.toString();
  });
}

if (q.get("view") === "feed") feed(JSON.parse(q.get("cast")!) as Cast);
else app(q.get("app")!, q.get("embed") ?? undefined);
