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
 * This Core is the one this tree builds, after the audit's fixes, recorded on Base Sepolia
 * (contracts/deployments/84532.json) and pinned for Ethereum Sepolia. The earlier Core of Base
 * Sepolia (contracts/deployments/84532-history.json) is not a default: a link that leaves the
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

/** The canonical Core's CREATE2 inputs, as contracts/deployments/84532.json records them. */
export const CANONICAL_CORE_BUILD: CoreBuild = {
  // The deterministic deployment proxy that every EVM chain and every anvil has.
  factory: "0x4e59b44847b379578588920cA78FbF26c0B4956C",
  // keccak256("aHand.core/1"): the same salt on every chain.
  salt: "0x4f0ff848a233427c84043ed87224bdfcb9f141e864d27833ac5d1344e3a3347d",
  initcodeHash: "0xd852468126075fe5695147c3e8ba9098a5fafe4208cb884b05a68ac91415cbf4",
};

/** The address CREATE2 gives a Core built this way. */
export function coreAddressOf(build: CoreBuild): Address {
  return getContractAddress({ opcode: "CREATE2", from: build.factory, salt: build.salt, bytecodeHash: build.initcodeHash });
}

/** The canonical Core's address, the same on every chain (tests check it is `coreAddressOf(CANONICAL_CORE_BUILD)`). */
export const CANONICAL_CORE: Address = "0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7";
