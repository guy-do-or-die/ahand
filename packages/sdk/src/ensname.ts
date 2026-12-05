import { createPublicClient, fallback, getAddress, http, isAddressEqual, labelhash, namehash, parseAbi, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { mainnet } from "viem/chains";
import { normalize } from "viem/ens";

/**
 * A rule that names the person it seeks by an ENS name (a Hand with a mod, step C5a).
 *
 * The asker knows the person by a name the person chose and bound to their own key outside aHand.
 * At the raise the asker's client reads the name on Ethereum mainnet (read only) and seals the name,
 * its address, its holder and the block into the hidden rule. The found person signs a separate,
 * consent with the wallet `addr(name)`: it names the Hand and the Give signer, travels only
 * inside the sealed answer, and never reaches the chain (a Give signed by `addr(name)` would put
 * that address on chain at the thanks). The mod reads the name again when the answer arrives and
 * counts the consent only if the address and the holder are still the raise's and the name lives
 * past the Hand's deadline. The consent is EIP-712 typed data (domain aHand / consent/1, no chain).
 *
 * Privacy: the read carries the name in its calldata, so every read asks for it among decoys, all
 * in one Multicall3 batch, in random order: the RPC sees which names, not which one matters.
 */

/** ENS on Ethereum mainnet: the .eth registrar (ERC-721 by labelhash), the NameWrapper, the registry. */
export const ENS_MAINNET = {
  baseRegistrar: "0x57f1887a8BF19b14fC0dF6Fd9B2acc9Af147eA85",
  nameWrapper: "0xD4416b13d2b3a9aBae7AcD5D6C2BbDBE25686401",
  registry: "0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e",
} as const satisfies Record<string, Address>;

/** Public mainnet RPC with CORS `*` (S8's guard.mainnet). */
export const MAINNET_RPCS = ["https://ethereum-rpc.publicnode.com"] as const;

/** How many decoys ride with the name in one read. */
export const DECOYS = 15;

/** Long-lived names of projects and organisations, read beside the real one. */
export const DECOY_NAMES = [
  "ens.eth", "uniswap.eth", "gitcoin.eth", "safe.eth", "lido.eth", "aave.eth", "compound.eth", "makerdao.eth",
  "balancer.eth", "curve.eth", "sushi.eth", "yearn.eth", "optimism.eth", "arbitrum.eth", "base.eth", "coinbase.eth",
  "ethereum.eth", "metamask.eth", "rainbow.eth", "zora.eth", "lens.eth", "farcaster.eth", "opensea.eth", "chainlink.eth",
  "1inch.eth", "dydx.eth", "graph.eth", "rocketpool.eth", "nouns.eth", "poap.eth", "snapshot.eth", "argent.eth",
  "ledger.eth", "trezor.eth", "etherscan.eth", "devcon.eth", "protocolguild.eth", "frax.eth", "ether.eth", "wallet.eth",
] as const;

const REGISTRAR_ABI = parseAbi(["function ownerOf(uint256 id) view returns (address)", "function nameExpires(uint256 id) view returns (uint256)"]);
const WRAPPER_ABI = parseAbi(["function ownerOf(uint256 id) view returns (address)"]);
const REGISTRY_ABI = parseAbi(["function owner(bytes32 node) view returns (address)"]);

/** What a name says at one mainnet block. */
export interface PersonRecord {
  /** The name, normalised (ENSIP-15). */
  name: string;
  /** addr(name), coin 60; the zero address when unset. */
  addr: Address;
  /** Who holds the name: the registrant of a .eth name, or the NameWrapper's owner when wrapped; the registry owner of a subname. */
  holder: Address;
  /** When the name's .eth registration (its own, or its second-level parent's) runs out, unix seconds. */
  expiry: number;
  block: number;
}

/**
 * A mainnet client that batches every read of one tick into Multicall3, over the first RPC that
 * answers. The RPCs are always the caller's (a site's configuration, a CLI flag, MAINNET_RPCS), so
 * a build names only the addresses it was configured with.
 */
export function mainnetClient(rpcs: readonly string[]): PublicClient {
  return createPublicClient({
    chain: mainnet,
    transport: fallback(rpcs.map((url) => http(url, { timeout: 15_000, retryCount: 1 }))),
    batch: { multicall: { wait: 16, batchSize: 8192 } },
  }) as PublicClient;
}

/** The name normalised and split; only names under .eth are read. */
export function personName(input: string): { name: string; secondLevel: string } {
  const name = normalize(input.trim());
  const labels = name.split(".");
  if (labels.length < 2 || labels.at(-1) !== "eth" || labels.some((label) => label === "")) throw new Error("ens name: a name under .eth");
  return { name, secondLevel: labels.at(-2) as string };
}

function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = globalThis.crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** One name's reads, made in the same tick as the decoys' so they share the batch. */
async function readOne(client: PublicClient, input: string, blockNumber: bigint): Promise<PersonRecord> {
  const { name, secondLevel } = personName(input);
  const at = { blockNumber };
  const id = BigInt(labelhash(secondLevel));
  const twoLevel = name.split(".").length === 2;
  const node = namehash(name);
  // Every read up front, the wrapper's owner too, so the name's reads and the decoys' share one batch.
  const [addr, registrant, expiry, registryOwner, wrapped] = await Promise.all([
    client.getEnsAddress({ name, blockNumber, strict: false }).then((value) => value ?? zeroAddress, () => zeroAddress),
    client.readContract({ address: ENS_MAINNET.baseRegistrar, abi: REGISTRAR_ABI, functionName: "ownerOf", args: [id], ...at }).catch(() => zeroAddress),
    client.readContract({ address: ENS_MAINNET.baseRegistrar, abi: REGISTRAR_ABI, functionName: "nameExpires", args: [id], ...at }),
    client.readContract({ address: ENS_MAINNET.registry, abi: REGISTRY_ABI, functionName: "owner", args: [node], ...at }),
    client.readContract({ address: ENS_MAINNET.nameWrapper, abi: WRAPPER_ABI, functionName: "ownerOf", args: [BigInt(node)], ...at }).catch(() => zeroAddress),
  ]);
  const plain = twoLevel ? registrant : registryOwner;
  // A wrapped name's holder is the NameWrapper's owner of its node.
  const holder = isAddressEqual(plain, ENS_MAINNET.nameWrapper) || isAddressEqual(registryOwner, ENS_MAINNET.nameWrapper) ? wrapped : plain;
  return { name, addr: getAddress(addr), holder: getAddress(holder), expiry: Number(expiry), block: Number(blockNumber) };
}

/**
 * Reads a name on mainnet at one block, hidden among `decoys` other names in one Multicall3 batch.
 * A transport error throws: a name that could not be read is never "unset".
 */
export async function readPerson(client: PublicClient, input: string, o: { decoys?: number; blockNumber?: bigint } = {}): Promise<PersonRecord> {
  const { name } = personName(input);
  const blockNumber = o.blockNumber ?? (await client.getBlockNumber());
  const decoys = shuffled(DECOY_NAMES.filter((decoy) => decoy !== name)).slice(0, o.decoys ?? DECOYS);
  const all = shuffled([name, ...decoys]);
  const read = await Promise.all(all.map((each) => readOne(client, each, blockNumber).then((r) => r, (error: unknown) => (each === name ? Promise.reject(error) : undefined))));
  return read[all.indexOf(name)] as PersonRecord;
}

/** Why a second read does not stand for the raise's; undefined when it does. */
export type PersonChange = "not-resolved" | "addr-changed" | "holder-changed" | "expires-before-deadline";

/** The raise's record against the answer's: the same address and holder, a name that lives past the deadline. */
export function personChange(raised: Pick<PersonRecord, "addr" | "holder">, now: PersonRecord, deadline: number): PersonChange | undefined {
  if (now.addr === zeroAddress) return "not-resolved";
  if (!isAddressEqual(now.addr, raised.addr)) return "addr-changed";
  if (!isAddressEqual(now.holder, raised.holder)) return "holder-changed";
  if (now.expiry <= deadline) return "expires-before-deadline";
  return undefined;
}

/** What a consent names: the person's own name, the Hand, and the one Give it stands behind. */
export interface ConsentFor {
  name: string;
  chainId: number;
  core: Address;
  handId: bigint;
  /** The Give's signer: the consent is for this answer and no other. */
  signer: Address;
}

/** What the person confirms, in words, inside the typed consent (and shown on the consent page). */
export const CONSENT_STATEMENT = "This answer speaks for me. It moves no money and goes only to the mod.";

/** The consent's EIP-712 domain: no chain, since the person's wallet may be on any (the mod checks it on mainnet). */
export const CONSENT_DOMAIN = { name: "aHand", version: "consent/1" } as const;

export const CONSENT_TYPES = {
  Consent: [
    { name: "name", type: "string" },
    { name: "answerSigner", type: "address" },
    { name: "handId", type: "uint256" },
    { name: "chainId", type: "uint256" },
    { name: "core", type: "address" },
    { name: "statement", type: "string" },
  ],
} as const;

/**
 * The consent as the person's wallet shows it, field by field (EIP-712, as every confirmation in
 * aHand): their name, the answer's signer it stands behind, the Hand, and the plain statement.
 */
export function consentTypedData(c: ConsentFor) {
  const { name } = personName(c.name);
  return {
    domain: CONSENT_DOMAIN,
    types: CONSENT_TYPES,
    primaryType: "Consent" as const,
    message: { name, answerSigner: getAddress(c.signer), handId: c.handId, chainId: BigInt(c.chainId), core: getAddress(c.core), statement: CONSENT_STATEMENT },
  };
}

/** The consent in plain lines, for a page to show before the wallet asks. */
export function consentMessage(c: ConsentFor): string {
  const { name } = personName(c.name);
  return [`I am ${name}.`, `The answer signed by ${c.signer.toLowerCase()} speaks for me.`, `Hand ${c.handId} on chain ${c.chainId}, contract ${c.core.toLowerCase()}.`, CONSENT_STATEMENT.split(". ").slice(1).join(". ")].join("\n");
}

/** Whether `sig` is `addr`'s consent for this answer; an account with code answers by ERC-1271 (or ERC-6492) on mainnet. */
export async function checkConsent(client: PublicClient, addr: Address, sig: Hex, c: ConsentFor): Promise<boolean> {
  try {
    return await client.verifyTypedData({ address: addr, ...consentTypedData(c), signature: sig });
  } catch {
    return false;
  }
}
