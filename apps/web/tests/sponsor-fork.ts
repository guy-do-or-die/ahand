/**
 * Gas paid by aHand, whole, on a local fork of a real network (docs/sponsor.md):
 *
 *   bun apps/web/tests/sponsor-fork.ts                    # Base Sepolia, where Core stands
 *   FORK_URL=… FORK_CHAIN=8453 bun apps/web/tests/sponsor-fork.ts
 *
 * The app's own send (wallet/send.ts, wallet/freeop.ts) and the sponsor server's own handler
 * (apps/sponsor) over HTTP, with the real EntryPoint, account and Core of the fork: a person with no
 * ether and no USDC raises a Hand with no reward and thanks for it. Then everything that server must
 * not pay for, asked with a good login. Nothing reaches the forked network: the server's node is anvil.
 * The day's store is the one in memory, and Privy's keys are made here.
 */
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";

import { coreOf, usdcGasOf, usdcOf } from "@ahand/abi";
import {
  answerData,
  CORE_ABI,
  describeHand,
  domain,
  encodeGive,
  encodeLive,
  keyOfSeed,
  newSeed,
  openAddress,
  packAttachments,
  raiseCall,
  readHand,
  fundCall,
  signGive,
  signGiveWithKey,
  thankCall,
  toAddress,
  walletKind,
  type Call,
  type Give,
} from "@ahand/sdk";
import { concat, createPublicClient, encodeAbiParameters, encodeFunctionData, erc20Abi, formatEther, http, keccak256, numberToHex, parseAbi, parseEther, parseEventLogs, type Address, type EIP1193Provider, type Hex, type PublicClient } from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress, type PrivateKeyAccount } from "viem/accounts";

import { viemChain } from "../../sponsor/src/chain.ts";
import { privyLogin } from "../../sponsor/src/login.ts";
import { sponsorFunction } from "../../sponsor/src/sponsor.ts";
import { dayKey, dayOf } from "../../sponsor/src/store.ts";
import { memoryStore } from "../../sponsor/tests/store.ts";
import { freePorts, type FreeRoute } from "../src/wallet/freeop";
import { spentOf } from "../src/screens/thank/model";
import { sendCalls, type SendResult, type SignedInWallet } from "../src/wallet/send";
import type { GasOwner } from "../src/wallet/userop";

const CHAIN = Number(process.env.FORK_CHAIN ?? 84532);
const URL_OF_FORK = process.env.FORK_URL ?? "https://sepolia.base.org";
const PORT = Number(process.env.FORK_PORT ?? 28_555);
const RPC = `http://127.0.0.1:${PORT}`;
const APP = "anapp";

const core = (process.env.FORK_CORE ?? coreOf(CHAIN)) as Address;
const gas = usdcGasOf(CHAIN)!;
const usdc = usdcOf(CHAIN)!.address;

const text = (value: unknown) => JSON.stringify(value, (_, v: unknown) => (typeof v === "bigint" ? String(v) : v));
let failed = 0;
function check(what: string, good: boolean, more = ""): void {
  if (!good) failed++;
  console.log(`${good ? "ok  " : "FAIL"} ${what}${more ? `  (${more})` : ""}`);
}

const anvil = spawn(join(homedir(), ".foundry/bin/anvil"), ["--fork-url", URL_OF_FORK, "--port", String(PORT), "--silent"], { stdio: "inherit" });
const client = createPublicClient({ transport: http(RPC), pollingInterval: 50 }) as PublicClient;
for (let i = 0; i < 120; i++) {
  if (await client.getBlockNumber().then(() => true, () => false)) break;
  await Bun.sleep(250);
}

/* ── the server: its own account, a store in memory, a login of this script's own ── */
const payer = privateKeyToAccount(generatePrivateKey());
const PURSE = parseEther("1");
const rpc = (method: string, params: unknown[]) => client.request({ method, params } as never) as Promise<unknown>;
await rpc("anvil_setBalance", [payer.address, numberToHex(PURSE)]);
const store = memoryStore();
const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
const jwk = { ...(await crypto.subtle.exportKey("jwk", pair.publicKey)), kid: "k" };
const whoAsks = privyLogin(APP, { fetchFn: (async () => Response.json({ keys: [jwk] })) as unknown as typeof fetch });
async function tokenOf(sub: string, more: Record<string, unknown> = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1_000);
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const text = `${part({ alg: "ES256", typ: "JWT", kid: "k" })}.${part({ iss: "privy.io", aud: APP, sub, iat: now, exp: now + 3_600, ...more })}`;
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(text));
  return `${text}.${Buffer.from(signature).toString("base64url")}`;
}
const lines: string[] = [];
// anvil asks a whole gwei for a tip, some two hundred times Base's price: the day here is as much larger.
const DAY = 200_000_000;
let dayGwei = DAY;
let nodes = [RPC];
/** How far ahead of the clock the server's day is: a person's next raise is the next day's. */
let ahead = 0;
/** SPONSOR_RAISES=off: 0. */
let raisesGwei: number | undefined;
const make = () =>
  sponsorFunction({
    core,
    entryPoint: gas.entryPoint,
    whoAsks,
    dayGwei,
    mostGwei: DAY,
    now: () => Date.now() + ahead,
    ...(raisesGwei === undefined ? {} : { raisesGwei }),
    log: (line) => void lines.push(line),
    paying: { chain: viemChain({ chainId: CHAIN, rpcUrls: nodes, core, entryPoint: gas.entryPoint, implementation: gas.account }, payer), store: store.command, secret: "a secret of this run" },
  });
let handle = make();
const front = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => handle(request) });
const route: FreeRoute = { chainId: CHAIN, server: `${front.url.origin}/api/sponsor`, gas };

/* ── a person as Privy keeps one: signatures alone, and no money ── */
function ownerOf(account: PrivateKeyAccount): GasOwner {
  const request = async ({ method, params }: { method: string; params: [string, string] }) => {
    if (method === "eth_signTypedData_v4") return account.signTypedData(JSON.parse(params[1]) as never);
    if (method === "personal_sign") return account.signMessage({ message: { raw: params[0] as Hex } });
    throw new Error(`asked for ${method}`);
  };
  return { address: account.address, provider: { request } as unknown as EIP1193Provider, signAuthorization: (asked) => account.signAuthorization(asked) as never };
}
const env = { client, chainId: CHAIN, tick: () => Bun.sleep(100) };
const nobodysWallet = (account: PrivateKeyAccount) => ({ account, getCapabilities: async () => ({}), sendTransaction: () => Promise.reject(new Error("the wallet was asked for a transaction")) }) as unknown as SignedInWallet;

async function sendFree(account: PrivateKeyAccount, call: Call, token: string): Promise<SendResult> {
  const owner = ownerOf(account);
  return sendCalls(env, nobodysWallet(account), [call], { noBatches: true, free: { route, ports: () => freePorts(client, owner, route, token) } });
}

const now = Number((await client.getBlock()).timestamp);
function raiseOf(reward = 0n) {
  const seed = newSeed();
  const words = describeHand({ mode: "unlisted", title: "Who can fix a 1962 accordion?" });
  const call = raiseCall(core, { token: usdc, reward, expiry: now + 30 * 86_400, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK: 250, minClaimBps: 7_000, dataHash: words.dataHash });
  return { seed, words, call };
}

/** Another person's answer, and the raiser's thanks for it. */
async function thankOf(handId: bigint, made: ReturnType<typeof raiseOf>): Promise<Call> {
  const giver = privateKeyToAccount(generatePrivateKey());
  const site = "https://ahand.example";
  const getHand = async () => (await readHand(client, core, handId)).hand;
  const publicPart = made.words.publicPart && packAttachments(made.words.publicPart);
  const link = await encodeLive({ domain: domain(CHAIN, core), hand: await getHand(), signedShakes: [], seed: made.seed, attachments: made.words.linkPart }, { publicPart });
  const held = await openAddress(toAddress({ site, link, shape: made.words.shape, publicPart: made.words.publicPart }), getHand as never);
  const answer = answerData("Bring it on Friday.");
  const give: Give = { signer: giver.address, payee: giver.address, claimBps: held.end.claimBps, routeHash: held.end.routeHash, dataHash: answer.dataHash };
  const signedGive = { give, keySig: await signGiveWithKey(held.linkKey!, held.domain, held.hand, give), giverSig: await signGive(giver, await walletKind(client, giver.address), held.domain, held.hand, give) };
  await encodeGive({ domain: held.domain, hand: held.hand, signedShakes: [], signedGive });
  return thankCall(core, handId, [], signedGive);
}

const paidSoFar = async () => PURSE - (await client.getBalance({ address: payer.address }));
const raisedIn = (result: SendResult) => (result.ok ? parseEventLogs({ abi: CORE_ABI, eventName: "Raised", logs: result.receipt.logs })[0]?.args : undefined);

/** One operation signed by the person and posted by hand, changed before or after it is signed. */
async function post(account: PrivateKeyAccount, call: Call, token: string | undefined, change: { callData?: Hex; before?: Record<string, unknown>; after?: Record<string, unknown> } = {}) {
  const ports = await freePorts(client, ownerOf(account), route, token ?? "");
  const before = await ports.read();
  const authorization = before.code && before.code !== "0x" ? undefined : await ports.signAuthorization(before.txNonce);
  const op = {
    sender: account.address,
    nonce: before.opNonce,
    callData: change.callData ?? (await ports.callData(call)),
    callGasLimit: 300_000n,
    verificationGasLimit: 100_000n,
    preVerificationGas: 0n,
    maxFeePerGas: 0n,
    maxPriorityFeePerGas: 0n,
    ...(authorization ? { authorization, factory: "0x7702" as Address, factoryData: "0x" as Hex } : {}),
    ...change.before,
  };
  const signature = await ports.signOp(op as never);
  const { authorization: auth, ...rest } = op as typeof op & { authorization?: { address: Address; chainId: number; nonce: number; r: Hex; s: Hex; yParity: number } };
  const hex = Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, typeof value === "bigint" ? numberToHex(value) : value]));
  const wire = {
    ...hex,
    signature,
    ...(auth ? { eip7702Auth: { address: auth.address, chainId: numberToHex(auth.chainId), nonce: numberToHex(auth.nonce), r: auth.r, s: auth.s, yParity: numberToHex(auth.yParity) } } : {}),
    ...change.after,
  };
  const answer = await fetch(route.server, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_sendUserOperation", params: [wire, gas.entryPoint] }),
  });
  return { status: answer.status, body: answer.ok ? ((await answer.json()) as { result?: Hex; error?: { message: string } }) : {}, wire };
}

try {
  check("the server says it is open", ((await (await fetch(route.server)).json()) as { raise: boolean }).raise);

  const person = privateKeyToAccount(generatePrivateKey());
  const token = await tokenOf("did:privy:one");
  check("the person has no ether and no USDC", (await client.getBalance({ address: person.address })) === 0n && (await client.readContract({ address: usdc, abi: erc20Abi, functionName: "balanceOf", args: [person.address] })) === 0n);

  const first = raiseOf();
  let before = await paidSoFar();
  const raised = await sendFree(person, first.call, token);
  const hand = raisedIn(raised);
  check("a first free Hand goes up, delegation and all", raised.ok && hand?.raiser === person.address, raised.ok ? `${raised.receipt.gasUsed} gas, ${formatEther((await paidSoFar()) - before)} ETH from aHand` : text(raised));

  before = await paidSoFar();
  const thanks = await thankOf(hand!.handId, first);
  const thanked = await sendFree(person, thanks, token);
  check("the thanks for it goes too", thanked.ok, thanked.ok ? `${thanked.receipt.gasUsed} gas, ${formatEther((await paidSoFar()) - before)} ETH from aHand` : text(thanked));
  check("its receipt says who paid", thanked.ok && spentOf(thanked.receipt, { raiser: person.address, entryPoint: gas.entryPoint }).byAHand === true && spentOf(thanked.receipt, { raiser: payer.address, entryPoint: gas.entryPoint }).byAHand === undefined);
  check("the Hand is closed", (await readHand(client, core, hand!.handId)).coreHand.closedAt !== 0);

  const sameDay = await post(person, raiseOf().call, token);
  check("a second free Hand the same day is refused, though the first is thanked", /person's day/.test(sameDay.body.error?.message ?? ""), sameDay.body.error?.message);
  ahead = 86_400_000;
  before = await paidSoFar();
  const second = await sendFree(person, raiseOf().call, token);
  check("the next day a second Hand goes up, with no delegation", second.ok, second.ok ? `${second.receipt.gasUsed} gas, ${formatEther((await paidSoFar()) - before)} ETH from aHand` : text(second));
  check("the person still has nothing, and paid nothing", (await client.getBalance({ address: person.address })) === 0n);

  /* ── what it must not pay for ── */
  const refused = async (what: string, asked: ReturnType<typeof post>, why: RegExp) => {
    const had = await paidSoFar();
    const { body } = await asked;
    check(`refused: ${what}`, body.error !== undefined && why.test(body.error.message) && (await paidSoFar()) === had, body.error?.message ?? `answered ${body.result}`);
  };
  const fresh = () => privateKeyToAccount(generatePrivateKey());
  const good = await tokenOf("did:privy:two");
  const free = raiseOf().call;
  await refused("no login", post(fresh(), free, undefined), /logged in/);
  await refused("a login for another app", post(fresh(), free, await tokenOf("did:privy:two", { aud: "another" })), /logged in/);
  await refused("a login that ended", post(fresh(), free, await tokenOf("did:privy:two", { exp: Math.floor(Date.now() / 1_000) - 60 })), /logged in/);
  await refused("a login with another's signature", post(fresh(), free, `${good.slice(0, -10)}AAAAAAAAAA`), /logged in/);
  await refused("a Hand with a reward", post(fresh(), raiseOf(1n).call, good), /has a reward/);
  await refused("another contract", post(fresh(), { to: usdc, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [person.address, 1n] }) }, good), /not a call to Core/);
  await refused("another call to Core", post(fresh(), fundCall(core, hand!.handId, 1n), good), /not a raise or a thanks/);
  const batch = encodeFunctionData({ abi: parseAbi(["function executeBatch((address target, uint256 value, bytes data)[] calls)"]), functionName: "executeBatch", args: [[{ target: core, value: 0n, data: free.data }, { target: core, value: 0n, data: free.data }]] });
  await refused("two calls at once", post(fresh(), free, good, { callData: batch }), /not one call/);
  const plain = encodeFunctionData({ abi: parseAbi(["function execute(address target, uint256 value, bytes data)"]), functionName: "execute", args: [core, 0n, free.data] });
  await refused("a long tail after the call", post(fresh(), free, good, { callData: concat([plain, `0x${"00".repeat(65)}`]) }), /not one call/);
  await refused("ether sent along", post(fresh(), free, good, { callData: encodeFunctionData({ abi: parseAbi(["function execute(address target, uint256 value, bytes data)"]), functionName: "execute", args: [core, 1n, free.data] }) }), /ether/);
  await refused("a gas limit past the bound", post(fresh(), free, good, { before: { callGasLimit: 300_001n } }), /too high/);
  await refused("a fee of the operation's own", post(fresh(), free, good, { before: { maxFeePerGas: 1n } }), /fee/);
  await refused("a paymaster", post(fresh(), free, good, { after: { paymaster: gas.paymaster } }), /not an operation/);
  await refused("a call changed after it was signed", post(fresh(), free, good, { after: { callGasLimit: "0x493df" } }), /refuses the operation/);
  await refused("a delegation to another contract", (async () => {
    const account = fresh();
    const authorization = await account.signAuthorization({ contractAddress: usdc, chainId: CHAIN, nonce: 0 });
    return post(account, free, good, { before: { authorization } });
  })(), /another contract/);
  await refused("a delegation good on every network", (async () => {
    const account = fresh();
    const authorization = await account.signAuthorization({ contractAddress: gas.account, chainId: 0, nonce: 0 });
    return post(account, free, good, { before: { authorization } });
  })(), /another network/);
  await refused("a delegation of someone else's", (async () => {
    const authorization = await fresh().signAuthorization({ contractAddress: gas.account, chainId: CHAIN, nonce: 0 });
    return post(fresh(), free, good, { before: { authorization } });
  })(), /not the sender's/);
  await refused("a raise Core would refuse (it ended before it began)", post(fresh(), raiseCall(core, { token: usdc, reward: 0n, expiry: 1, rootKey: person.address, payoutGasK: 250, minClaimBps: 7_000, dataHash: `0x${"11".repeat(32)}` }), good), /would fail/);
  await refused("another thanks for a Hand whose thanks was paid for", post(person, thanks, token), /paid for already/);

  ahead = 2 * 86_400_000;
  const third = raiseOf();
  const owner3 = raisedIn(await sendFree(person, third.call, token))!;
  // A stranger with a free Hand of their own, whose thanks aHand would pay.
  const stranger = fresh();
  check("a stranger's own free Hand goes up", (await sendFree(stranger, raiseOf().call, good)).ok);
  await refused("the thanks for another's Hand", (async () => post(stranger, await thankOf(owner3.handId, third), good))(), /another's/);
  // A Hand raised with none, whose raiser added a reward since. USDC's balances stand in slot 9 of Circle's contract.
  const rich = fresh();
  await rpc("anvil_setBalance", [rich.address, numberToHex(parseEther("1"))]);
  await rpc("anvil_setStorageAt", [usdc, keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [rich.address, 9n])), numberToHex(1_000_000n, { size: 32 })]);
  const plainly = async (call: Pick<Call, "to" | "data">) => {
    const raw = await rich.signTransaction({ chainId: CHAIN, type: "eip1559", to: call.to, data: call.data, gas: 400_000n, nonce: await client.getTransactionCount({ address: rich.address }), maxFeePerGas: 10n ** 11n, maxPriorityFeePerGas: 1n });
    const hash = await client.sendRawTransaction({ serializedTransaction: raw });
    let done;
    for (let i = 0; i < 60 && !done; i++) {
      await Bun.sleep(100);
      done = await client.getTransactionReceipt({ hash }).catch(() => undefined);
    }
    if (!done) throw new Error("a plain transaction is not in a block");
    if (done.status !== "success") throw new Error("a plain transaction failed");
    return done;
  };
  const fourth = raiseOf();
  const funded = parseEventLogs({ abi: CORE_ABI, eventName: "Raised", logs: (await plainly(fourth.call)).logs })[0]!.args.handId;
  await plainly({ to: usdc, data: encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [core, 1n] }) });
  const thanksBefore = await thankOf(funded, fourth);
  await refused("the thanks for a Hand raised at one's own cost, with no free Hand to thank for", post(rich, thanksBefore, good), /no free Hand/);
  check("a free Hand of the same raiser goes up", (await sendFree(rich, raiseOf().call, await tokenOf("did:privy:rich"))).ok);
  await plainly(fundCall(core, funded, 1n));
  await refused("the thanks once the Hand has a reward", post(rich, thanksBefore, good), /has a reward/);

  /* ── the day's bounds ── */
  const someone = fresh();
  const busy = await tokenOf("did:privy:three");
  const once = await post(someone, raiseOf().call, busy);
  const otherAddress = await post(fresh(), raiseOf().call, busy);
  const otherLogin = await post(someone, raiseOf().call, await tokenOf("did:privy:four"));
  check(
    "one free raise a day for a login, whatever the address, and for an address, whatever the login",
    once.body.result !== undefined && [otherAddress, otherLogin].every(({ body }) => /person's day/.test(body.error?.message ?? "")),
    [once, otherAddress, otherLogin].map(({ body }) => body.error?.message ?? "went").join(", "),
  );

  const seventh = privateKeyToAccount(generatePrivateKey());
  await rpc("anvil_setBalance", [seventh.address, numberToHex(parseEther("1"))]);
  const turnedDown = await sendFree(seventh, raiseOf().call, busy);
  check("a person turned down pays nothing by that press, though they could", !turnedDown.ok && turnedDown.reason === "not-free" && (await client.getBalance({ address: seventh.address })) === parseEther("1"), text(turnedDown));

  /* ── nodes that fail ── */
  // It takes the transaction and then answers as a gateway does when the node behind it is slow.
  let lie = false;
  const gateway = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    const body = await request.text();
    const answer = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body });
    const { id, method } = JSON.parse(body) as { id: number; method: string };
    if (!lie || method !== "eth_sendRawTransaction") return answer;
    return Response.json({ jsonrpc: "2.0", id, error: { code: -32015, message: "gateway timeout" } }, { status: 504 });
  } });
  nodes = [gateway.url.href, RPC];
  handle = make();
  lie = true;
  const lied = await sendFree(fresh(), raiseOf().call, await tokenOf("did:privy:lied"));
  check("a gateway that took it and says it did not: the Hand is up, and nobody is told otherwise", lied.ok, lied.ok ? "" : text(lied));
  gateway.stop(true);
  // Nobody listens there: it is tried once.
  nodes = ["http://127.0.0.1:9", RPC];
  handle = make();
  const past = await sendFree(fresh(), raiseOf().call, await tokenOf("did:privy:past"));
  check("a dead node first: the next one is used", past.ok, past.ok ? "" : text(past));
  nodes = [RPC];
  handle = make();

  const many = await Promise.all(Array.from({ length: 5 }, async (_, i) => post(fresh(), raiseOf().call, await tokenOf(`did:privy:many${i}`))));
  check("five people at once all go, one after another", many.every(({ body }) => body.result !== undefined), many.map(({ status, body }) => body.error?.message ?? status).join(", "));

  const twice = await post(fresh(), raiseOf().call, await tokenOf("did:privy:twice"));
  await Bun.sleep(500); // the first one is in its block
  const had = await paidSoFar();
  const again = await fetch(route.server, { method: "POST", headers: { authorization: `Bearer ${await tokenOf("did:privy:twice")}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_sendUserOperation", params: [twice.wire, gas.entryPoint] }) });
  const answered = (await again.json()) as { result?: Hex };
  await Bun.sleep(500);
  check("the same operation again is not paid for twice", twice.body.result !== undefined && answered.result === twice.body.result && (await paidSoFar()) === had);

  /* ── closed to new Hands: the thanks of one already up is still paid for ── */
  const late = privateKeyToAccount(generatePrivateKey());
  const lateToken = await tokenOf("did:privy:closing");
  const lastOne = raiseOf();
  const lastHand = raisedIn(await sendFree(late, lastOne.call, lateToken));
  raisesGwei = 0;
  handle = make();
  check("closed to new Hands, the server says so and still pays for thanks", text(await (await fetch(route.server)).json()) === text({ raise: false, thank: true }));
  await refused("a new Hand once raises are off", post(fresh(), raiseOf().call, await tokenOf("did:privy:after")), /new Hands are not paid for/);
  const closing = await sendFree(late, await thankOf(lastHand!.handId, lastOne), lateToken);
  check("the thanks of a free Hand raised before goes, with raises off", closing.ok, closing.ok ? "" : text(closing));
  raisesGwei = undefined;
  handle = make();

  const spentOn = (day: number) => store.days.get(dayKey(dayOf(Date.now() + day * 86_400_000)))?.get("spent") ?? 0;
  const counted = spentOn(0) + spentOn(1) + spentOn(2);
  check("the days count no less than what was paid", BigInt(counted) * 1_000_000_000n >= (await paidSoFar()), `${counted} gwei counted, ${formatEther(await paidSoFar())} ETH paid`);
  dayGwei = spentOn(2) + 10;
  handle = make();
  await refused("anything past the day's bound", post(fresh(), raiseOf().call, await tokenOf("did:privy:late")), /the day is full/);
  check("the server says it is closed then", !((await (await fetch(route.server)).json()) as { raise: boolean }).raise);
  dayGwei = DAY;
  handle = make();
  await rpc("anvil_setBalance", [payer.address, "0x1"]);
  const poor = await post(fresh(), raiseOf().call, await tokenOf("did:privy:poor"));
  check("refused: nothing left on the server's account", /nothing is left/.test(poor.body.error?.message ?? ""), poor.body.error?.message);
  check("no line of the log names a person, an address or a Hand", lines.every((line) => !/did:|0x[0-9a-f]{8}/i.test(line)), `${lines.length} lines`);
} catch (error) {
  failed++;
  console.error(error);
} finally {
  front.stop(true);
  anvil.kill();
}
console.log(failed === 0 ? "sponsor-fork: all good" : `sponsor-fork: ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
