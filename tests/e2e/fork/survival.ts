/**
 * The survival drill: aHand's site, every *.vercel.app, the app's own RPC and its relays are gone,
 * and the money still leaves Core through what aHand hands out as the exit: exit.html and the kept
 * copy ahand.html, both opened from disk and pointed at another provider's public RPC.
 *
 *   bun tests/e2e/fork/survival.ts                       # an anvil fork of Base Sepolia
 *   SURVIVAL_KEY_FILE=<file> bun tests/e2e/fork/survival.ts --live    # Base Sepolia itself
 *
 * Both build the app as the site does, with apps/web/src/config/base-sepolia.json as it is, and the
 * browser opens dist/exit.html and dist/ahand.html as files. Chromium resolves none of aHand's names
 * and refuses every request but the file and the one public RPC the person types
 * (tests/e2e/lib/fork/survival.ts); what the pages asked for is listed in the results.
 *
 * Fork (the default): anvil forks Base Sepolia (FORK_URL, default https://sepolia.base.org; only
 * anvil reads it, never the page) on 127.0.0.1:FORK_PORT (32210). In the browser the name
 * base-sepolia-rpc.publicnode.com is answered by the fork. Anvil's public test account 1 gets test
 * USDC and raises three Hands through the SDK as the app does, each with a hidden link (the number
 * is not in the address): one to send back, one whose payout gas is zero (its refund waits in Core
 * and is then delivered), one for the kept copy. A Hand that was already expired and open on Base
 * Sepolia is picked too. The fork's clock is then moved two hours on. Account 2, a stranger, sends
 * every refund and delivery. Nothing is sent to the network itself.
 *
 * Live: one Hand of 0.1 test USDC with payout gas zero and a two-minute expiry, raised by the key in
 * SURVIVAL_KEY_FILE (a funded Base Sepolia test key; it is read here and never printed or put on a
 * command line). The browser reads it by its link through PublicNode, sends it back once the chain's
 * clock passes the expiry, and delivers the payout that waits. Four transactions in all.
 *
 * Results: tests/e2e/test-results/survival-<fork|live>/ (fixtures.json without keys, results.json
 * with every transaction and every request the pages made, logs, screenshots).
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { createPublicClient, createWalletClient, encodeAbiParameters, http, keccak256, numberToHex, pad, parseEventLogs, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount, privateKeyToAddress } from "viem/accounts";

import { aHandCoreAbi } from "@ahand/abi";
import { approveCall, describeHand, domain, encodeLive, keyOfSeed, newSeed, newShortKey, packAttachments, raiseCall, readHand, toAddress, toShortAddress, type Call } from "@ahand/sdk";
import { ANVIL_KEYS } from "@ahand/sdk/testing";

import { buildApp, WEB_DIR } from "../../../apps/web/deploy.ts";
import { oursOf } from "../lib/fork/survival.ts";

const REPO = resolve(import.meta.dirname, "../../..");
const FOUNDRY = process.env.FOUNDRY_BIN ?? join(homedir(), ".foundry/bin");
const LIVE = process.argv.includes("--live");
const MODE = LIVE ? "live" : "fork";
const WORK = join(REPO, "tests/e2e/test-results", `survival-${MODE}`);
const CONFIG_FILE = join(WEB_DIR, "src/config/base-sepolia.json");
const config = JSON.parse(readFileSync(CONFIG_FILE, "utf8"));
const CHAIN_ID = 84532;
const CORE: Address = config.cores.canonical;
const USDC: Address = config.tokens[0].address;
/** Another provider's public RPC: the one the person types. Never the build's own. */
const ALIAS = process.env.SURVIVAL_RPC ?? "https://base-sepolia-rpc.publicnode.com";
const FORK_URL = process.env.FORK_URL ?? "https://sepolia.base.org";
const FORK_PORT = Number(process.env.FORK_PORT ?? 32210);
const FORK_RPC = `http://127.0.0.1:${FORK_PORT}`;
const RPC = LIVE ? ALIAS : FORK_RPC;
const HOUR = 3_600;

if (config.chain.rpcUrls.some((url: string) => new URL(url).origin === new URL(ALIAS).origin)) throw new Error(`${ALIAS} is the build's own RPC: the drill types another`);

const say = (line: string) => console.log(`survival ${MODE}: ${line}`);
const children: ChildProcess[] = [];
const client: PublicClient = createPublicClient({ transport: http(RPC, { retryCount: 3 }) });

function portBusy(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = createConnection({ port, host: "127.0.0.1" });
    socket.once("connect", () => (socket.destroy(), done(true)));
    socket.once("error", () => done(false));
  });
}

let id = 0;
async function call<T>(method: string, params: unknown[] = []): Promise<T> {
  const response = await fetch(RPC, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  const body = (await response.json()) as { result?: T; error?: { message: string } };
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result as T;
}

async function send(key: Hex, step: Call): Promise<Hex> {
  const wallet = createWalletClient({ account: privateKeyToAccount(key), transport: http(RPC) });
  const hash = await wallet.sendTransaction({ chain: null, to: step.to, data: step.data, value: step.value ?? 0n });
  const receipt = await client.waitForTransactionReceipt({ hash, pollingInterval: LIVE ? 1_000 : 100, timeout: 180_000 });
  if (receipt.status !== "success") throw new Error(`reverted: ${hash}`);
  return hash;
}

interface Raised {
  handId: string;
  address: string;
  raiser: Address;
  reward: string;
  payoutGasK: number;
  expiry: number;
  approveTx: Hex;
  raiseTx: Hex;
}

/** Raises a Hand as the app does, with a hidden link (the address carries no number), and returns its address on the site. */
async function raise(key: Hex, title: string, reward: bigint, payoutGasK: number, seconds: number): Promise<Raised> {
  const described = describeHand({ mode: "hidden", title, content: "Raised by the survival drill (tests/e2e/fork/survival.ts)." });
  const seed = newSeed();
  const approveTx = await send(key, approveCall(USDC, CORE, reward));
  const now = Number((await client.getBlock()).timestamp);
  const expiry = now + seconds;
  const raiseHash = await send(key, raiseCall(CORE, { token: USDC, reward, expiry, rootKey: privateKeyToAddress(keyOfSeed(seed)), payoutGasK, minClaimBps: 7_000, dataHash: described.dataHash }));
  const receipt = await client.getTransactionReceipt({ hash: raiseHash });
  const [raised] = parseEventLogs({ abi: aHandCoreAbi, logs: receipt.logs, eventName: "Raised" });
  const handId = raised!.args.handId;
  const { hand } = await readHand(client, CORE, handId);
  const options = { canonicalCore: CORE, siteChain: CHAIN_ID };
  const publicPart = described.publicPart && packAttachments(described.publicPart);
  const link = await encodeLive({ domain: domain(CHAIN_ID, CORE), hand, signedShakes: [], seed, attachments: described.linkPart }, { ...options, publicPart });
  const address = toAddress({ site: config.site, link, shape: described.shape, publicPart: described.publicPart }, options);
  say(`Hand ${handId} raised: ${Number(reward) / 1e6} USDC, payout gas ${payoutGasK}k, expiry in ${seconds} s (${raiseHash})`);
  return { handId: String(handId), address, raiser: privateKeyToAddress(key), reward: String(reward), payoutGasK, expiry, approveTx, raiseTx: raiseHash };
}

/** The newest Hand on the forked chain that is open and past its expiry, raised by someone else before the fork. */
async function realExpired(now: number): Promise<{ handId: string; raiser: Address; reward: string } | undefined> {
  const count = (await client.readContract({ address: CORE, abi: aHandCoreAbi, functionName: "handsCount" })) as bigint;
  for (let handId = count; handId > 0n; handId--) {
    const row = await client.readContract({ address: CORE, abi: aHandCoreAbi, functionName: "hands", args: [handId] });
    const [raiser, expiry, , closedAt, , , , reward] = row as unknown as [Address, number, number, number, Address, number, number, bigint];
    if (closedAt === 0 && expiry <= now && reward > 0n) return { handId: String(handId), raiser, reward: String(reward) };
  }
  return undefined;
}

function start(name: string, command: string, args: string[]): ChildProcess {
  const fd = openSync(join(WORK, `${name}.log`), "w");
  const child = spawn(command, args, { cwd: REPO, stdio: ["ignore", fd, fd] });
  closeSync(fd);
  children.push(child);
  return child;
}

async function main(): Promise<void> {
  rmSync(WORK, { recursive: true, force: true });
  mkdirSync(WORK, { recursive: true });

  // 1. The build the site serves, made from the public configuration as it stands.
  const dist = join(WORK, "dist");
  say(`building the app with ${CONFIG_FILE}`);
  buildApp(CONFIG_FILE, dist, join(WORK, "vite"));
  for (const file of ["exit.html", "ahand.html"]) if (!existsSync(join(dist, file))) throw new Error(`the build made no ${file}`);

  // A short link of the shape the app copies by default. Never published: with the relays cut off it makes no difference.
  const shortLink = toShortAddress({ site: config.site, author: crypto.getRandomValues(new Uint8Array(32)), key: newShortKey() });
  const fixtures: Record<string, unknown> = { mode: MODE, chainId: CHAIN_ID, core: CORE, usdc: USDC, alias: ALIAS, site: config.site, ownRpc: config.chain.rpcUrls, ours: oursOf(config), dist, shortLink };
  let walletKeyFile: string;

  if (!LIVE) {
    // 2. The fork.
    if (await portBusy(FORK_PORT)) throw new Error(`port ${FORK_PORT} is taken`);
    const head = BigInt(await (await fetch(FORK_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }) })).json().then((b) => b.result));
    const block = head - 5n;
    say(`anvil forks ${FORK_URL} at block ${block} on ${FORK_RPC}`);
    start("anvil", join(FOUNDRY, "anvil"), ["--fork-url", FORK_URL, "--fork-block-number", String(block), "--chain-id", String(CHAIN_ID), "--port", String(FORK_PORT), "--host", "127.0.0.1", "--block-time", "1"]);
    for (let waited = 0; ; waited += 250) {
      if (await call<Hex>("eth_chainId").then((v) => Number(v) === CHAIN_ID).catch(() => false)) break;
      if (waited > 60_000) throw new Error("anvil did not come up");
      await new Promise((done) => setTimeout(done, 250));
    }
    fixtures.fork = { url: FORK_URL, block: Number(block), rpc: FORK_RPC };

    // 3. Test USDC for the raiser: Circle's FiatToken keeps balances in the mapping at slot 9.
    const raiserKey = ANVIL_KEYS[1]!;
    const raiser = privateKeyToAddress(raiserKey);
    const slot = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [raiser, 9n]));
    await call("anvil_setStorageAt", [USDC, slot, pad(numberToHex(100_000_000n))]);

    // 4. The Hands.
    const now = Number((await client.getBlock()).timestamp);
    fixtures.real = await realExpired(now);
    fixtures.byLink = await raise(raiserKey, "Survival drill: sent back by its link alone", 1_000_000n, 250, HOUR);
    fixtures.waits = await raise(raiserKey, "Survival drill: payout gas zero, so the refund waits", 500_000n, 0, HOUR);
    fixtures.copy = await raise(raiserKey, "Survival drill: sent back from the kept copy", 1_000_000n, 250, HOUR);

    // 5. Two hours on by the chain's clock.
    await call("evm_increaseTime", [2 * HOUR]);
    await call("evm_mine", []);
    fixtures.forkRpc = FORK_RPC;
    fixtures.sender = privateKeyToAddress(ANVIL_KEYS[2]!);
    walletKeyFile = join(WORK, "wallet.key");
    writeFileSync(walletKeyFile, ANVIL_KEYS[2]!, { mode: 0o600 }); // a public anvil key: it signs for the fork only
  } else {
    const keyFile = process.env.SURVIVAL_KEY_FILE;
    if (!keyFile) throw new Error("--live needs SURVIVAL_KEY_FILE: a funded Base Sepolia test key");
    const key = readFileSync(keyFile, "utf8").trim() as Hex;
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error(`${keyFile} holds no private key`);
    if (Number(await call<Hex>("eth_chainId")) !== CHAIN_ID) throw new Error(`${RPC} is not Base Sepolia`);
    const raiser = privateKeyToAddress(key);
    const usdc = (await client.readContract({ address: USDC, abi: [{ type: "function", name: "balanceOf", stateMutability: "view", inputs: [{ type: "address" }], outputs: [{ type: "uint256" }] }], functionName: "balanceOf", args: [raiser] })) as bigint;
    const eth = await client.getBalance({ address: raiser });
    say(`test key ${raiser}: ${Number(usdc) / 1e6} USDC, ${Number(eth) / 1e18} ETH`);
    if (usdc < 100_000n || eth < 50_000_000_000_000n) throw new Error("the test key needs 0.1 USDC and 0.00005 ETH");
    fixtures.live = await raise(key, "Survival drill (live): payout gas zero, sent back and delivered by the exit file", 100_000n, 0, 120);
    fixtures.sender = raiser;
    walletKeyFile = keyFile;
  }

  const fixturesFile = join(WORK, "fixtures.json");
  writeFileSync(fixturesFile, `${JSON.stringify(fixtures, null, 2)}\n`);
  chmodSync(fixturesFile, 0o600); // a hidden link is the Hand's secret

  // 6. The browser.
  say("browser: tests/e2e/fork/survival.spec.ts");
  const run = spawnSync(process.execPath, ["x", "playwright", "test", "tests/e2e/fork/survival.spec.ts", "--project", "phone", "--reporter", "list"], {
    cwd: REPO,
    env: { ...process.env, SURVIVAL_WORK: WORK, SURVIVAL_WALLET_KEY_FILE: walletKeyFile, STAND_BASE_URL: "http://127.0.0.1:9" },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  const out = `${run.stdout}${run.stderr}`;
  writeFileSync(join(WORK, "playwright.log"), out);
  console.log(out.split("\n").filter((line) => /✓|✘|passed|failed|skipped|Error/.test(line)).join("\n"));
  say(`results in ${WORK}`);
  if (run.status !== 0) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  for (const child of children) child.kill();
}
