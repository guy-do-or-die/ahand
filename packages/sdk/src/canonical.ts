import { DEPLOYMENTS } from "@ahand/abi";
import { getContractAddress, type Address, type Hex } from "viem";

/**
 * The canonical Core: the one AHandCore everyone reads, at one address on every chain.
 *
 * Core cannot be changed or replaced at its address. It is created through the deterministic
 * CREATE2 deployer with a fixed salt, so its address follows from the hash of its initcode, and
 * anyone can rebuild that initcode from the repository and check it (contracts/deployments/ and
 * the deployment-record test in contracts/test/Deploy.t.sol). A new version of Core would be
 * another contract at another address.
 *
 * Links of version 1 and site addresses that leave Core's address out name this Core
 * (`LinkOptions.canonicalCore`), and the passport trusts this Core unless the caller names
 * another (`ProofOptions.coreBuild`): tests do, against a Core of their own, and so could a reader of
 * a future version.
 *
 * This Core is the one this tree builds, as its deployment record on Base Sepolia names it
 * (contracts/deployments/84532.json, through `@ahand/abi`): nothing here is written by hand. An
 * earlier Core (contracts/deployments/84532-history.json) is not a default: a link that leaves the
 * address out names this one.
 */

/** How a Core was created: CREATE2 from `factory`, with `salt`, of the initcode whose keccak256 is `initcodeHash`. */
export interface CoreBuild {
  /** The deterministic deployer Core is created through. */
  factory: Address;
  salt: Hex;
  /** keccak256 of Core's initcode, reproducible from the commit. */
  initcodeHash: Hex;
}

/** The canonical Core's CREATE2 inputs, from its record: the deterministic deployer every EVM chain has, and one salt everywhere, keccak256("aHand.core/1"). */
export const CANONICAL_CORE_BUILD: CoreBuild = {
  factory: DEPLOYMENTS[84532].factory,
  salt: DEPLOYMENTS[84532].salt,
  initcodeHash: DEPLOYMENTS[84532].initcodeHash,
};

/** The address CREATE2 gives a Core built this way. */
export function coreAddressOf(build: CoreBuild): Address {
  return getContractAddress({ opcode: "CREATE2", from: build.factory, salt: build.salt, bytecodeHash: build.initcodeHash });
}

/** The canonical Core's address, the same on every chain (tests check it is `coreAddressOf(CANONICAL_CORE_BUILD)`). */
export const CANONICAL_CORE: Address = DEPLOYMENTS[84532].core;
