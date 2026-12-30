/**
 * A link handed over in a messenger: before a persona opens a link someone sent them, their phone
 * shows a plain chat with that person, the message and the link's preview card, and the persona
 * taps the link, so a show reads as people do it. The chat is no real messenger's: no name, logo
 * or look of one, only the app's own type and tokens. It is served on the site's own origin by a
 * route (it never reaches the server), so the app's stylesheets and fonts load, and the tap is an
 * ordinary navigation to the link.
 */
import type { Page } from "@playwright/test";

import { LANG } from "./lang";

const PATH = "/__demo-chat";

/** The app's stylesheets as the site's index.html links them, read once per site. */
const stylesOf = new Map<string, Promise<string[]>>();
function styles(site: string): Promise<string[]> {
  if (!stylesOf.has(site)) {
    stylesOf.set(
      site,
      fetch(new URL("/", site))
        .then((r) => r.text())
        .then((html) => [...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => m[1]!))
        .catch(() => []),
    );
  }
  return stylesOf.get(site)!;
}

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export interface Message {
  /** The sender's name in the show's language, and their badge colour. */
  from: string;
  color: string;
  /** The link as it was copied, and what its preview card says. */
  link: string;
  title: string;
  reward: string;
}

const WORDS = {
  en: { hello: "Hi! Do you know anyone who could help? Here's the link:", reward: "Reward", today: "Today", typing: "Message" },
  ru: { hello: "Привет! Может, знаешь, кто поможет? Вот ссылка:", reward: "Награда", today: "Сегодня", typing: "Сообщение" },
}[LANG];

function chatHtml(m: Message, css: string[]): string {
  const time = new Date().toLocaleTimeString(LANG === "ru" ? "ru-RU" : "en-GB", { hour: "2-digit", minute: "2-digit" });
  return `<!doctype html><html lang="${LANG}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(m.from)}</title>
${css.map((href) => `<link rel="stylesheet" href="${href}">`).join("\n")}
<style>
  html, body { margin: 0; height: 100%; }
  body { display: flex; flex-direction: column; background: var(--sunken, #efefea); color: var(--ink, #101014); font-family: var(--font-device, system-ui), sans-serif; }
  .top { display: flex; align-items: center; gap: 12px; padding: 14px 16px; background: var(--paper, #fafaf7); border-bottom: var(--bw-hair, 1px) solid var(--ink-a12, #0002); }
  .back { font-size: 22px; color: var(--ink-a60, #666); }
  .avatar { width: 38px; height: 38px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-weight: 700; background: ${m.color}; }
  .who { font-weight: 700; font-size: 17px; }
  .feed { flex: 1; display: flex; flex-direction: column; justify-content: flex-end; gap: 10px; padding: 16px 12px; }
  .day { align-self: center; font-size: 12px; color: var(--ink-a60, #666); }
  .bubble { align-self: flex-start; max-width: 84%; background: var(--paper, #fff); border-radius: 18px 18px 18px 6px; padding: 10px 12px 8px; font-size: 16px; line-height: 1.35; }
  .bubble a { color: var(--ink, #101014); word-break: break-all; }
  .card { display: block; margin-top: 8px; padding: 10px 12px; border-radius: 12px; background: var(--sunken, #efefea); text-decoration: none; color: inherit; }
  .card .site { font-size: 13px; font-weight: 700; }
  .card .title { font-size: 15px; font-weight: 700; margin-top: 2px; }
  .card .meta { font-size: 13px; color: var(--ink-a60, #666); margin-top: 2px; }
  .time { text-align: right; font-size: 11px; color: var(--ink-a60, #666); margin-top: 4px; }
  .field { margin: 0 12px 96px; padding: 12px 16px; border-radius: 999px; background: var(--paper, #fff); color: var(--ink-a45, #999); }
</style></head><body>
<div class="top"><span class="back">‹</span><span class="avatar">${esc(m.from.slice(0, 1))}</span><span class="who">${esc(m.from)}</span></div>
<div class="feed">
  <div class="day">${WORDS.today}</div>
  <div class="bubble">${esc(WORDS.hello)}<br><a href="${esc(m.link)}" data-demo="chat-link">${esc(m.link.length > 64 ? `${m.link.slice(0, 64)}…` : m.link)}</a>
    <a class="card" href="${esc(m.link)}"><div class="site">aHand</div><div class="title">${esc(m.title)}</div>${Number(m.reward) > 0 ? `<div class="meta">${WORDS.reward} $${esc(m.reward)}</div>` : ""}</a>
    <div class="time">${time}</div>
  </div>
</div>
<div class="field">${WORDS.typing}</div>
</body></html>`;
}

/** Shows `page` the chat with the message; returns the link to tap. */
export async function showChat(page: Page, site: string, m: Message): Promise<void> {
  const at = new URL(PATH, site).href;
  const css = await styles(site);
  await page.context().unroute(at).catch(() => undefined);
  await page.context().route(at, (route) => route.fulfill({ contentType: "text/html; charset=utf-8", body: chatHtml(m, css) }));
  await page.goto(at);
}
