#!/usr/bin/env bun
/**
 * Reverting attacks on a guarded Hand, sent as real transactions with an explicit gas limit, so
 * each one is mined with status 0 and an explorer shows it; the custom error is decoded from the
 * same call run first as `eth_call`.
 *
 *   bun tools/mod/attack.ts --rpc <Base RPC> --guard 0x<G> --hand <id> [--give '<give address>'] \
 *       [--ens-rpc <Sepolia RPC> --ens-hand <id>] [--only no-pick,early-award] [--dry]
 *
 *   attack            who                     what                                   expected
 *   no-pick           a helper (any key)      G.thank with the helper's own          InvalidThankSig
 *                                             "Thank" instead of the owner's
 *   below-floor       the asker (G's owner)   G.raise with minClaimBps 7999          MinClaimTooLow
 *   zero-reward       the asker               G.raise with reward 0                  RewardTooLow
 *   early-award       anyone, with K's Thank  G.thank before terms.deadline          BeforeDeadline
 *   jid-set-address   J_id                    setAddress(60) on mod.ahand.eth      EACUnauthorizedAccountRoles
 *   asker-hand-name   the asker               setText on a Hand's name           EACUnauthorizedAccountRoles
 *
 * The first four need --rpc, --guard and --hand (no-pick and early-award also a give link of that
 * Hand: any helper's answer). early-award needs the Hand's mod key too: the guard looks at the
 * deadline only under K's own signature, and any other is the no-pick revert. The last two need --ens-rpc (mod.ahand.eth on Ethereum Sepolia, or an anvil
 * fork of it) and asker-hand-name also --ens-hand. An attack whose inputs are missing is skipped
 * and says why. --dry runs every call as `eth_call` only and sends nothing.
 *
 * Keys (lib.ts keyFrom): HELPER_KEY_FILE, ASKER_KEY_FILE, JID_KEY_FILE, MOD_KEY_FILE; on a local
 * RPC anvil's public test keys 3, 1, 2 and 4 stand in (fork.ts raises its Hand with key 4 as the mod). Each sending key needs gas on its chain.
 */
import { aHandCoreAbi } from "@ahand/abi";
import { aHandGuardAbi, fromText, guardDomain, openLink, MOD_NAME, MOD_RECORD, readHand, THANK_TYPES, type SignedGive, type SignedShake } from "@ahand/sdk";
import { openAddress } from "../../packages/sdk/src/address.ts";
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  parseAbi,
  toHex,
  zeroAddress,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from "viem/accounts";

import { dnsName, flagsOf, isLocal, keyFrom, line, optional, revertOf, text } from "./lib.ts";

const ATTACKS = ["no-pick", "below-floor", "zero-reward", "early-award", "jid-set-address", "asker-hand-name"] as const;
type Attack = (typeof ATTACKS)[number];

const flags = flagsOf(process.argv.slice(2), ["rpc", "guard", "hand", "give", "ens-rpc", "ens-hand", "only", "dry", "gas"]);
const dry = flags.dry === true;
const only = new Set((optional(flags, "only") ?? ATTACKS.join(",")).split(",") as Attack[]);
for (const a of only) if (!ATTACKS.includes(a)) throw new Error(`unknown attack ${a} (known: ${ATTACKS.join(", ")})`);
const GAS = BigInt(text(flags, "gas", "600000"));

/** ENSv2 on Ethereum Sepolia: the ETH registry (READER.md §5.1). */
const ETH_REGISTRY: Address = "0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4";
const UNIVERSAL_RESOLVER: Address = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe";
const registryAbi = parseAbi(["function getSubregistry(string) view returns (address)", "function getResolver(string) view returns (address)"]);
/** A Hand's label (h<chain>-<core8>-<id>) comes from the spawner, never built here. */
const spawnerAbi = parseAbi(["function labelOf(uint256) view returns (string)"]);
const resolverAbi = parseAbi([
  "function setText(bytes,string,string)",
  "function setAddress(bytes,uint256,bytes)",
  "error EACUnauthorizedAccountRoles(uint256 resource, uint256 roleBitmap, address account)",
]);
const ERRORS = [...aHandGuardAbi, ...aHandCoreAbi, ...resolverAbi] as Abi;

const EXPLORERS: Record<number, string> = {
  84532: "https://sepolia.basescan.org/tx/",
  11155111: "https://sepolia.etherscan.io/tx/",
};

interface Call {
  chain: "hands" | "ens";
  key: Hex;
  address: Address;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
}

interface Planned {
  expected: string;
  who: string;
  call?: Call;
  skip?: string;
}

/* ------------------------------------------------------------------ chains */

const handsRpc = optional(flags, "rpc");
const ensRpc = optional(flags, "ens-rpc");
const hands = handsRpc ? (createPublicClient({ transport: http(handsRpc) }) as PublicClient) : undefined;
const ens = ensRpc ? (createPublicClient({ transport: http(ensRpc) }) as PublicClient) : undefined;
const handsChainId = hands ? await hands.getChainId() : 0;
const ensChainId = ens ? await ens.getChainId() : 0;

const guard = optional(flags, "guard") as Address | undefined;
const handId = optional(flags, "hand") !== undefined ? BigInt(text(flags, "hand")) : undefined;

async function terms() {
  return hands!.readContract({ address: guard!, abi: aHandGuardAbi, functionName: "terms", args: [handId!] }) as Promise<{
    modKey: Address;
    deadline: number;
    modThanks: boolean;
    ruleHash: Hex;
  }>;
}

async function now(client: PublicClient): Promise<number> {
  return Number((await client.getBlock()).timestamp);
}

/** A raise that passes every check but the one the attack breaks. */
async function raiseArgs(overrides: { reward?: bigint; minClaimBps?: number }) {
  const usdc = (await hands!.readContract({ address: guard!, abi: aHandGuardAbi, functionName: "measure" })) as Address;
  const t = await now(hands!);
  return [
    {
      token: usdc,
      reward: overrides.reward ?? 1_000_000n,
      expiry: t + 30 * 86_400,
      rootKey: privateKeyToAddress(generatePrivateKey()),
      payoutGasK: 250,
      minClaimBps: overrides.minClaimBps ?? 8000,
      dataHash: keccak256(toHex("aHand mod attack")),
    },
    { modKey: privateKeyToAddress(generatePrivateKey()), deadline: t + 7 * 86_400, modThanks: true, ruleHash: keccak256(toHex("rule")) },
  ] as const;
}

/** The mod registry's resolver for a label, read registry by registry (a missing name's UR lookup walks up to its parent). */
async function handResolver(label: string): Promise<Address> {
  const ahand = await ens!.readContract({ address: ETH_REGISTRY, abi: registryAbi, functionName: "getSubregistry", args: ["ahand"] });
  const mod = await ens!.readContract({ address: ahand, abi: registryAbi, functionName: "getSubregistry", args: [MOD_NAME.split(".")[0]!] });
  if (mod === zeroAddress) throw new Error(`${MOD_NAME} has no registry yet`);
  return ens!.readContract({ address: mod, abi: registryAbi, functionName: "getResolver", args: [label] });
}

/** The helper's Give that --give names, with its route and its hash in Core; or why there is none. */
async function givenOf(): Promise<{ signedShakes: SignedShake[]; signedGive: SignedGive; giveHash: Hex } | string> {
  const giveText = optional(flags, "give");
  if (!giveText) return "needs --give (a helper's give address or link for this Hand)";
  const core = (await hands!.readContract({ address: guard!, abi: aHandGuardAbi, functionName: "core" })) as Address;
  const getHand = async (head: { core: Address; handId: bigint }) => (await readHand(hands!, head.core, head.handId)).hand;
  const options = { canonicalCore: core, siteChain: handsChainId };
  // A give address (site/…#link) or the bare link text.
  const opened = giveText.includes("#") ? await openAddress(giveText, getHand, options) : await openLink(fromText(giveText), getHand, options);
  if (!opened.signedGive) return "--give is not a give link";
  const giveHash = (await hands!.readContract({
    address: core,
    abi: aHandCoreAbi,
    functionName: "checkGive",
    args: [handId!, opened.signedShakes, opened.signedGive],
  })) as Hex;
  return { signedShakes: opened.signedShakes as SignedShake[], signedGive: opened.signedGive as SignedGive, giveHash };
}

/** A Thank of this Hand's Give in the guard's domain, signed by `key`. */
function thankSig(key: Hex, giveHash: Hex, cardsHash: Hex): Promise<Hex> {
  return privateKeyToAccount(key).signTypedData({
    domain: guardDomain(handsChainId, guard!),
    types: THANK_TYPES,
    primaryType: "Thank",
    message: { handId: handId!, giveHash, cardsHash },
  });
}

/* ------------------------------------------------------------------- plans */

async function plan(attack: Attack): Promise<Planned> {
  const handsLocal = handsRpc ? isLocal(handsRpc) : false;
  const ensLocal = ensRpc ? isLocal(ensRpc) : false;
  switch (attack) {
    case "no-pick": {
      const p: Planned = { expected: "InvalidThankSig", who: "a helper" };
      if (!hands || !guard || handId === undefined) return { ...p, skip: "needs --rpc, --guard, --hand" };
      const given = await givenOf();
      if (typeof given === "string") return { ...p, skip: given };
      const key = keyFrom("HELPER_KEY_FILE", 3, handsLocal);
      const cardsHash = keccak256(toHex("cards the asker never saw"));
      // The helper signs a Thank with their own key: well formed, the wrong signer.
      const sig = await thankSig(key, given.giveHash, cardsHash);
      const args = [handId, given.signedShakes, given.signedGive, cardsHash, sig] as const;
      return { ...p, call: { chain: "hands", key, address: guard, abi: aHandGuardAbi as Abi, functionName: "thank", args } };
    }
    case "below-floor":
    case "zero-reward": {
      const p: Planned = { expected: attack === "below-floor" ? "MinClaimTooLow" : "RewardTooLow", who: "the asker (G's owner)" };
      if (!hands || !guard) return { ...p, skip: "needs --rpc, --guard" };
      const key = keyFrom("ASKER_KEY_FILE", 1, handsLocal);
      const args = await raiseArgs(attack === "below-floor" ? { minClaimBps: 7999 } : { reward: 0n });
      return { ...p, call: { chain: "hands", key, address: guard, abi: aHandGuardAbi as Abi, functionName: "raise", args } };
    }
    case "early-award": {
      const p: Planned = { expected: "BeforeDeadline", who: "anyone, with K's Thank" };
      if (!hands || !guard || handId === undefined) return { ...p, skip: "needs --rpc, --guard, --hand" };
      const t = await terms();
      if (!t.modThanks) return { ...p, skip: `Hand ${handId} has no modThanks: it would revert ModThanksOff` };
      if ((await now(hands)) >= t.deadline) return { ...p, skip: `Hand ${handId} is past its deadline` };
      const given = await givenOf();
      if (typeof given === "string") return { ...p, skip: given };
      // Only K's own Thank reaches the guard's look at the deadline.
      const modKey = keyFrom("MOD_KEY_FILE", 4, handsLocal);
      if (privateKeyToAddress(modKey).toLowerCase() !== t.modKey.toLowerCase()) return { ...p, skip: `the mod key at hand is not Hand ${handId}'s (terms.modKey ${t.modKey})` };
      const key = keyFrom("HELPER_KEY_FILE", 3, handsLocal);
      const cardsHash = keccak256(toHex("cards before the deadline"));
      const sig = await thankSig(modKey, given.giveHash, cardsHash);
      const args = [handId, given.signedShakes, given.signedGive, cardsHash, sig] as const;
      return { ...p, call: { chain: "hands", key, address: guard, abi: aHandGuardAbi as Abi, functionName: "thank", args } };
    }
    case "jid-set-address": {
      const p: Planned = { expected: "EACUnauthorizedAccountRoles", who: "J_id (the mod's gas key)" };
      if (!ens) return { ...p, skip: "needs --ens-rpc" };
      const resolver = await ens.getEnsResolver({ name: MOD_NAME, universalResolverAddress: UNIVERSAL_RESOLVER });
      const parent = await ens.getEnsResolver({ name: "ahand.eth", universalResolverAddress: UNIVERSAL_RESOLVER });
      // A name without a resolver of its own is read through its parent's: then this tries ahand.eth's.
      if (resolver === parent) p.who += `, ${MOD_NAME} not set up yet: ahand.eth's resolver`;
      const key = keyFrom("JID_KEY_FILE", 2, ensLocal);
      // J_id tries to point mod.ahand.eth at itself: it may write two text keys, never an address.
      const args = [dnsName(MOD_NAME), 60n, privateKeyToAddress(key)] as const;
      return { ...p, call: { chain: "ens", key, address: resolver, abi: resolverAbi as Abi, functionName: "setAddress", args } };
    }
    case "asker-hand-name": {
      const p: Planned = { expected: "EACUnauthorizedAccountRoles", who: "the asker" };
      if (!ens) return { ...p, skip: "needs --ens-rpc" };
      const id = optional(flags, "ens-hand");
      if (!id) return { ...p, skip: "needs --ens-hand (a guarded Hand with a name)" };
      const spawner = await ens.getEnsText({ name: MOD_NAME, key: MOD_RECORD.spawner, universalResolverAddress: UNIVERSAL_RESOLVER });
      if (!spawner) return { ...p, skip: `${MOD_NAME} names no spawner yet` };
      const label = await ens.readContract({ address: spawner as Address, abi: spawnerAbi, functionName: "labelOf", args: [BigInt(id)] });
      const name = `${label}.${MOD_NAME}`;
      const resolver = await handResolver(label);
      if (resolver === zeroAddress) return { ...p, skip: `${name} has no resolver` };
      const key = keyFrom("ASKER_KEY_FILE", 1, ensLocal);
      // The asker tries to swap the rule the helpers' apps check against.
      const args = [dnsName(name), "ahand.rule", keccak256(toHex("an easier rule"))] as const;
      return { ...p, call: { chain: "ens", key, address: resolver, abi: resolverAbi as Abi, functionName: "setText", args } };
    }
  }
}

/* --------------------------------------------------------------------- run */

let failures = 0;
for (const attack of ATTACKS) {
  if (!only.has(attack)) continue;
  let planned: Planned;
  try {
    planned = await plan(attack);
  } catch (error) {
    line(attack, `skipped: ${error instanceof Error ? error.message : String(error)}`);
    continue;
  }
  if (!planned.call) {
    line(attack, `skipped: ${planned.skip}`);
    continue;
  }
  const { call } = planned;
  const client = call.chain === "hands" ? hands! : ens!;
  const chainId = call.chain === "hands" ? handsChainId : ensChainId;
  const account = privateKeyToAccount(call.key);

  let decoded = "did not revert";
  try {
    await client.simulateContract({ account, address: call.address, abi: call.abi, functionName: call.functionName, args: call.args } as never);
  } catch (error) {
    decoded = revertOf(error, ERRORS);
  }
  const ok = decoded.startsWith(`${planned.expected}(`) || decoded === planned.expected;
  if (!ok) failures++;
  line(`${attack} (${planned.who})`, `${ok ? "reverts" : "UNEXPECTED"}: ${decoded}`);

  if (dry || !ok) continue;
  const wallet = createWalletClient({ account, transport: http(call.chain === "hands" ? handsRpc! : ensRpc!) });
  const hash = await wallet.writeContract({ address: call.address, abi: call.abi, functionName: call.functionName, args: call.args, gas: GAS, chain: null } as never);
  const receipt = await client.waitForTransactionReceipt({ hash });
  const rpcUsed = call.chain === "hands" ? handsRpc! : ensRpc!;
  const explorer = isLocal(rpcUsed) ? undefined : EXPLORERS[chainId];
  line("", `status ${receipt.status === "success" ? 1 : 0}, gas used ${receipt.gasUsed}: ${explorer ? explorer + hash : `${hash} (local)`}`);
  if (receipt.status === "success") failures++;
}
process.exit(failures === 0 ? 0 : 1);
