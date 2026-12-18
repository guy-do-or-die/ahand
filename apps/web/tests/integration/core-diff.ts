/**
 * The SDK and the thank and tip screens' arithmetic against Core and Tip, case by case. Random
 * Hands, routes and Gives are signed and hashed with the SDK, the payouts are predicted with the
 * app's own model (apps/web/src/screens/thank/model.ts), and Core and Tip are then made to check
 * and pay them; every hash, refusal, amount, balance and log is compared.
 *
 *   bun apps/web/tests/integration/core-diff.ts [cases=600] [seed=1] [port=18731]
 *
 * Needs `forge build` first: Core must be the recorded build, to land at its canonical address.
 * Touches nothing but a throwaway anvil it starts itself on `port`. Exits 0 only with no mismatch.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  concatHex,
  createPublicClient,
  decodeEventLog,
  encodeFunctionData,
  encodeDeployData,
  getAddress,
  hexToBigInt,
  http,
  isAddressEqual,
  keccak256,
  numberToHex,
  parseAbi,
  slice,
  toHex,
  zeroAddress,
  zeroHash,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAddress } from "viem/accounts";
import { foundry } from "viem/chains";

import * as sdk from "@ahand/sdk";
import {
  handLogsOf,
  mostToName,
  payeeFindings,
  payeeRefusedIn,
  predictPayouts,
  predictTip,
  tippedAsPredicted,
  verifyThanked,
} from "../../src/screens/thank/model.ts";
import { claimAmount } from "../../src/screens/give/flow.ts";
import { shareOf } from "../../src/screens/hand/held.ts";

import { CONTRACTS_DIR, foundryPath } from "../../../../infra/stand/foundry.ts";

const CASES = Number(process.argv[2] ?? 600);
const SEED = Number(process.argv[3] ?? 1);
const PORT = Number(process.argv[4] ?? 18731);
const OUT = join(CONTRACTS_DIR, "out");
const RPC = `http://127.0.0.1:${PORT}`;

/* ------------------------------------------------------------ randomness */
let state = SEED >>> 0;
function rnd(): number {
  state = (state + 0x6d2b79f5) >>> 0;
  let t = state;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = <T>(list: readonly T[]): T => list[int(0, list.length - 1)]!;
const chance = (p: number) => rnd() < p;
let counter = 0;
const rand32 = (): Hex => keccak256(toHex(`diff/${SEED}/${counter++}`));
const newKey = () => {
  const privateKey = rand32();
  return { privateKey, address: privateKeyToAddress(privateKey) };
};
const bigBelow = (bound: bigint): bigint => (bound <= 0n ? 0n : hexToBigInt(rand32()) % bound);

/* ------------------------------------------------------------------ chain */
const anvil = spawn(foundryPath("anvil"), ["--port", String(PORT), "--hardfork", "prague", "--gas-limit", "100000000", "--silent"], { stdio: "ignore" });
process.on("exit", () => anvil.kill());
const client = createPublicClient({ chain: foundry, transport: http(RPC) });
const rpc = (method: string, params: unknown[]) => client.request({ method, params } as never) as Promise<any>;
for (let i = 0; ; ++i) {
  try {
    await client.getBlockNumber();
    break;
  } catch {
    if (i > 100) throw new Error("anvil did not start");
    await new Promise((r) => setTimeout(r, 100));
  }
}
const chainId = await client.getChainId();
await rpc("anvil_autoImpersonateAccount", [true]);

const artifact = (file: string, name: string) => JSON.parse(readFileSync(join(OUT, file, `${name}.json`), "utf8"));
async function send(from: Address, to: Address | null, data: Hex, gas = 15_000_000n) {
  const hash: Hex = await rpc("eth_sendTransaction", [{ from, ...(to ? { to } : {}), data, gas: numberToHex(gas) }]);
  for (let tries = 0; ; ++tries) {
    try {
      return await client.getTransactionReceipt({ hash });
    } catch (error) {
      if (tries > 200) throw error;
      await new Promise((r) => setTimeout(r, 5));
    }
  }
}
const fundEth = (who: Address) => rpc("anvil_setBalance", [who, numberToHex(10n ** 21n)]);

const deployer = newKey().address;
await fundEth(deployer);
// Core through the deterministic deployer with the recorded salt: the canonical address, if the build is the recorded one.
const coreInit: Hex = artifact("AHandCore.sol", "AHandCore").bytecode.object;
await send(deployer, sdk.CANONICAL_CORE_BUILD.factory, concatHex([sdk.CANONICAL_CORE_BUILD.salt, coreInit]));
const core = sdk.CANONICAL_CORE;
if (((await client.getCode({ address: core })) ?? "0x") === "0x") throw new Error("Core did not land at the canonical address: contracts/out is not the recorded build");
const tipArtifact = artifact("AHandTip.sol", "AHandTip");
const tipReceipt = await send(deployer, null, encodeDeployData({ abi: tipArtifact.abi, bytecode: tipArtifact.bytecode.object, args: [core] }));
const tip = tipReceipt.contractAddress!;
const usdReceipt = await send(deployer, null, artifact("MockUSD.sol", "MockUSD").bytecode.object);
const usd = usdReceipt.contractAddress!;
const keyAccountArtifact = artifact("KeyAccount.sol", "KeyAccount");

const ERC20 = parseAbi([
  "function mint(address to, uint256 amount)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address,address) view returns (uint256)",
]);
const balanceOf = (who: Address) => client.readContract({ address: usd, abi: ERC20, functionName: "balanceOf", args: [who] });
const pendingOf = (who: Address) => client.readContract({ address: core, abi: sdk.CORE_ABI, functionName: "pending", args: [usd, who] });
const MAX = 2n ** 256n - 1n;

const raisers: Address[] = [];
const tippers: Address[] = [];
for (let i = 0; i < 6; ++i) raisers.push(newKey().address);
for (let i = 0; i < 4; ++i) tippers.push(newKey().address);
for (const who of [...raisers, ...tippers]) {
  await fundEth(who);
  await send(deployer, usd, encodeFunctionData({ abi: ERC20, functionName: "mint", args: [who, 2n ** 200n] }));
}
for (const who of raisers) await send(who, usd, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [core, MAX] }));

const domain = sdk.domain(chainId, core);
const linkOptions = { canonicalCore: core };

/* ------------------------------------------------------------ bookkeeping */
const mismatches: { case: number; what: string; detail: string }[] = [];
const counts: Record<string, number> = {};
const count = (what: string, by = 1) => (counts[what] = (counts[what] ?? 0) + by);
let current = 0;
const mismatch = (what: string, detail: unknown) => {
  mismatches.push({ case: current, what, detail: typeof detail === "string" ? detail : JSON.stringify(detail, (_, v) => (typeof v === "bigint" ? v.toString() : v)) });
  if (mismatches.length <= 40) console.log(`MISMATCH case ${current}: ${what}: ${mismatches.at(-1)!.detail.slice(0, 600)}`);
};
const same = (what: string, a: unknown, b: unknown) => {
  count("comparisons");
  const text = (v: unknown) => (typeof v === "string" ? v.toLowerCase() : String(v));
  if (text(a) !== text(b)) mismatch(what, `sdk/app ${text(a)} != chain ${text(b)}`);
};

/* ------------------------------------------------------- signature forms */
/** The same key's signature written another way, as wallets and libraries do: forCore must bring each back. */
function otherForm(sig: Hex, always = false): Hex {
  const r = slice(sig, 0, 32);
  const s = hexToBigInt(slice(sig, 32, 64));
  const v = Number(hexToBigInt(slice(sig, 64, 65)));
  switch (int(0, always ? 2 : 5)) {
    case 0:
      return concatHex([r, numberToHex(s, { size: 32 }), numberToHex(v - 27, { size: 1 })]); // v 0 or 1
    case 1:
      return concatHex([r, numberToHex(s | (BigInt(v - 27) << 255n), { size: 32 })]); // ERC-2098
    case 2:
      return concatHex([r, numberToHex(sdk.CURVE_ORDER - s, { size: 32 }), numberToHex(v === 27 ? 28 : 27, { size: 1 })]); // high s
    default:
      return sig;
  }
}

/** How the SDK and Core each refuse; "ok" with what they return when they do not. */
async function sdkGive(hand: sdk.Hand, shakes: sdk.SignedShake[], give: sdk.SignedGive, ask?: sdk.AskSignerCode): Promise<string> {
  try {
    return `ok ${await sdk.checkGive(domain, hand, shakes, give, ask)}`;
  } catch (error) {
    if (error instanceof sdk.Refusal) return error.message;
    throw error;
  }
}
async function coreGive(handId: bigint, shakes: sdk.SignedShake[], give: sdk.SignedGive): Promise<string> {
  try {
    return `ok ${await client.readContract({ address: core, abi: sdk.CORE_ABI, functionName: "checkGive", args: [handId, shakes, give] })}`;
  } catch (error) {
    const refusal = sdk.decodeCoreError(error);
    if (!refusal) return `?? ${(error as Error).message.slice(0, 200)}`;
    const args = (refusal as { args?: readonly unknown[] }).args;
    const position = (refusal as { position?: number | bigint }).position ?? args?.[0];
    return position === undefined ? refusal.name : `${refusal.name}(${position})`;
  }
}
async function sdkRoute(hand: sdk.Hand, shakes: sdk.SignedShake[]): Promise<string> {
  try {
    const end = await sdk.checkRoute(domain, hand, shakes);
    return `ok ${end.lastKey.toLowerCase()} ${end.claimBps} ${end.routeHash}`;
  } catch (error) {
    if (error instanceof sdk.Refusal) return error.message;
    throw error;
  }
}
async function coreRoute(handId: bigint, shakes: sdk.SignedShake[]): Promise<string> {
  try {
    const [lastKey, claim, routeHash] = await client.readContract({ address: core, abi: sdk.CORE_ABI, functionName: "checkRoute", args: [handId, shakes] });
    return `ok ${lastKey.toLowerCase()} ${claim} ${routeHash}`;
  } catch (error) {
    const refusal = sdk.decodeCoreError(error);
    if (!refusal) return `?? ${(error as Error).message.slice(0, 200)}`;
    const args = (refusal as { args?: readonly unknown[] }).args;
    const position = (refusal as { position?: number | bigint }).position ?? args?.[0];
    return position === undefined ? refusal.name : `${refusal.name}(${position})`;
  }
}

const REWARDS: (() => bigint)[] = [
  () => 0n,
  () => 1n,
  () => BigInt(int(2, 9_999)),
  () => BigInt(int(9_990, 10_010)),
  () => BigInt(int(1, 5_000)) * 10_000n + BigInt(pick([0, 1, 9_999])),
  () => bigBelow(10n ** 6n),
  () => bigBelow(10n ** 9n),
  () => bigBelow(10n ** 12n),
  () => bigBelow(2n ** 96n),
  () => 2n ** BigInt(int(60, 180)) - BigInt(int(0, 2)),
  () => 1_000_000n * BigInt(int(1, 5_000)),
];

async function snapshot(addresses: Address[]) {
  const all = [...new Set(addresses.map((a) => a.toLowerCase() as Address))];
  const values = await Promise.all(all.flatMap((a) => [balanceOf(a), pendingOf(a)]));
  const map = new Map<string, { balance: bigint; pending: bigint }>();
  all.forEach((a, i) => map.set(a, { balance: values[2 * i]!, pending: values[2 * i + 1]! }));
  return map;
}

/* ------------------------------------------------------------------ cases */
async function oneCase(index: number) {
  current = index;
  const raiser = pick(raisers);
  const tipper = chance(0.15) ? raiser : pick(tippers);
  const giverKey = newKey();
  const contractGiver = chance(0.08);
  let giver = giverKey.address;
  if (contractGiver) {
    const receipt = await send(deployer, null, encodeDeployData({ abi: keyAccountArtifact.abi, bytecode: keyAccountArtifact.bytecode.object, args: [giverKey.address] }));
    giver = receipt.contractAddress!;
  }
  const root = newKey();
  const reward = pick(REWARDS)();
  const payoutGasK = pick([0, 1, 25, 35, 45, 60, 100, 100, 100, 100, 300]);
  const shakesCount = chance(0.15) ? 0 : chance(0.6) ? int(1, 4) : chance(0.85) ? int(5, 12) : int(13, 40);

  // The route's claims and payees.
  const known: Address[] = [raiser, core, tip, usd, tipper, giver, ...tippers];
  const plan: { key: ReturnType<typeof newKey>; payee: Address; claim: number; next: number; dataHash: Hex }[] = [];
  let claim = sdk.BPS;
  for (let position = 0; position < shakesCount; ++position) {
    const how = rnd();
    const next = how < 0.35 ? claim : how < 0.5 ? Math.max(0, claim - 1) : how < 0.9 ? int(Math.floor(claim / 2), claim) : how < 0.97 ? int(0, claim) : 0;
    const margin = claim - next;
    const fresh = newKey().address;
    const payee = margin === 0 ? (chance(0.7) ? zeroAddress : pick([fresh, ...known])) : chance(0.55) ? fresh : pick([...known, ...plan.map((p) => p.payee).filter((p) => p !== zeroAddress), fresh]);
    plan.push({ key: newKey(), payee, claim, next, dataHash: chance(0.5) ? zeroHash : rand32() });
    claim = next;
  }
  const how = rnd();
  const minClaimBps = how < 0.45 ? 0 : how < 0.8 ? int(0, claim) : how < 0.9 ? claim : claim < sdk.BPS ? int(claim + 1, sdk.BPS) : claim;
  const below = minClaimBps > claim;

  // Raise, through the SDK's call.
  const terms = { token: usd, reward, expiry: Number((await client.getBlock()).timestamp) + 86_400 * int(1, 170), rootKey: root.address, payoutGasK, minClaimBps, dataHash: chance(0.5) ? zeroHash : rand32() };
  const raised = await send(raiser, core, sdk.raiseCall(core, terms).data);
  if (raised.status !== "success") throw new Error("raise failed");
  const handId = await client.readContract({ address: core, abi: sdk.CORE_ABI, functionName: "handsCount" });
  const { coreHand, hand } = await sdk.readHand(client as never, core, handId);
  same("hand.raiser", hand.raiser, raiser);
  same("hand.rootKey", hand.rootKey, root.address);
  same("hand.minClaimBps", hand.minClaimBps, minClaimBps);
  same("hand.payoutGasK", hand.payoutGasK, payoutGasK);
  same("hand.dataHash", hand.dataHash, terms.dataHash);

  // Shakes signed with the SDK, each by the key before it.
  const signedShakes: sdk.SignedShake[] = [];
  let linkKey = root.privateKey;
  for (const step of plan) {
    const shake: sdk.Shake = { nextKey: step.key.address, payee: step.payee, claimBps: step.claim, nextClaimBps: step.next, dataHash: step.dataHash };
    signedShakes.push({ shake, keySig: await sdk.signShake(linkKey, domain, hand, shake) });
    linkKey = step.key.privateKey;
  }
  const give: sdk.Give = {
    signer: giver,
    payee: chance(0.6) ? giver : pick([newKey().address, ...known, ...plan.map((p) => p.payee).filter((p) => p !== zeroAddress)]),
    claimBps: claim,
    routeHash: sdk.routeHash(hand, signedShakes.map((s) => s.shake)),
    dataHash: chance(0.3) ? zeroHash : sdk.answerData(`words ${index}`, rand32()).dataHash,
  };
  const signedGive: sdk.SignedGive = { give, keySig: await sdk.signGiveWithKey(linkKey, domain, hand, give), giverSig: await sdk.signGiveWithKey(giverKey.privateKey, domain, hand, give) };
  const ask = sdk.askSigner(client as never);

  // 1. Hashes and the checks, the SDK's against Core's own.
  same("checkRoute", await sdkRoute(hand, signedShakes), await coreRoute(handId, signedShakes));
  const offchain = await sdkGive(hand, signedShakes, signedGive, ask);
  const onchain = await coreGive(handId, signedShakes, signedGive);
  same("checkGive", offchain, onchain);
  if (below) {
    same("below the minimum is refused", onchain, "BelowMinClaim");
    count("refused: below minimum");
  } else {
    same("giveHash", `ok ${sdk.giveHash(hand, give)}`, onchain);
  }

  // 2. One fault, and both must refuse it alike (the same error at the same position).
  if (chance(0.6)) {
    const shakes = signedShakes.map((s) => ({ shake: { ...s.shake }, keySig: s.keySig }));
    const bad: sdk.SignedGive = { give: { ...give }, keySig: signedGive.keySig, giverSig: signedGive.giverSig };
    const at = shakes.length > 0 ? int(0, shakes.length - 1) : -1;
    const flip = (sig: Hex): Hex => {
      const byte = int(0, 64);
      const bytes = Buffer.from(sig.slice(2), "hex");
      bytes[byte] = bytes[byte]! ^ (1 << int(0, 7));
      return `0x${bytes.toString("hex")}`;
    };
    const faults: (() => string | undefined)[] = [
      () => ((bad.give.signer = raiser), "giver is raiser"),
      () => ((bad.give.payee = zeroAddress), "zero payee"),
      () => ((bad.give.payee = newKey().address), "other give payee"),
      () => ((bad.give.claimBps = int(0, sdk.BPS)), "other give claim"),
      () => ((bad.give.routeHash = rand32()), "other route hash"),
      () => ((bad.give.dataHash = rand32()), "other give data"),
      () => ((bad.keySig = flip(bad.keySig)), "flipped give key sig"),
      () => ((bad.giverSig = flip(bad.giverSig)), "flipped giver sig"),
      () => ((bad.keySig = bad.giverSig), "giver sig as key sig"),
      () => ((bad.giverSig = bad.keySig), "key sig as giver sig"),
      () => ((bad.giverSig = slice(bad.giverSig, 0, int(0, 64))), "short giver sig"),
      () => ((bad.keySig = otherForm(bad.keySig, true)), "give key sig in another form, unnormalised"),
      () => ((bad.giverSig = otherForm(bad.giverSig, true)), "giver sig in another form, unnormalised"),
      () => (at < 0 ? undefined : ((shakes[at]!.shake.payee = chance(0.5) && !isAddressEqual(shakes[at]!.shake.payee, zeroAddress) ? zeroAddress : newKey().address), "other shake payee")),
      () => (at < 0 ? undefined : ((shakes[at]!.shake.claimBps = int(0, 65_535)), "other shake claim")),
      () => (at < 0 ? undefined : ((shakes[at]!.shake.nextClaimBps = int(0, 65_535)), "other shake next claim")),
      () => (at < 0 ? undefined : ((shakes[at]!.shake.nextKey = newKey().address), "other next key")),
      () => (at < 0 ? undefined : ((shakes[at]!.shake.dataHash = rand32()), "other shake data")),
      () => (at < 0 ? undefined : ((shakes[at]!.keySig = flip(shakes[at]!.keySig)), "flipped shake sig")),
      () => (at < 0 ? undefined : ((shakes[at]!.keySig = otherForm(shakes[at]!.keySig, true)), "shake sig in another form, unnormalised")),
      () => (at < 0 ? undefined : (shakes.splice(at, 1), "dropped shake")),
      () => (at < 0 ? undefined : (shakes.splice(at, 0, shakes[at]!), "repeated shake")),
      () => (shakes.length < 2 ? undefined : (([shakes[0], shakes[shakes.length - 1]] = [shakes[shakes.length - 1]!, shakes[0]!]), "swapped shakes")),
      () => (at < 0 ? undefined : ((shakes[at]!.keySig = slice(shakes[at]!.keySig, 0, int(0, 64))), "short shake sig")),
    ];
    const name = pick(faults)();
    if (name) {
      const off = await sdkGive(hand, shakes, bad, ask);
      const on = await coreGive(handId, shakes, bad);
      same(`fault: ${name}`, off, on);
      same(`fault route: ${name}`, await sdkRoute(hand, shakes), await coreRoute(handId, shakes));
      count("faults");
      count(on.startsWith("ok") ? "faults Core still accepts" : "faults refused by both");
      if (on.startsWith("ok")) count(`still accepted: ${name}`);
    }
  }

  // 3. What travels: keys' signatures in whatever form a wallet gave them; the link there and back.
  const travelled: sdk.SignedShake[] = signedShakes.map(({ shake, keySig }) => ({ shake, keySig: otherForm(keySig) }));
  const travelledGive: sdk.SignedGive = { ...signedGive, keySig: otherForm(signedGive.keySig) };
  const written = sdk.forCore(travelled, travelledGive);
  written.signedShakes.forEach((s, i) => same(`forCore shake sig ${i}`, s.keySig, signedShakes[i]!.keySig));
  same("forCore give key sig", written.signedGive.keySig, signedGive.keySig);

  let shakesSent = travelled;
  let giveSent = travelledGive;
  if (!below) {
    const bytes = await sdk.encodeGive({ domain, hand, signedShakes: written.signedShakes, signedGive: written.signedGive }, linkOptions);
    const opened = await sdk.openLink(sdk.fromText(sdk.toText(bytes)), async () => hand, linkOptions);
    same("link: shakes", JSON.stringify(opened.signedShakes).toLowerCase(), JSON.stringify(written.signedShakes).toLowerCase());
    same("link: give", JSON.stringify(opened.signedGive).toLowerCase(), JSON.stringify(written.signedGive).toLowerCase());
    same("link: end", `${opened.end.claimBps} ${opened.end.routeHash}`, `${give.claimBps} ${give.routeHash}`);
    if (chance(0.5)) {
      shakesSent = opened.signedShakes;
      giveSent = opened.signedGive!;
    }
    count("links there and back");
  }

  // A reward added after everyone signed: the claims are on the larger reward.
  let rewardNow = reward;
  if (chance(0.25)) {
    const more = pick(REWARDS)();
    await send(raiser, core, sdk.fundCall(core, handId, more).data);
    rewardNow += more;
    count("funded after signing");
  }
  const view = (await sdk.readHand(client as never, core, handId)).coreHand;
  same("reward read", view.reward, rewardNow);

  const everyone: Address[] = [raiser, tipper, giver, give.payee, core, tip, usd, ...tippers, ...plan.map((p) => p.payee)];

  // 4. A tip before the thanks (Tip takes any Give Core accepts).
  if (chance(0.3)) await tipOnce(handId, hand, shakesSent, giveSent, tipper, everyone, below);

  // 5. The thanks: predicted by the screen's own function, sent as the screen sends it.
  const payouts = predictPayouts(view.reward, shakesSent, giveSent.give);
  same("prediction adds up to the reward", payouts.reduce((sum, row) => sum + row.amount, 0n), view.reward);
  const stated = chance(0.3) ? rand32() : undefined;
  const sentForm = sdk.forCore(shakesSent, giveSent);
  const gas = sdk.worstThankGas(hand, sentForm.signedShakes, sentForm.signedGive, { ...(stated ? { dataHash: stated } : {}), ...(contractGiver ? { giverCodeGas: await sdk.giverCodeGasOf(client as never, domain, hand, sentForm.signedGive).catch(() => 60_000) } : {}) });
  if (!gas.fits) {
    count("too long for one transaction");
    return;
  }
  const before = await snapshot(everyone);
  const thank = sdk.thankCall(core, handId, shakesSent, giveSent, stated);
  let receipt;
  try {
    receipt = await send(raiser, core, thank.data, BigInt(gas.gasLimit));
  } catch (error) {
    receipt = { status: "reverted" as const, logs: [], error };
  }
  if (below) {
    same("thank below the minimum reverts", receipt.status, "reverted");
    await tipOnce(handId, hand, shakesSent, giveSent, tipper, everyone, below);
    return;
  }
  if (receipt.status !== "success") {
    mismatch("thank reverted with the worst gas", { gas: gas.gasLimit, shakes: shakesCount, payoutGasK });
    return;
  }
  count("thanks");
  same("gas used within the worst gas", receipt.gasUsed <= BigInt(gas.gasLimit), true);

  const logs = handLogsOf(receipt.logs as never, core, handId);
  const verdict = verifyThanked(logs, { signedShakes: shakesSent, give: giveSent.give });
  if (!verdict.ok) mismatch("verifyThanked", verdict.why);

  // The raw logs, row by row, against the prediction.
  const decoded = receipt.logs.filter((log) => isAddressEqual(log.address, core)).map((log) => decodeEventLog({ abi: sdk.CORE_ABI, topics: log.topics, data: log.data }) as { eventName: string; args: any });
  const thanked = decoded.find((log) => log.eventName === "Thanked")!;
  same("Thanked.reward", view.reward, thanked.args.reward);
  same("Thanked.dataHash", stated ?? zeroHash, thanked.args.dataHash);
  const shaken = decoded.filter((log) => log.eventName === "Shaken");
  same("Shaken count", shakesSent.length, shaken.length);
  shaken.forEach((log, position) => {
    const row = payouts[position]!;
    same(`Shaken ${position} margin`, row.amount, log.args.margin);
    same(`Shaken ${position} payee`, row.payee, log.args.payee);
    same(`Shaken ${position} position`, row.position, log.args.position);
    same(`Shaken ${position} bps`, row.bps, log.args.claimBps - log.args.nextClaimBps);
    same(`shareOf ${position} (what the shaker was shown)`, shareOf(view.reward, row.bps), log.args.margin);
    same(`marginOf ${position}`, sdk.marginOf(view.reward, shakesSent[position]!.shake.claimBps, shakesSent[position]!.shake.nextClaimBps), log.args.margin);
  });
  const given = decoded.find((log) => log.eventName === "Given")!;
  const giverRow = payouts.at(-1)!;
  same("Given.amount", giverRow.amount, given.args.amount);
  same("Given.payee", giverRow.payee, given.args.payee);
  same("Given.signer", giveSent.give.signer, given.args.signer);
  same("Given.claimBps", giverRow.bps, given.args.claimBps);
  same("Given.routeHash", giveSent.give.routeHash, given.args.routeHash);
  // The passport's way: the route and the Give rebuilt from the events alone hash to what Core kept.
  const fromLogs: sdk.Shake[] = shaken.map(({ args }) => ({ nextKey: args.nextKey, payee: args.payee, claimBps: args.claimBps, nextClaimBps: args.nextClaimBps, dataHash: args.dataHash }));
  same("route rebuilt from Shaken", sdk.routeHash(hand, fromLogs), given.args.routeHash);
  same("give rebuilt from Given", sdk.giveHash(hand, { signer: given.args.signer, payee: given.args.payee, claimBps: given.args.claimBps, routeHash: given.args.routeHash, dataHash: given.args.dataHash }), (await sdk.readThank(client as never, core, handId)).giveHash);
  // What the giver was shown before signing (give screen): the least, and exact with at most one share kept.
  const shown = claimAmount(view.reward, giveSent.give.claimBps);
  same("giver gets no less than shown", giverRow.amount >= shown, true);
  if (payouts.filter((row) => row.kind === "passed" && row.bps > 0).length <= 1) same("giver gets exactly what was shown", shown, giverRow.amount);
  else if (giverRow.amount > shown) count("giver got more than shown (dust of several margins)");
  // The giver is never left below the minimum share, to the unit.
  same("giver at least the minimum", giverRow.amount >= (view.reward * BigInt(minClaimBps)) / 10_000n, true);
  const moved = decoded.filter((log) => log.eventName === "Paid" || log.eventName === "Pending");
  const owed = payouts.filter((row) => row.amount > 0n);
  same("payout events", owed.length, moved.length);
  let paidOut = 0n;
  moved.forEach((log, i) => {
    const row = owed[i];
    if (!row) return;
    same(`payout ${i} amount`, row.amount, log.args.amount);
    same(`payout ${i} payee`, row.payee, log.args.payee);
    if (log.eventName === "Paid") paidOut += log.args.amount;
    count(log.eventName === "Paid" ? "payouts paid" : "payouts pending");
    // With the worst gas and room in the Hand's limit, a plain token's payout is made, never left waiting (but to Core itself).
    if (payoutGasK >= 100 && log.eventName === "Pending" && !isAddressEqual(row.payee, core)) mismatch("a payout waits though the limit is ample", { payee: row.payee, payoutGasK });
    if (payoutGasK <= 1 && log.eventName === "Paid") mismatch("a payout made with no gas", { payoutGasK });
  });

  // Balances: every address got exactly its rows, in hand or waiting; Core gave exactly what it paid.
  const after = await snapshot(everyone);
  for (const [address, was] of before) {
    const now = after.get(address)!;
    const due = payouts.filter((row) => row.payee.toLowerCase() === address).reduce((sum, row) => sum + row.amount, 0n);
    if (isAddressEqual(address as Address, core)) {
      same("Core's balance fell by what it paid", was.balance - now.balance, paidOut);
      same("waiting for Core itself", now.pending - was.pending, due);
    } else {
      same(`received by ${address}`, now.balance + now.pending - was.balance - was.pending, due);
    }
  }
  const kept = await client.readContract({ address: core, abi: sdk.CORE_ABI, functionName: "thanks", args: [handId] });
  same("thanks.giveHash", sdk.giveHash(hand, giveSent.give), kept[0]);
  same("thanks.dataHash", stated ?? zeroHash, kept[1]);
  same("thanks.giver", giveSent.give.signer, kept[2]);
  same("thanks.claimBps", giveSent.give.claimBps, kept[3]);
  same("thanks.shakesCount", shakesSent.length, kept[4]);
  same("readThank", (await sdk.readThank(client as never, core, handId)).giveHash, kept[0]);

  // The payee screen: every address Core would lock money at is refused before the thanks.
  const findings = payeeFindings(payouts, { core, raiser, token: usd, tip });
  const locked = owed.some((row) => isAddressEqual(row.payee, core) || isAddressEqual(row.payee, tip));
  if (locked && !payeeRefusedIn(findings)) mismatch("money went to Core or Tip and the screen did not refuse", findings);
  if (locked) count("thanks the screen would have refused (payee Core or Tip)");

  // 6. A tip after the thanks.
  await tipOnce(handId, hand, shakesSent, giveSent, tipper, everyone, below);
}

async function tipOnce(handId: bigint, hand: sdk.Hand, signedShakes: sdk.SignedShake[], signedGive: sdk.SignedGive, tipper: Address, everyone: Address[], below: boolean) {
  const amount = pick([() => 0n, () => 1n, () => BigInt(int(1, 20_000)), () => bigBelow(10n ** 7n), () => bigBelow(10n ** 12n), () => bigBelow(2n ** 100n)])();
  const rows = predictTip(amount, signedShakes, signedGive.give, { tipper, tip, core });
  const paid = rows.reduce((sum, row) => sum + row.amount, 0n);
  const call = sdk.tipCall(tip, handId, signedShakes, signedGive, amount);
  // The screen lets Tip move exactly what leaves, never the amount named.
  await send(tipper, usd, encodeFunctionData({ abi: ERC20, functionName: "approve", args: [tip, paid] }));
  const before = await snapshot(everyone);
  let refusal: string | undefined;
  try {
    await client.call({ account: tipper, to: tip, data: call.data });
  } catch (error) {
    const text = String((error as { shortMessage?: string }).shortMessage ?? error) + JSON.stringify((error as { cause?: unknown }).cause ?? "", (_, v) => (typeof v === "bigint" ? v.toString() : v));
    refusal = /0x56baacf6|NothingPaid/.test(text) ? "NothingPaid" : sdk.decodeCoreError(error)?.name ?? `?? ${text.slice(0, 300)}`;
  }
  if (below) {
    same("tip below the minimum", refusal, "BelowMinClaim");
    count("tips refused: below minimum");
    return;
  }
  if (paid === 0n) {
    same("a tip that moves nothing", refusal, "NothingPaid");
    count("tips refused: nothing paid");
    return;
  }
  if (refusal) {
    mismatch("tip refused though the screen predicted a payment", { refusal, amount, paid });
    return;
  }
  const receipt = await send(tipper, tip, call.data);
  if (receipt.status !== "success") {
    mismatch("tip reverted", { amount, paid });
    return;
  }
  count("tips");
  if (rows.some((row) => row.stays)) count("tips with a share that stays");
  if (mostToName(rows, 0n) === undefined && !rows.some((row) => row.stays)) mismatch("mostToName", "no bound without a staying share");
  const give = signedGive.give;
  const ok = tippedAsPredicted(receipt as never, rows, { tip, handId, tipper, token: usd, routeHash: give.routeHash, giveHash: sdk.giveHash(hand, give) });
  if (!ok) mismatch("tippedAsPredicted", { amount, rows });
  const decoded = receipt.logs.filter((log) => isAddressEqual(log.address, tip)).map((log) => decodeEventLog({ abi: sdk.TIP_ABI, topics: log.topics, data: log.data }) as { eventName: string; args: any });
  const tipped = decoded.filter((log) => log.eventName === "Tipped");
  same("Tipped count", 1, tipped.length);
  same("Tipped.amount", paid, tipped[0]?.args.amount);
  const movedLogs = decoded.filter((log) => log.eventName !== "Tipped");
  const owed = rows.filter((row) => row.amount > 0n);
  same("tip payout events", owed.length, movedLogs.length);
  movedLogs.forEach((log, i) => {
    const row = owed[i];
    if (!row) return;
    same(`tip payout ${i} amount`, row.amount, log.args.amount);
    same(`tip payout ${i} payee`, row.payee, log.args.payee);
    same(`tip payout ${i} kind`, row.kind === "helped" ? "GiverTipped" : "ShakerTipped", log.eventName);
    if (row.kind === "passed") same(`tip payout ${i} position`, row.position, log.args.position);
  });
  const after = await snapshot(everyone);
  for (const [address, was] of before) {
    const now = after.get(address)!;
    const due = rows.filter((row) => row.payee.toLowerCase() === address).reduce((sum, row) => sum + row.amount, 0n);
    const expected = isAddressEqual(address as Address, tipper) ? -paid : due;
    same(`tip: balance of ${address}`, now.balance - was.balance, expected);
    same(`tip: nothing waits for ${address}`, now.pending - was.pending, 0n);
  }
  same("tip: allowance used up", await client.readContract({ address: usd, abi: ERC20, functionName: "allowance", args: [tipper, tip] }), 0n);
  // What the amount named splits into: the rows, moved or staying, are the thank's split of it.
  same("tip: split adds up", predictPayouts(amount, signedShakes, give).reduce((sum, row) => sum + row.amount, 0n), amount);
}

const started = Date.now();
let ran = 0;
try {
  for (let index = 0; index < CASES; ++index) {
    await oneCase(index);
    ran++;
    if ((index + 1) % 100 === 0) console.log(`… ${index + 1} cases, ${mismatches.length} mismatches, ${Math.round((Date.now() - started) / 1000)} s`);
  }
} catch (error) {
  console.log(`STOPPED at case ${current}:`, error);
  process.exitCode = 2;
}
console.log(JSON.stringify({ seed: SEED, cases: ran, mismatches: mismatches.length, counts }, null, 1));
const kinds = new Map<string, number>();
for (const m of mismatches) kinds.set(m.what.replace(/0x[0-9a-f]{40}|\d+/g, "#"), (kinds.get(m.what.replace(/0x[0-9a-f]{40}|\d+/g, "#")) ?? 0) + 1);
if (kinds.size) console.log("mismatch kinds:", Object.fromEntries(kinds));
anvil.kill();
process.exit(mismatches.length ? 1 : (process.exitCode ?? 0));
