/**
 * The robot person: one whole round on the test network through the SDK and the app's own relays,
 * as the raiser and the helper would do it. It raises a Hand, opens the link it made, answers as
 * somebody new, sends the answer to the Hand's inbox over the relays, reads it there, thanks it,
 * and looks at what Core did.
 *
 * It needs an account with a little test ETH and test USDC. The answer's payee is that account
 * itself, so each round costs its gas only. When a round breaks before the thank, its reward stays
 * in Core until the Hand's end, and anyone can then send it back. It never runs where money is real.
 */
import { newChatKey, nostrTransport, type Envelope } from "@ahand/deliver";
import {
  CoreRefused,
  approveCall,
  askSigner,
  carryFor,
  chainNow,
  checkGive,
  checkGiveOnChain,
  describeHand,
  domain as domainOf,
  encodeGive,
  encodeLive,
  expiryAfter,
  getHandFor,
  keyOfSeed,
  newSeed,
  openAddress,
  packAttachments,
  raiseCall,
  readHand,
  readLimits,
  readThank,
  replyAddressOf,
  signGive,
  signGiveWithKey,
  simulate,
  thankCall,
  toAddress,
  type Call,
  type Give,
  type LinkOptions,
} from "@ahand/sdk";
import { PUBLIC_PART_MAX_CHARS } from "@ahand/sdk/app";
import { aHandCoreAbi } from "@ahand/abi";
import { createWalletClient, erc20Abi, http, parseEventLogs, parseUnits, zeroHash, type Hex, type PublicClient, type TransactionReceipt } from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from "viem/accounts";

import { isTestnet, type AppConfig } from "../../apps/web/src/config/schema.ts";
import { need, type Found } from "./found.ts";

/** Whole units of the first listed token: a cent, which comes back with the thank. */
const REWARD = "0.01";
const DAY = 86_400;
/** How long the answer may take over the relays, in milliseconds. */
const ANSWER_MS = 60_000;

/** The secret as a key; an empty one is none. What is wrong with it is said without it. */
export function robotKey(text: string | undefined): Hex | undefined {
  const key = text?.trim();
  if (!key) return undefined;
  need(/^(0x)?[0-9a-fA-F]{64}$/.test(key), "WATCH_ROBOT_KEY is not 32 bytes of hex");
  return (key.startsWith("0x") ? key : `0x${key}`) as Hex;
}

/** Why there is no round to run, or undefined. */
export function noRound(config: Pick<AppConfig, "chain">, key: string | undefined): string | undefined {
  if (!isTestnet(config.chain)) return "skipped: the site is on a network with real money";
  if (!key) return "skipped: there is no WATCH_ROBOT_KEY";
  return undefined;
}

async function playRound(config: AppConfig, client: PublicClient, key: Hex, options: { answerMs?: number } = {}): Promise<string> {
  need(isTestnet(config.chain), "the robot person never runs where money is real");
  const account = privateKeyToAccount(key);
  const core = config.cores.canonical!;
  const token = config.tokens[0]!;
  const chainId = config.chain.id;
  const reward = parseUnits(REWARD, token.decimals);
  const wallet = createWalletClient({ account, chain: client.chain!, transport: http(client.transport.url as string) });
  const balance = () => client.readContract({ address: token.address, abi: erc20Abi, functionName: "balanceOf", args: [account.address] });
  const send = async (call: Call): Promise<TransactionReceipt> => {
    const tried = await simulate(client, call, account.address);
    if (!tried.ok) throw new CoreRefused(tried.refusal);
    const hash = await wallet.sendTransaction({ to: call.to, data: call.data, gas: (tried.gas * 13n) / 10n, account, chain: client.chain! });
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 90_000 });
    need(receipt.status === "success", "a transaction was mined and reverted");
    return receipt;
  };
  need((await balance()) >= reward, `the robot's account has less than ${REWARD} ${token.symbol}`);
  need((await client.getBalance({ address: account.address })) > 0n, "the robot's account has no ETH for gas");

  // The raiser: a Hand with an inbox, and the link to it.
  const seed = newSeed();
  const inbox = newChatKey();
  const described = describeHand(
    { mode: "unlisted", title: "Who can say that the whole round works?", inbox: inbox.pub, reply: replyAddressOf(generatePrivateKey()) },
    { publicPartMaxChars: PUBLIC_PART_MAX_CHARS },
  );
  const expiry = expiryAfter((await chainNow(client)).timestamp, DAY, (await readLimits(client, core)).maxExpiryPeriod);
  await send(approveCall(token.address, core, reward));
  const raised = await send(
    raiseCall(core, { token: token.address, reward, expiry, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK: config.defaults.payoutGasK, minClaimBps: config.defaults.minClaimBps, dataHash: described.dataHash }),
  );
  const handId = parseEventLogs({ abi: aHandCoreAbi, logs: raised.logs, eventName: "Raised" })[0]!.args.handId;
  // A node behind the one that took the raise may not have its block yet.
  const { hand } = await settled(() => readHand(client, core, handId), ({ coreHand }) => coreHand.openedAt !== 0);
  const links: LinkOptions = { canonicalCore: core, siteChain: chainId };
  const { shape, publicPart, linkPart } = described;
  const link = await encodeLive({ domain: domainOf(chainId, core), hand, signedShakes: [], seed, attachments: linkPart }, { ...links, publicPart: publicPart && packAttachments(publicPart) });
  const address = toAddress({ site: config.site, link, shape, publicPart }, links);

  // The helper: opens the link, signs an answer with a key made for this round, and sends it.
  const trusted = getHandFor({ [chainId]: client }, config.cores.trusted);
  const opened = await openAddress(address, trusted, links);
  need(opened.linkKey, "the link it made does not open as a live one");
  const helper = privateKeyToAccount(generatePrivateKey());
  const give: Give = { signer: helper.address, payee: account.address, claimBps: opened.end.claimBps, routeHash: opened.end.routeHash, dataHash: zeroHash };
  const signedGive = {
    give,
    keySig: await signGiveWithKey(opened.linkKey, opened.domain, opened.hand, give),
    giverSig: await signGive(helper, "key", opened.domain, opened.hand, give),
  };
  const giveHash = await checkGive(opened.domain, opened.hand, opened.signedShakes, signedGive, askSigner(client));
  const answer = await encodeGive({ domain: opened.domain, hand: opened.hand, signedShakes: opened.signedShakes, signedGive, attachments: carryFor(opened, "bare").linkPart }, links);
  const giveLink = toAddress({ site: config.site, link: answer, shape: "bare" }, links);

  const transport = nostrTransport(config.relays, { timeoutMs: 10_000 });
  const about = { chainId, core, handId: handId.toString() };
  let stop = () => {};
  let late: ReturnType<typeof setTimeout> | undefined;
  const arrived = new Promise<Envelope>((done, fail) => {
    const { answerMs = ANSWER_MS } = options;
    late = setTimeout(() => fail(new Error(`the answer did not arrive over the relays in ${answerMs / 1000} s`)), answerMs);
    stop = transport.listen(inbox.secret, done, undefined, { hand: about });
  });
  arrived.catch(() => {}); // it is awaited below, after the send
  let acks: string;
  let came: Envelope;
  try {
    const sent = await transport.send(inbox.pub, { v: 1, kind: "give", hand: about, giveLink });
    acks = `${sent.acks} of ${sent.of} relays`;
    came = await arrived;
  } finally {
    clearTimeout(late);
    stop();
  }
  need(came.giveLink === giveLink, "another answer arrived than the one sent");

  // The raiser again: opens what arrived, asks Core, thanks.
  const received = await openAddress(came.giveLink, trusted, links);
  need(received.signedGive, "what arrived is not an answer");
  await checkGiveOnChain(client, core, handId, received.signedShakes, received.signedGive);
  const before = await balance();
  const thanked = await send(thankCall(core, handId, received.signedShakes, received.signedGive));
  const paid = parseEventLogs({ abi: aHandCoreAbi, logs: thanked.logs, eventName: "Paid" })[0]?.args.amount;
  need(paid === reward, "the thank paid another amount than the reward");
  const thank = await settled(() => readThank(client, core, handId), (read) => read.giveHash !== zeroHash);
  need(thank.giveHash === giveHash, "Core keeps another answer than the one thanked");
  await settled(balance, (now) => now === before + reward);
  return `Hand ${handId}: raised, answered over ${acks}, thanked, the reward came back`;
}

/** Reads until `good` holds: a public RPC is many nodes, and the next one asked may be a block behind. */
async function settled<T>(read: () => Promise<T>, good: (value: T) => boolean): Promise<T> {
  for (let tries = 20; ; tries--) {
    const value = await read();
    if (good(value)) return value;
    need(tries > 1, "the chain does not show what a mined transaction did");
    await Bun.sleep(500);
  }
}

export async function robotFound(config: AppConfig, client: PublicClient, key: Hex, options?: { answerMs?: number }): Promise<Found> {
  const what = "a whole round works: raise, answer, thank";
  try {
    return { check: "robot", what, holds: true, detail: await playRound(config, client, key, options) };
  } catch (error) {
    return { check: "robot", what, holds: false, detail: (error instanceof Error ? error.message : String(error)).split("\n")[0]! };
  }
}
