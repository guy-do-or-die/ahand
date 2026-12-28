import { createRemoteJWKSet, errors, jwtVerify } from "jose";

/**
 * Who asks: the access token Privy gives a person who logged in, an ES256 JWT that says for which app
 * it was made and for whom (docs.privy.io, access tokens). Checked with the app's public keys, which
 * Privy serves; no secret of Privy's is needed. The person is known here by Privy's own id alone, and
 * only a mark of the day made from it is kept (store.ts).
 */
export type WhoAsks = (token: string) => Promise<string | undefined>;

interface Jwk {
  kid?: string;
  kty?: string;
  crv?: string;
  x?: string;
  y?: string;
}

const ISSUER = "privy.io";
/** How far the two clocks may stand apart. */
const LEEWAY_S = 30;
const KEYS_KEPT_MS = 60 * 60 * 1_000;
/** An unknown key id asks for the keys again, but no more often than this: a made-up one costs one request a minute at most. */
const KEYS_AGAIN_MS = 60 * 1_000;
const KEYS_WAIT_MS = 3_000;

export const keysAddress = (appId: string) => `https://auth.privy.io/api/v1/apps/${appId}/jwks.json`;

function json(part: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Reads a token: the person's id when the token is Privy's, for this app and still good; else undefined. Throws when the keys could not be fetched. */
export function privyLogin(appId: string, options: { fetchFn?: typeof fetch; now?: () => number } = {}): WhoAsks {
  const { fetchFn = fetch, now = Date.now } = options;
  let kept: { at: number; keys: Jwk[] } | undefined;
  const keyOf = async (kid: string): Promise<Jwk | undefined> => {
    const find = () => kept?.keys.find((key) => key.kid === kid);
    const age = kept ? now() - kept.at : Infinity;
    if (age < KEYS_KEPT_MS && (find() || age < KEYS_AGAIN_MS)) return find();
    const answer = await fetchFn(keysAddress(appId), { signal: AbortSignal.timeout(KEYS_WAIT_MS) });
    if (!answer.ok) throw new Error(`Privy's keys: ${answer.status}`);
    kept = { at: now(), keys: ((await answer.json()) as { keys: Jwk[] }).keys };
    return find();
  };
  return async (token) => {
    if (token.length > 4_096) return undefined;
    const [head, body, signature, ...more] = token.split(".");
    if (!head || !body || !signature || more.length > 0) return undefined;
    const [header, claims] = [json(head), json(body)];
    if (!header || !claims || header.alg !== "ES256" || typeof header.kid !== "string") return undefined;
    const at = now() / 1_000;
    if (claims.iss !== ISSUER || claims.aud !== appId || typeof claims.sub !== "string" || claims.sub === "") return undefined;
    if (typeof claims.exp !== "number" || claims.exp + LEEWAY_S < at) return undefined;
    if (typeof claims.iat === "number" && claims.iat - LEEWAY_S > at) return undefined;
    const jwk = await keyOf(header.kid);
    if (!jwk || jwk.kty !== "EC" || jwk.crv !== "P-256" || !jwk.x || !jwk.y) return undefined;
    const key = await crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const good = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(signature, "base64url"), new TextEncoder().encode(`${head}.${body}`));
    return good ? claims.sub : undefined;
  };
}

/** Farcaster's Quick Auth server: it issues the tokens a mini app asks for (`sdk.quickAuth.getToken()`) and serves their keys. */
export const QUICK_AUTH = "https://auth.farcaster.xyz";

/** Who asks from inside a Farcaster client: the account's fid, or undefined. */
export type FarcasterAsks = (token: string) => Promise<number | undefined>;

/**
 * Reads a Quick Auth token: an RS256 JWT of Farcaster's (`iss` its server) made for this site's
 * domain (`aud`), whose subject is the account's fid. Checked with the server's public keys; an
 * expired or forged token, or one for another site, is nobody. Throws when the keys could not be fetched.
 */
export function farcasterLogin(domain: string, keys: Parameters<typeof jwtVerify>[1] = createRemoteJWKSet(new URL(`${QUICK_AUTH}/.well-known/jwks.json`), { timeoutDuration: KEYS_WAIT_MS })): FarcasterAsks {
  return async (token) => {
    if (token.length > 4_096) return undefined;
    try {
      const { payload } = await jwtVerify(token, keys as never, { issuer: QUICK_AUTH, audience: domain, clockTolerance: LEEWAY_S });
      const fid = typeof payload.sub === "number" ? payload.sub : Number(payload.sub);
      return Number.isSafeInteger(fid) && fid > 0 ? fid : undefined;
    } catch (error) {
      if (error instanceof errors.JWKSTimeout || error instanceof errors.JOSENotSupported) throw error;
      if (error instanceof errors.JOSEError) return undefined;
      throw error;
    }
  };
}
