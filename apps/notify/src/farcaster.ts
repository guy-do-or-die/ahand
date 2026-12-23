/**
 * Farcaster's side of a notification (miniapps.farcaster.xyz/docs/specification, "Notifications"):
 * a client that has the mini app added gives it `notificationDetails`, a URL and a token for one
 * person in that client; a POST of `{notificationId, title, body, targetUrl, tokens}` to that URL
 * shows the notification, and opening it opens `targetUrl` in the app. The client answers which
 * tokens it took, which are gone for good and which were over the limit (one per 30 s and 100 a day
 * per token). It must drop a second notification with the same id for the same person within a day:
 * that is the one memory of what was told, and the server has none of its own.
 *
 * The server takes the details from the page's watch (the client puts them into the mini app's
 * context), never from the webhook, so it never learns a person's fid. The URL is posted to from
 * here, so only hosts the configuration names are taken (`NOTIFY_HOSTS`), and no redirect of theirs
 * is followed.
 */

/** Hosts whose notification URL the server posts to. Farcaster's own client; others when known. */
export const NOTIFY_HOSTS = ["api.farcaster.xyz"] as const;

/** How long a client drops a notification whose id it has shown this person. */
export const DEDUPE_SECONDS = 24 * 3600;

export const LIMITS = { notificationId: 128, title: 32, body: 128, targetUrl: 1024, tokens: 100, token: 256, url: 1024 } as const;

export interface Details {
  url: string;
  token: string;
}

export interface Note {
  /** With the person's fid, the client's key for dropping a repeat within a day (`DEDUPE_SECONDS`). */
  id: string;
  title: string;
  body: string;
  /** On the mini app's own domain, exactly: another host invalidates the token. */
  targetUrl: string;
}

export interface Sent {
  successful: string[];
  /** No use here any more: the person switched notifications off, or the token is another domain's. */
  invalid: string[];
  rateLimited: string[];
  /** The request itself failed (network, an answer that is not the protocol's), or the client did not take a token for a reason that may pass: worth another try. */
  failed?: string;
  /** The request got no answer, none in time, or a failing one (5xx): the same post may go through in a moment. */
  again?: true;
}

/**
 * Why a client did not take a token, by its own names. Two mean the token is no use here any more;
 * the others are about the manifest or the address, which a client may still be reading anew (an
 * old manifest with no webhook URL, right after a release), so another try may do.
 */
const GONE = ["invalid_token", "domain_mismatch"] as const;
const REASONS = [...GONE, "no_webhook_url", "target_url_mismatch", "unknown"] as const;

/** The details as the watch names them, when they are well-formed and the URL's host is one of `hosts`. */
export function checkDetails(value: unknown, hosts: readonly string[] = NOTIFY_HOSTS): Details | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { url, token } = value as Record<string, unknown>;
  if (typeof url !== "string" || typeof token !== "string") return undefined;
  if (url.length > LIMITS.url || token.length === 0 || token.length > LIMITS.token || !/^[\x21-\x7e]+$/.test(token)) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port || !hosts.includes(parsed.hostname)) return undefined;
  return { url: parsed.href, token };
}

const cut = (value: string, max: number) => (value.length <= max ? value : `${value.slice(0, max - 1)}…`);

/** Posts one notification to one client URL for up to 100 tokens. */
export async function sendNote(details: { url: string; tokens: string[] }, note: Note, fetchFn: typeof fetch = fetch, timeoutMs = 3000): Promise<Sent> {
  const tokens = details.tokens.slice(0, LIMITS.tokens);
  const body = {
    notificationId: note.id.slice(0, LIMITS.notificationId),
    title: cut(note.title, LIMITS.title),
    body: cut(note.body, LIMITS.body),
    targetUrl: note.targetUrl,
    tokens,
  };
  if (body.targetUrl.length > LIMITS.targetUrl) throw new Error("notify: targetUrl is too long");
  try {
    const answer = await fetchFn(details.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    const parsed = (await answer.json().catch(() => undefined)) as { result?: Record<string, unknown> } | Record<string, unknown> | undefined;
    // The spec writes the three lists at the top; Farcaster's own schema wraps them in `result`.
    const result = (parsed && typeof parsed === "object" && "result" in parsed && parsed.result && typeof parsed.result === "object" ? parsed.result : parsed) as Record<string, unknown> | undefined;
    const list = (key: string) => (Array.isArray(result?.[key]) ? (result[key] as unknown[]).filter((x): x is string => typeof x === "string" && tokens.includes(x)) : undefined);
    const successful = list("successfulTokens");
    const invalid = list("invalidTokens");
    const rateLimited = list("rateLimitedTokens");
    if (!answer.ok || !successful || !invalid || !rateLimited) return { successful: [], invalid: [], rateLimited: [], failed: `answer ${answer.status}`, ...(answer.status >= 500 ? { again: true as const } : {}) };
    const failedTokens = Array.isArray(result?.failedTokens) ? (result.failedTokens as { token?: unknown; reason?: unknown }[]) : [];
    let failed: string | undefined;
    for (const { token, reason } of failedTokens) {
      if (typeof token !== "string" || !tokens.includes(token) || successful.includes(token) || invalid.includes(token)) continue;
      if (GONE.some((gone) => gone === reason)) invalid.push(token);
      else failed = REASONS.find((known) => known === reason) ?? "unknown";
    }
    return { successful, invalid, rateLimited, ...(failed ? { failed } : {}) };
  } catch (error) {
    return { successful: [], invalid: [], rateLimited: [], failed: error instanceof Error ? error.name : "error", again: true };
  }
}

/** The events a client posts to the manifest's `webhookUrl`, by name. */
export const WEBHOOK_EVENTS = ["miniapp_added", "miniapp_removed", "notifications_enabled", "notifications_disabled"] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

/**
 * The name of a webhook event (a JSON Farcaster Signature: `{header, payload, signature}`, each
 * base64url, the payload the event's JSON), or undefined for anything else. Nothing of it is kept,
 * so its signature is not checked: whoever sends a forged one changes nothing.
 */
export function webhookEventOf(value: unknown): WebhookEvent | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { header, payload, signature } = value as Record<string, unknown>;
  if (typeof header !== "string" || typeof payload !== "string" || typeof signature !== "string") return undefined;
  try {
    const event = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { event?: unknown };
    return WEBHOOK_EVENTS.find((name) => name === event.event);
  } catch {
    return undefined;
  }
}

/**
 * What a webhook body that is no event looks like, for the log: its field names and, where its
 * payload opens, the event it names. Nothing of the person in it (the token, the fid) is said.
 */
export function webhookShapeOf(value: unknown): string {
  const word = (x: unknown) => (typeof x === "string" ? x.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) : typeof x);
  if (!value || typeof value !== "object" || Array.isArray(value)) return `a ${Array.isArray(value) ? "list" : typeof value}`;
  const fields = Object.keys(value).slice(0, 8).map(word).join(",");
  const { payload } = value as Record<string, unknown>;
  if (typeof payload !== "string") return `fields ${fields}, payload ${payload === undefined ? "absent" : typeof payload}`;
  try {
    const opened = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Record<string, unknown>;
    return `fields ${fields}, event ${word(opened?.event)}`;
  } catch {
    return `fields ${fields}, payload does not open`;
  }
}
