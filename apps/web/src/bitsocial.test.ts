import { expect, test } from "bun:test";

import { bytesToHex } from "viem";

import { offerHandPost } from "./bitsocial";

const config = {
  node: "https://node.example",
  community: "12D3KooWPSmcSCpsYVxZzwTp9sEXcRedDoS2KWfWkhdgrRV4kPrN",
};
// A test secret (bytes 1..32): its author address is the SDK test's.
const secret = bytesToHex(Uint8Array.from({ length: 32 }, (_, i) => i + 1));
const words = {
  title: "Who can review a one-page privacy notice?",
  content: "About 30 minutes.",
  link: "https://ahand.in/Ia1v_JwDIVtM",
};

function node(
  status: number,
  answer: unknown,
  seen: { url?: string; body?: any } = {},
): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    seen.url = url;
    seen.body = JSON.parse(String(init.body));
    return new Response(JSON.stringify(answer), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
}

test("the node gets the Hand's own words and link, signed by the Hand's post key, at /relay", async () => {
  const seen: { url?: string; body?: any } = {};
  const posted = await offerHandPost(config, secret, words, {
    fetch: node(201, { ok: true, cid: "QmPost" }, seen),
    now: () => 1_797_537_000_000,
  });
  expect(posted).toEqual({
    ok: true,
    id: "QmPost",
    author: "12D3KooWJ1TsijH7H5F74hfAD5XishQz3sxrmAtVY37GtNd9CqYf",
  });
  expect(seen.url).toBe("https://node.example/relay");
  const { signature, ...publication } = seen.body.publication;
  expect(publication).toEqual({
    communityPublicKey: config.community,
    protocolVersion: "1.0.0",
    timestamp: 1_797_537_000,
    ...words,
  });
  expect(signature.type).toBe("ed25519");
  expect(signature.publicKey).toBe(
    "ebVWLo/mVPlAeLES6KmLp5AfhTrmlb7X4OORC60ElmQ=",
  );
});

test("a post to a named community carries its name, signed", async () => {
  const seen: { url?: string; body?: any } = {};
  await offerHandPost({ ...config, name: "ahand.bso" }, secret, words, {
    fetch: node(201, { ok: true, cid: "QmPost" }, seen),
  });
  expect(seen.body.publication.communityName).toBe("ahand.bso");
  expect(seen.body.publication.signature.signedPropertyNames).toContain(
    "communityName",
  );
});

test("a refusal says the node's reason; a node that does not answer is unreachable", async () => {
  expect(
    await offerHandPost(config, secret, words, {
      fetch: node(422, {
        ok: false,
        stage: "pre-check",
        reason: "hand-thanked",
      }),
    }),
  ).toEqual({ ok: false, reason: "refused", detail: "hand-thanked" });
  expect(
    await offerHandPost(config, secret, words, {
      fetch: node(422, { ok: false, errors: { "0": "aHand: already-posted" } }),
    }),
  ).toEqual({ ok: false, reason: "refused", detail: "aHand: already-posted" });
  expect(
    await offerHandPost(config, secret, words, {
      fetch: node(502, "bad gateway"),
    }),
  ).toMatchObject({ ok: false, reason: "unreachable" });
  const down = (async () => {
    throw new TypeError("Failed to fetch");
  }) as unknown as typeof fetch;
  expect(await offerHandPost(config, secret, words, { fetch: down })).toEqual({
    ok: false,
    reason: "unreachable",
    detail: "Failed to fetch",
  });
});
