import { AHAND_NAME, ENS_ROLE, JUDGE_ID_WRITES, JUDGE_NAME, JUDGE_RECORD, handLabel } from "@ahand/sdk";
import { getAddress, isAddress, keccak256, parseAbi, toHex, zeroAddress, type Address, type PublicClient } from "viem";

/**
 * The ENS role graph under the lens (READER §5.3): who holds which EAC role on the verifier's
 * registry and resolver and on the Hand's own name, read live from Ethereum Sepolia. It shows what
 * the page's trust does not rest on but a judge of the build may ask about: the owner of ahand.eth
 * holds everything at the root, the verifier's gas key J_id may write two records only, the
 * spawner may only register, and the asker holds nothing anywhere. The tree is the one
 * tools/ens-judge.mjs checks.
 */

/** The ENSv2 .eth registry on Ethereum Sepolia (contracts-v2 as deployed). */
export const ETH_REGISTRY: Address = "0xD4eBcbBdF463C9c45784603Db0dDD499BC44A8B4";

const registryAbi = parseAbi([
  "function getSubregistry(string) view returns (address)",
  "function getResolver(string) view returns (address)",
  "function getState(uint256) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))",
  "function roles(uint256,address) view returns (uint256)",
]);
const resolverAbi = parseAbi(["function roles(uint256,address) view returns (uint256)"]);

/** Every role and every admin bit: what `ALL` grants. */
export const ALL_ROLES = BigInt(`0x${"1".repeat(64)}`);

const REGISTRY_NAMES: [bigint, string][] = Object.entries(ENS_ROLE.registry).map(([name, bit]) => [bit, name]);
const RESOLVER_NAMES: [bigint, string][] = Object.entries(ENS_ROLE.resolver).map(([name, bit]) => [bit, name]);

/** A roles bitmap as names: `ALL`, `none`, or each role it holds, `+admin` where it holds that role's admin bit too. */
export function roleNames(bits: bigint, on: "registry" | "resolver"): string {
  if (bits === 0n) return "none";
  if (bits === ALL_ROLES) return "ALL";
  const names = on === "registry" ? REGISTRY_NAMES : RESOLVER_NAMES;
  const out: string[] = [];
  let known = 0n;
  for (const [bit, name] of names) {
    const admin = bit << ENS_ROLE.adminShift;
    if (bits & bit) out.push(bits & admin ? `${name}+admin` : name);
    else if (bits & admin) out.push(`${name} admin`);
    known |= bit | admin;
  }
  const rest = bits & ~known;
  if (rest) out.push(`0x${rest.toString(16)}`);
  return out.join(", ");
}

export interface RoleRow {
  /** Who: "owner", "J_id", "spawner", "asker", "K". */
  who: string;
  address: Address;
  /** Where → the roles held there, as names. */
  held: { where: string; roles: string }[];
}

export interface RoleGraph {
  registry: Address;
  resolver: Address;
  handName: string;
  handResolver?: Address;
  rows: RoleRow[];
}

/** Reads the graph; undefined when the verifier's name is not registered under ahand.eth. */
export async function readRoleGraph(ens: PublicClient, hand: { chainId: number; core: Address; handId: bigint }, people: { asker: Address; k: Address }): Promise<RoleGraph | undefined> {
  const read = <T>(address: Address, abi: typeof registryAbi | typeof resolverAbi, functionName: string, args: unknown[]) =>
    ens.readContract({ address, abi, functionName, args } as never) as Promise<T>;
  const ahandLabel = AHAND_NAME.split(".")[0]!;
  const judgeLabel = JUDGE_NAME.split(".")[0]!;
  const ahandRegistry = await read<Address>(ETH_REGISTRY, registryAbi, "getSubregistry", [ahandLabel]);
  if (ahandRegistry === zeroAddress) return undefined;
  const [registry, resolver] = await Promise.all([
    read<Address>(ahandRegistry, registryAbi, "getSubregistry", [judgeLabel]),
    read<Address>(ahandRegistry, registryAbi, "getResolver", [judgeLabel]),
  ]);
  if (registry === zeroAddress || resolver === zeroAddress) return undefined;

  const [owner, jId, spawnerText] = await Promise.all([
    ens.getEnsAddress({ name: AHAND_NAME }).catch(() => null),
    ens.getEnsAddress({ name: JUDGE_NAME }).catch(() => null),
    ens.getEnsText({ name: JUDGE_NAME, key: JUDGE_RECORD.spawner }).catch(() => null),
  ]);
  const spawner = spawnerText && isAddress(spawnerText.trim()) ? getAddress(spawnerText.trim()) : undefined;

  const label = handLabel(hand.chainId, hand.core, hand.handId);
  const handResolver = await read<Address>(registry, registryAbi, "getResolver", [label]).catch(() => zeroAddress);
  const state = await read<{ status: number; resource: bigint }>(registry, registryAbi, "getState", [BigInt(keccak256(toHex(label)))]).catch(() => undefined);
  const named = state !== undefined && state.status === 2;

  const people_: [string, Address | null | undefined][] = [
    ["owner", owner],
    ["J_id", jId],
    ["spawner", spawner],
    ["asker", people.asker],
    ["K", people.k],
  ];
  const rows: RoleRow[] = [];
  for (const [who, address] of people_) {
    if (!address) continue;
    const held: RoleRow["held"] = [];
    const [onRegistry, onResolver] = await Promise.all([read<bigint>(registry, registryAbi, "roles", [0n, address]), read<bigint>(resolver, resolverAbi, "roles", [0n, address])]);
    held.push({ where: `${JUDGE_NAME} registry`, roles: roleNames(onRegistry, "registry") });
    held.push({ where: `${JUDGE_NAME} resolver`, roles: roleNames(onResolver, "resolver") });
    if (who === "J_id") {
      for (const key of JUDGE_ID_WRITES) {
        const bits = await read<bigint>(resolver, resolverAbi, "roles", [BigInt(keccak256(toHex(key))), address]);
        held.push({ where: `${JUDGE_NAME} ${key}`, roles: roleNames(bits, "resolver") });
      }
    }
    if (named) {
      const [onName, onHandResolver] = await Promise.all([
        read<bigint>(registry, registryAbi, "roles", [state!.resource, address]),
        handResolver !== zeroAddress ? read<bigint>(handResolver, resolverAbi, "roles", [0n, address]) : Promise.resolve(0n),
      ]);
      held.push({ where: `${label} name`, roles: roleNames(onName, "registry") });
      held.push({ where: `${label} resolver`, roles: roleNames(onHandResolver, "resolver") });
    }
    rows.push({ who, address, held });
  }
  return { registry, resolver, handName: `${label}.${JUDGE_NAME}`, ...(named && handResolver !== zeroAddress ? { handResolver } : {}), rows };
}
