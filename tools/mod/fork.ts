#!/usr/bin/env bun
/**
 * A guarded Hand on a local anvil fork of the Hands' chain (Ethereum Sepolia; Base Sepolia works the
 * same), for rehearsing attack.ts (and the
 * scenarios) without a mod and without spending test USDC.
 *
 *   anvil --fork-url https://ethereum-sepolia-rpc.publicnode.com --port 48545
 *   (cd contracts && forge script script/DeployGuard.s.sol --rpc-url http://127.0.0.1:48545 \
 *       --private-key <anvil key 0> --broadcast)      # then drop the deployments file it wrote
 *   bun tools/mod/fork.ts --rpc http://127.0.0.1:48545 --factory 0x… [--mod 0x…] [--no-auto-award]
 *
 * As anvil's test account 1 (the asker): fills its USDC balance by writing the token's storage
 * (fork only), makes its guard G, raises a guarded Hand of 1 USDC with a deadline in 7 days, and
 * makes a live root link; the Hand's mod key is anvil's test account 4 unless --mod names another,
 * so attack.ts can sign as the mod here. As anvil's test account 3 (a helper): answers that link with a Give. It
 * prints the flags attack.ts takes, the live link and the give link. It refuses any RPC that is
 * not on this machine.
 *
 * The Hand's dataHash here is a plain marker, not a guarded Hand's description: the mod
 * would refuse its rule. That is enough for the guard's reverts, which never read it.
 */
import { aHandGuardAbi, aHandGuardFactoryAbi, answerData, domain, encodeGive, encodeLive, keyOfSeed, newSeed, openLink, readHand, signGiveWithKey, toText, type Give, type SignedGive } from "@ahand/sdk";
import { ANVIL_KEYS } from "@ahand/sdk/testing";
import { createPublicClient, type Abi, createWalletClient, encodeAbiParameters, http, keccak256, parseAbi, parseEventLogs, toHex, type Address, type Hex, type PublicClient } from "viem";
import { privateKeyToAccount, privateKeyToAddress } from "viem/accounts";

import { flagsOf, line, optional, requireLocal, text } from "./lib.ts";

const flags = flagsOf(process.argv.slice(2), ["rpc", "factory", "mod", "no-auto-award", "words"]);
const rpc = text(flags, "rpc");
requireLocal(rpc, "--rpc");
const factory = text(flags, "factory") as Address;
const client = createPublicClient({ transport: http(rpc) }) as PublicClient;
const chainId = await client.getChainId();

const asker = privateKeyToAccount(ANVIL_KEYS[1]!);
const helper = privateKeyToAccount(ANVIL_KEYS[3]!);
const wallet = (account: typeof asker) => createWalletClient({ account, transport: http(rpc) });

const erc20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function approve(address,uint256) returns (bool)"]);
/** Circle's FiatToken v2.2 keeps balances (with the blacklist bit) in the mapping at slot 9. */
const FIAT_TOKEN_BALANCES_SLOT = 9n;

async function send(account: typeof asker, call: { address: Address; abi: Abi; functionName: string; args: readonly unknown[] }): Promise<Hex> {
  const hash = await wallet(account).writeContract({ ...call, chain: null } as never);
  const receipt = await client.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`${String(call.functionName)} reverted: ${hash}`);
  return hash;
}

const core = (await client.readContract({ address: factory, abi: aHandGuardFactoryAbi, functionName: "core" })) as Address;
const usdc = (await client.readContract({ address: factory, abi: aHandGuardFactoryAbi, functionName: "measure" })) as Address;

// 1. USDC for the asker: write the balance slot on the fork, then read it back.
const slot = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [asker.address, FIAT_TOKEN_BALANCES_SLOT]));
await client.request({ method: "anvil_setStorageAt" as never, params: [usdc, slot, toHex(100_000_000n, { size: 32 })] as never });
const balance = await client.readContract({ address: usdc, abi: erc20, functionName: "balanceOf", args: [asker.address] });
if (balance !== 100_000_000n) throw new Error(`could not set the asker's USDC on this fork (reads ${balance})`);
line("asker", `${asker.address}, 100 USDC on the fork`);

// 2. The asker's guard.
await send(asker, { address: factory, abi: aHandGuardFactoryAbi, functionName: "create", args: [asker.address] });
const guard = (await client.readContract({ address: factory, abi: aHandGuardFactoryAbi, functionName: "guardOf", args: [asker.address] })) as Address;
line("guard G", guard);

// 3. A guarded Hand: 1 USDC, deadline in 7 days, expiry in 30.
const now = Number((await client.getBlock()).timestamp);
const seed = newSeed();
const rootKey = privateKeyToAddress(keyOfSeed(seed));
const mod = (optional(flags, "mod") as Address | undefined) ?? privateKeyToAddress(ANVIL_KEYS[4]!);
const reward = 1_000_000n;
await send(asker, { address: usdc, abi: erc20, functionName: "approve", args: [guard, reward] });
const raiseHash = await send(asker, {
  address: guard,
  abi: aHandGuardAbi,
  functionName: "raise",
  args: [
    { token: usdc, reward, expiry: now + 30 * 86_400, rootKey, payoutGasK: 250, minClaimBps: 8000, dataHash: keccak256(toHex("aHand mod fork rehearsal")) },
    { modKey: mod, deadline: now + 7 * 86_400, modThanks: flags["no-auto-award"] !== true, ruleHash: keccak256(toHex("rule")) },
  ],
});
const receipt = await client.getTransactionReceipt({ hash: raiseHash });
const [raised] = parseEventLogs({ abi: aHandGuardAbi, logs: receipt.logs, eventName: "Guarded" });
const handId = (raised as unknown as { args: { handId: bigint } }).args.handId;
line("guarded Hand", `${handId} on Core ${core}`);

// 4. A live root link, and a helper's Give on it.
const { hand } = await readHand(client, core, handId);
const coreDomain = domain(chainId, core);
const live = await encodeLive({ domain: coreDomain, hand, signedShakes: [], seed }, { canonicalCore: core });
const words = text(flags, "words", "Her name is Zhuldyz now, flat 14, the dog is Barsik.");
const answer = answerData(words);
const opened = await openLink(live, async () => hand, { canonicalCore: core });
const give: Give = { signer: helper.address, payee: helper.address, claimBps: opened.end.claimBps, routeHash: opened.end.routeHash, dataHash: answer.dataHash };
const signedGive: SignedGive = {
  give,
  keySig: await signGiveWithKey(keyOfSeed(seed), coreDomain, hand, give),
  giverSig: await signGiveWithKey(ANVIL_KEYS[3]!, coreDomain, hand, give),
};
const giveLink = await encodeGive({ domain: coreDomain, hand, signedShakes: [], signedGive }, { canonicalCore: core });

line("live link (secret: keep)", toText(live));
line("helper's give link", toText(giveLink));
console.log(`\nbun tools/mod/attack.ts --rpc ${rpc} --guard ${guard} --hand ${handId} --give '${toText(giveLink)}'`);
process.exit(0);
