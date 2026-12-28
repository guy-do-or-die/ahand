import { describe, expect, test } from "bun:test";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";

import { farcasterLogin, QUICK_AUTH } from "../src/login.ts";

/** Quick Auth tokens as Farcaster's server makes them (RS256, `iss` its server, `aud` the site, `sub` the fid), signed here with a key of the test's own. */
describe("who asks from inside a Farcaster client", async () => {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  const keys = createLocalJWKSet({ keys: [jwk] });
  const other = await generateKeyPair("RS256");
  const token = (claims: Record<string, unknown> = {}, key = privateKey, iss = QUICK_AUTH, ttl = "1h") =>
    new SignJWT({ ...claims }).setProtectedHeader({ alg: "RS256", kid: "k1" }).setIssuer(iss).setAudience((claims.aud as string) ?? "ahand.in").setSubject(String(claims.sub ?? 6841)).setIssuedAt().setExpirationTime(ttl).sign(key);
  const who = farcasterLogin("ahand.in", keys);

  test("a token of Farcaster's for this site is its account's fid", async () => {
    expect(await who(await token())).toBe(6841);
  });

  test("another site's, another issuer's, a forged, an expired or a made-up token is nobody", async () => {
    expect(await who(await token({ aud: "other.example" }))).toBeUndefined();
    expect(await who(await token({}, privateKey, "https://auth.example"))).toBeUndefined();
    expect(await who(await token({}, other.privateKey))).toBeUndefined();
    expect(await who(await token({}, privateKey, QUICK_AUTH, "-2m"))).toBeUndefined();
    expect(await who(await token({ sub: "x" }))).toBeUndefined();
    expect(await who("not.a.token")).toBeUndefined();
    expect(await who("a".repeat(5_000))).toBeUndefined();
  });
});
