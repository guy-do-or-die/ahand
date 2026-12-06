/**
 * A guarded Hand served by a mod in memory, for the tests of the helper's own card (mine.ts) and
 * the one revision (revise.ts): real links and signatures (SDK, offline), a fake chain, a fake model
 * that meets every check. Answers come by the chat key a test names.
 */
import { expect } from "bun:test";

import {
  answerData,
  answerSalt,
  domain,
  encodeGive,
  encodeGuardedLive,
  guardedWords,
  keyOfSeed,
  newSeed,
  openLink,
  signGive,
  signGiveWithKey,
  toText,
  type Give,
  type Hand,
} from "@ahand/sdk";
import { newChatKey } from "@ahand/deliver";
import { decrypt, getConversationKey } from "nostr-tools/nip44";
import { hexToBytes } from "nostr-tools/utils";
import { zeroHash, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from "viem/accounts";

import type { GuardedGive, MineBody, MinePlain, Rule } from "../src/api.ts";
import type { ModChain } from "../src/chain.ts";
import { coreEngine } from "../src/engine.ts";
import { route } from "../src/http.ts";
import { bodySigner, keysWith } from "../src/keys.ts";
import { Mod, type Config, type ServedHand } from "../src/main.ts";
import { httpAuth, sealTo } from "../src/nostr.ts";
import { publicOf } from "../src/rule.ts";
import type { Tee } from "../src/tee.ts";
import { metModel } from "./fixture.ts";

const CORE: Address = "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251";
export const CHAIN = 84532;
export const BASE = "https://mod.example";

export type Chat = ReturnType<typeof newChatKey>;

export async function stand(opts: { facts?: boolean } = {}) {
  const withFacts = opts.facts ?? true;
  const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
  const owner = privateKeyToAccount(generatePrivateKey());
  const seed = newSeed();
  const guard = privateKeyToAddress(generatePrivateKey());
  const hand: Hand = { handId: 7n, raiser: guard, token: CORE, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK: 250, minClaimBps: 8000, dataHash: zeroHash };
  const dom = domain(CHAIN, CORE);
  const options = { canonicalCore: CORE, siteChain: CHAIN };
  const live = await encodeGuardedLive({ domain: dom, hand, seed, jId: keys.jid.address }, options);
  const chain = { now: async () => ({ block: 100n, timestamp: 1_000 }), signerCodeSays: async () => false };
  const config = { mode: "operator", model: "stub", chain: { chainId: CHAIN, rpcs: [], core: CORE, factory: CORE, usdc: CORE }, relays: [], port: 0, revealAfter: "safe" } as unknown as Config;
  const engine = coreEngine({ transport: metModel(), now: () => 1_000 });
  const mod = new Mod(config, keys, chain as unknown as ModChain, {} as Tee, engine);
  const rule: Rule = {
    v: 2,
    question: "Looking for Martina, my neighbour on Augusta street in São Paulo",
    checks: [{ id: "c1", text: "Says how to reach Martina" }, { id: "c2", text: "Agrees with the years on Augusta street" }],
    slots: withFacts ? [{ id: "h1", label: "The cat's name?", kind: "name", value: "Leon", variants: [] }] : [],
    reveal: keys.n,
    deadline: 2_000,
    autoAward: withFacts,
  };
  const h: ServedHand = {
    chainId: CHAIN, handId: 7n, guard, owner: owner.address,
    terms: { modKey: keys.k.address, deadline: 2_000, modThanks: withFacts, ruleHash: zeroHash }, expiry: 99_999, hand, rule,
    publicRule: publicOf(rule),
    gate: "model",
    seeksPerson: true,
    engine: engine.newHand({ rule, handId: 7n, rewardUsd: 5 }),
    counts: { received: 0, dropped: { size: 0, route: 0, commit: 0, dup: 0, late: 0, junk: 0 } },
    links: new Set(), exact: new Map(), copies: new Map(), seq: 0, answers: new Map(), cards: [], published: new Set(), erased: false, judging: Promise.resolve(), revealTries: 0, nameStands: false, nameTries: 0,
  };
  mod.hands.set(mod.key(CHAIN, 7n), h);

  /** One answer by the chat key `chat`, its Give by a fresh account; resolves with its giveHash once every answer so far is checked. */
  const answer = async (chat: Chat, text: string, fields: Record<string, string>): Promise<Hex> => {
    const helper = privateKeyToAccount(generatePrivateKey());
    const opened = await openLink(live, async () => hand, options);
    const salt = answerSalt() as Hex;
    const g: Give = { signer: helper.address, payee: helper.address, claimBps: opened.end.claimBps, routeHash: opened.end.routeHash, dataHash: answerData(guardedWords(text, fields), salt).dataHash };
    const signedGive = { give: g, keySig: await signGiveWithKey(opened.linkKey!, dom, hand, g), giverSig: await signGive(helper, "key", dom, hand, g) };
    const link = toText(await encodeGive({ domain: dom, hand, signedShakes: opened.signedShakes, signedGive }, options));
    const env: GuardedGive = { v: 1, kind: "give", hand: { chainId: CHAIN, core: CORE, handId: "7" }, giveLink: link, text, fields, salt, replyTo: chat.pub as Hex };
    const { wrap } = sealTo(keys.n, env, chat.secret.slice(2));
    const before = new Set(h.answers.keys());
    mod.take({ id: wrap.id, size: 0, wrap } as Parameters<Mod["take"]>[0]);
    await mod.allChecked(h);
    return ([...h.answers.keys()].find((k) => !before.has(k)) ?? "0x") as Hex;
  };

  const handle = route(mod);
  /** GET /v1/mine for `give`, with a header by `signer` (none when undefined), signed for `signedFor` (default the same URL). */
  const ask = async (give: string, signer?: Chat, signedFor?: string) => {
    const url = `${BASE}/v1/mine/${CHAIN}/7?give=${give}`;
    const headers: Record<string, string> = signer ? { authorization: httpAuth(signer.secret, signedFor ?? url) } : {};
    return handle(new Request(url, { headers }));
  };
  /** The plaintext of a 200 answer, once K's signature over it holds, opened with `chat`. */
  const open = async (res: Response, chat: Chat): Promise<MinePlain & { raw: string }> => {
    const signedBody = (await res.json()) as { body: string; sig: Hex };
    expect(await bodySigner(signedBody.body, signedBody.sig)).toBe(keys.k.address);
    const body = JSON.parse(signedBody.body) as MineBody;
    expect(body).toMatchObject({ chainId: CHAIN, handId: "7" });
    const raw = decrypt(body.sealed, getConversationKey(hexToBytes(chat.secret.slice(2)), keys.n.slice(2)));
    return { ...(JSON.parse(raw) as MinePlain), raw };
  };
  return { mod, h, keys, owner, answer, ask, open };
}

export const RIGHT = { h1: "Leon" };
export const WRONG = { h1: "Murzik" };
export const words = (n: number) => `It is me, her sister. We lived on Augusta street together from 2009 to 2015 and she moved to Toronto after that, number ${n}.`;
