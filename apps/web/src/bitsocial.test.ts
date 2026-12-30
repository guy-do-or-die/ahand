import { expect, test } from "bun:test";

import { bytesToHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { publicKeyOf } from "@ahand/deliver";
import { bitsocialAuthorOf, signHandComment, signRaiserMark } from "@ahand/sdk";

import { claimOf, listedHands, offerHandPost, sayComment, threadOf } from "./bitsocial";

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
  terms: { reward: 5_000_000n, decimals: 6, expiry: 1_800_000_000 },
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
    title: words.title,
    // Who reads it there sees no card: the reward and the term go first.
    content: "Reward $5 · open until 15 Jan 2027\n\nAbout 30 minutes.",
    link: words.link,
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

const core = "0x00000000000000000000000000000000000000aa";
const hand = { chainId: 84532, core, handId: "62" } as const;
const key = `84532/${core}/62`;
const inboxSecret = `0x${"22".repeat(32)}` as const;
const inbox = publicKeyOf(inboxSecret);
const entry = "QmSkN2Nxdu9vYBAQCJVHomhizdRVHWHKSf93sov7vD4Ptq";

test("the board is Hands by number, their paths on this site and nothing that leads away", async () => {
  const seen: { url?: string } = {};
  const good = { hand: key, post: entry, link: "/Ia1v_JwDIVtM", address: "/62?d=AA", comments: 2 };
  const answer = { hands: [good, { ...good, link: "https://elsewhere.example/x" }, { ...good, address: "//elsewhere.example" }, { ...good, hand: "84532/nothing/62" }, null] };
  const read = (async (url: string) => ((seen.url = url), Response.json(answer))) as unknown as typeof fetch;
  expect(await listedHands(config, { fetch: read })).toEqual([{ hand, link: good.link, address: good.address, comments: 2 }]);
  expect(await listedHands(config, { fetch: (async () => Response.json({ ...answer, thanked: [{ ...good, hand: `84532/${core}/3` }] })) as unknown as typeof fetch })).toEqual([
    { hand, link: good.link, address: good.address, comments: 2 },
    { hand: { ...hand, handId: "3" }, link: good.link, address: good.address, comments: 2, thanked: true },
  ]);
  expect(seen.url).toBe("https://node.example/hands");
  await expect(listedHands(config, { fetch: (async () => new Response("no", { status: 502 })) as unknown as typeof fetch })).rejects.toThrow("502");
});

test("a thread shows the comments their authors signed, and calls raiser only whom the Hand's inbox key names", async () => {
  const at = { communityPublicKey: config.community, postCid: entry };
  const other = `0x${"33".repeat(32)}` as const;
  const by = (from: `0x${string}`, content: string, timestamp: number) => signHandComment(from, { ...at, content, timestamp });
  const mark = signRaiserMark(inboxSecret, { chainId: 84532, core, handId: 62n, author: bitsocialAuthorOf(secret).address });
  const answer = {
    listed: true,
    post: entry,
    open: true,
    comments: [
      { id: "2", publication: by(secret, "Sunday, at noon.", 20), raiser: mark },
      { id: "1", publication: by(other, "Which day?", 10) },
      { id: "3", publication: by(other, "I am the raiser", 30), raiser: mark },
      { id: "4", publication: { ...by(other, "Send a dollar first", 40), content: "changed" } },
    ],
  };
  const thread = await threadOf(config, hand, inbox, { fetch: (async () => Response.json(answer)) as unknown as typeof fetch });
  expect(thread).toMatchObject({ entry, open: true, count: answer.comments.length, last: answer.comments.at(-1)!.id });
  expect(thread!.comments.map(({ id, text, raiser }) => [id, text, raiser])).toEqual([
    ["1", "Which day?", false],
    ["2", "Sunday, at noon.", true],
    ["3", "I am the raiser", false],
  ]);
  expect(await threadOf(config, hand, inbox, { fetch: (async () => Response.json({ listed: false })) as unknown as typeof fetch })).toBeUndefined();
});

test("a comment goes signed by its own key, and carries the raiser's mark only when the raiser writes", async () => {
  const seen: { url?: string; body?: any } = {};
  const took = node(201, { ok: true, cid: "QmComment" }, seen);
  expect(await sayComment(config, hand, entry, "Which day?", { secret }, { fetch: took })).toEqual({ ok: true, id: "QmComment", author: bitsocialAuthorOf(secret).address });
  expect(seen.url).toBe("https://node.example/comment");
  expect(seen.body.publication).toMatchObject({ content: "Which day?", parentCid: entry, postCid: entry });
  expect(seen.body.raiser).toBeUndefined();
  await sayComment(config, hand, entry, "Sunday.", { secret, inboxSecret }, { fetch: took });
  expect(seen.body.raiser).toMatch(/^0x[0-9a-f]+$/);
});

test("a 👎's why goes with its place, and the place comes back on the comment only where the node names one", async () => {
  const seen: { url?: string; body?: any } = {};
  const place = { tx: `0x${"ab".repeat(32)}` as const, log: 3 };
  await sayComment(config, hand, entry, "👎 ghosted", { secret }, { fetch: node(201, { ok: true, cid: "QmWhy" }, seen) }, place);
  expect(seen.body.down).toEqual(place);
  const comments = [
    { id: "1", publication: seen.body.publication, down: place },
    { id: "2", publication: seen.body.publication, down: { tx: "0x12", log: 3 } },
  ];
  const thread = await threadOf(config, hand, inbox, { fetch: (async () => Response.json({ listed: true, post: entry, open: false, comments })) as unknown as typeof fetch });
  expect(thread!.comments.map((one) => one.down)).toEqual([place, undefined]);
  await sayComment(config, hand, entry, "Which day?", { secret }, { fetch: node(201, { ok: true, cid: "QmComment" }, seen) });
  expect(seen.body.down).toBeUndefined();
});

test("a name on a comment is the account's own word for that comment's key, and is read back as that account", async () => {
  const me = privateKeyToAccount(`0x${"44".repeat(32)}`);
  const seen: { url?: string; body?: any } = {};
  const claim = claimOf(secret, me.address, () => 7_000);
  const wallet = claim.read(await me.signMessage({ message: claim.text }))!;
  await sayComment(config, hand, entry, "I play.", { secret, name: "mila.eth", wallet }, { fetch: node(201, { ok: true, cid: "QmComment" }, seen) });
  // The name goes along for other clients to write; here only the account is believed.
  expect(seen.body.publication.author).toMatchObject({ displayName: "mila.eth", wallets: { eth: { address: me.address, timestamp: 7 } } });
  const thread = await threadOf(config, hand, inbox, { fetch: (async () => Response.json({ listed: true, post: entry, open: true, comments: [{ id: "1", publication: seen.body.publication }] })) as unknown as typeof fetch });
  expect(thread!.comments[0]).toMatchObject({ account: me.address, raiser: false });
  // Another account's answer puts no name on it.
  expect(claim.read(await privateKeyToAccount(`0x${"55".repeat(32)}`).signMessage({ message: claim.text }))).toBeUndefined();
});
