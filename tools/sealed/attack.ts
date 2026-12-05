#!/usr/bin/env bun
/**
 * Reverting attacks on a guarded Hand, sent as real transactions with an explicit gas limit, so
 * each one is mined with status 0 and an explorer shows it; the custom error is decoded from the
 * same call run first as `eth_call`.
 *
 *   bun tools/sealed/attack.ts --rpc <Base RPC> --guard 0x<G> --hand <id> [--give '<give address>'] \
 *       [--ens-rpc <Sepolia RPC> --ens-hand <id>] [--only no-pick,early-award] [--dry]
 *
 *   attack            who                     what                                   expected
 *   no-pick           a helper (any key)      G.thankPicked with the helper's own    BadPick
 *                                             "Pick" instead of the owner's
 *   below-floor       the asker (G's owner)   G.raise with minClaimBps 7999          BelowFloor
 *   zero-reward       the asker               G.raise with reward 0                  BelowReward
 *   early-award       anyone                  G.award before terms.deadline          TooEarly
 *   jid-set-address   J_id                    setAddress(60) on mod.ahand.eth      EACUnauthorizedAccountRoles
 *   asker-hand-name   the asker               setText on a Hand's name           EACUnauthorizedAccountRoles
 *
 * The first four need --rpc, --guard and --hand (no-pick also a give link of that Hand: any
 * helper's answer); the last two need --ens-rpc (mod.ahand.eth on Ethereum Sepolia, or an anvil
 * fork of it) and asker-hand-name also --ens-hand. An attack whose inputs are missing is skipped
 * and says why. --dry runs every call as `eth_call` only and sends nothing.
 *
 * Keys (lib.ts keyFrom): HELPER_KEY_FILE, ASKER_KEY_FILE, JID_KEY_FILE; on a local RPC anvil's
 * public test keys 3, 1 and 2 stand in. Each sending key needs gas on its chain.
 */
import { aHandCoreAbi } from "@ahand/abi";
import { aHandGuardAbi, fromText, guardDomain, openLink, JUDGE_NAME, JUDGE_RECORD, PICK_TYPES, readHand, type SignedGive, type SignedShake } from "@ahand/sdk";
import { openAddress } from "../../packages/sdk/src/address.ts";
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  parseAbi,
  toHex,
  zeroAddress,
  zeroHash,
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
  chain: "base" | "ens";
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

const baseRpc = optional(flags, "rpc");
const ensRpc = optional(flags, "ens-rpc");
const base = baseRpc ? (createPublicClient({ transport: http(baseRpc) }) as PublicClient) : undefined;
const ens = ensRpc ? (createPublicClient({ transport: http(ensRpc) }) as PublicClient) : undefined;
const baseChainId = base ? await base.getChainId() : 0;
const ensChainId = ens ? await ens.getChainId() : 0;

const guard = optional(flags, "guard") as Address | undefined;
const handId = optional(flags, "hand") !== undefined ? BigInt(text(flags, "hand")) : undefined;

async function terms() {
  return base!.readContract({ address: guard!, abi: aHandGuardAbi, functionName: "terms", args: [handId!] }) as Promise<{
    verifier: Address;
    deadline: number;
    autoAward: boolean;
    ruleHash: Hex;
  }>;
}

async function now(client: PublicClient): Promise<number> {
  return Number((await client.getBlock()).timestamp);
}

/** A raise that passes every check but the one the attack breaks. */
async function raiseArgs(overrides: { reward?: bigint; minClaimBps?: number }) {
  const usdc = (await base!.readContract({ address: guard!, abi: aHandGuardAbi, functionName: "usdc" })) as Address;
  const t = await now(base!);
  return [
    {
      token: usdc,
      reward: overrides.reward ?? 1_000_000n,
      expiry: t + 30 * 86_400,
      rootKey: privateKeyToAddress(generatePrivateKey()),
      payoutGasK: 250,
      minClaimBps: overrides.minClaimBps ?? 8000,
      dataHash: keccak256(toHex("sealed-reader attack")),
    },
    { verifier: privateKeyToAddress(generatePrivateKey()), deadline: t + 7 * 86_400, autoAward: true, ruleHash: keccak256(toHex("rule")) },
  ] as const;
}

/** The verifier registry's resolver for a label, read registry by registry (a missing name's UR lookup walks up to its parent). */
async function handResolver(label: string): Promise<Address> {
  const ahand = await ens!.readContract({ address: ETH_REGISTRY, abi: registryAbi, functionName: "getSubregistry", args: ["ahand"] });
  const judge = await ens!.readContract({ address: ahand, abi: registryAbi, functionName: "getSubregistry", args: [JUDGE_NAME.split(".")[0]!] });
  if (judge === zeroAddress) throw new Error(`${JUDGE_NAME} has no registry yet`);
  return ens!.readContract({ address: judge, abi: registryAbi, functionName: "getResolver", args: [label] });
}

/* ------------------------------------------------------------------- plans */

async function plan(attack: Attack): Promise<Planned> {
  const baseLocal = baseRpc ? isLocal(baseRpc) : false;
  const ensLocal = ensRpc ? isLocal(ensRpc) : false;
  switch (attack) {
    case "no-pick": {
      const p: Planned = { expected: "BadPick", who: "a helper" };
      if (!base || !guard || handId === undefined) return { ...p, skip: "needs --rpc, --guard, --hand" };
      const giveText = optional(flags, "give");
      if (!giveText) return { ...p, skip: "needs --give (a helper's give address or link for this Hand)" };
      const core = (await base.readContract({ address: guard, abi: aHandGuardAbi, functionName: "core" })) as Address;
      const getHand = async (head: { core: Address; handId: bigint }) => (await readHand(base, head.core, head.handId)).hand;
      const options = { canonicalCore: core, siteChain: baseChainId };
      // A give address (site/…#link) or the bare link text.
      const opened = giveText.includes("#") ? await openAddress(giveText, getHand, options) : await openLink(fromText(giveText), getHand, options);
      if (!opened.signedGive) return { ...p, skip: "--give is not a give link" };
      const key = keyFrom("HELPER_KEY_FILE", 3, baseLocal);
      const cardsHash = keccak256(toHex("cards the asker never saw"));
      const giveHash = (await base.readContract({
        address: core,
        abi: aHandCoreAbi,
        functionName: "checkGive",
        args: [handId, opened.signedShakes, opened.signedGive],
      })) as Hex;
      // The helper signs a Pick with their own key: well formed, the wrong signer.
      const pickSig = await privateKeyToAccount(key).signTypedData({
        domain: guardDomain(baseChainId, guard),
        types: PICK_TYPES,
        primaryType: "Pick",
        message: { handId, giveHash, cardsHash },
      });
      const args = [handId, opened.signedShakes as SignedShake[], opened.signedGive as SignedGive, cardsHash, pickSig] as const;
      return { ...p, call: { chain: "base", key, address: guard, abi: aHandGuardAbi as Abi, functionName: "thankPicked", args } };
    }
    case "below-floor":
    case "zero-reward": {
      const p: Planned = { expected: attack === "below-floor" ? "BelowFloor" : "BelowReward", who: "the asker (G's owner)" };
      if (!base || !guard) return { ...p, skip: "needs --rpc, --guard" };
      const key = keyFrom("ASKER_KEY_FILE", 1, baseLocal);
      const args = await raiseArgs(attack === "below-floor" ? { minClaimBps: 7999 } : { reward: 0n });
      return { ...p, call: { chain: "base", key, address: guard, abi: aHandGuardAbi as Abi, functionName: "raise", args } };
    }
    case "early-award": {
      const p: Planned = { expected: "TooEarly", who: "anyone" };
      if (!base || !guard || handId === undefined) return { ...p, skip: "needs --rpc, --guard, --hand" };
      const t = await terms();
      if (!t.autoAward) return { ...p, skip: `Hand ${handId} has no autoAward: it would revert NoAutoAward` };
      if ((await now(base)) >= t.deadline) return { ...p, skip: `Hand ${handId} is past its deadline` };
      const key = keyFrom("HELPER_KEY_FILE", 3, baseLocal);
      const give: SignedGive = {
        give: { signer: zeroAddress, payee: zeroAddress, claimBps: 0, routeHash: zeroHash, dataHash: zeroHash },
        keySig: "0x",
        giverSig: "0x",
      };
      const args = [handId, [], give, zeroHash, "0x"] as const;
      return { ...p, call: { chain: "base", key, address: guard, abi: aHandGuardAbi as Abi, functionName: "award", args } };
    }
    case "jid-set-address": {
      const p: Planned = { expected: "EACUnauthorizedAccountRoles", who: "J_id (the verifier's gas key)" };
      if (!ens) return { ...p, skip: "needs --ens-rpc" };
      const resolver = await ens.getEnsResolver({ name: JUDGE_NAME, universalResolverAddress: UNIVERSAL_RESOLVER });
      const parent = await ens.getEnsResolver({ name: "ahand.eth", universalResolverAddress: UNIVERSAL_RESOLVER });
      // A name without a resolver of its own is read through its parent's: then this tries ahand.eth's.
      if (resolver === parent) p.who += `, ${JUDGE_NAME} not set up yet: ahand.eth's resolver`;
      const key = keyFrom("JID_KEY_FILE", 2, ensLocal);
      // J_id tries to point mod.ahand.eth at itself: it may write two text keys, never an address.
      const args = [dnsName(JUDGE_NAME), 60n, privateKeyToAddress(key)] as const;
      return { ...p, call: { chain: "ens", key, address: resolver, abi: resolverAbi as Abi, functionName: "setAddress", args } };
    }
    case "asker-hand-name": {
      const p: Planned = { expected: "EACUnauthorizedAccountRoles", who: "the asker" };
      if (!ens) return { ...p, skip: "needs --ens-rpc" };
      const id = optional(flags, "ens-hand");
      if (!id) return { ...p, skip: "needs --ens-hand (a guarded Hand with a name)" };
      const spawner = await ens.getEnsText({ name: JUDGE_NAME, key: JUDGE_RECORD.spawner, universalResolverAddress: UNIVERSAL_RESOLVER });
      if (!spawner) return { ...p, skip: `${JUDGE_NAME} names no spawner yet` };
      const label = await ens.readContract({ address: spawner as Address, abi: spawnerAbi, functionName: "labelOf", args: [BigInt(id)] });
      const name = `${label}.${JUDGE_NAME}`;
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
  const client = call.chain === "base" ? base! : ens!;
  const chainId = call.chain === "base" ? baseChainId : ensChainId;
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
  const wallet = createWalletClient({ account, transport: http(call.chain === "base" ? baseRpc! : ensRpc!) });
  const hash = await wallet.writeContract({ address: call.address, abi: call.abi, functionName: call.functionName, args: call.args, gas: GAS, chain: null } as never);
  const receipt = await client.waitForTransactionReceipt({ hash });
  const rpcUsed = call.chain === "base" ? baseRpc! : ensRpc!;
  const explorer = isLocal(rpcUsed) ? undefined : EXPLORERS[chainId];
  line("", `status ${receipt.status === "success" ? 1 : 0}, gas used ${receipt.gasUsed}: ${explorer ? explorer + hash : `${hash} (local)`}`);
  if (receipt.status === "success") failures++;
}
process.exit(failures === 0 ? 0 : 1);
