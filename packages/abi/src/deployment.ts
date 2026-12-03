// The deployment JSON that contracts/script/Deploy.s.sol writes (contracts/deployments/README.md),
// and a reader that refuses anything else. Hand-written; index.ts re-exports it.

/** `usd`: MockUSD. `blacklist`: BlacklistToken (a blocked payee's payout waits in Core as pending). */
export type TokenKind = "usd" | "blacklist";

export type HexAddress = `0x${string}`;
export type Hex32 = `0x${string}`;

export interface DeploymentToken {
  readonly address: HexAddress;
  readonly symbol: string;
  readonly decimals: number;
  readonly kind: TokenKind;
}

export interface Deployment {
  readonly chainId: number;
  /** AHandCore: create2(factory, salt, initcodeHash). */
  readonly core: HexAddress;
  /** The deterministic deployer, 0x4e59b44847b379578588920cA78FbF26c0B4956C. */
  readonly factory: HexAddress;
  /** keccak256("aHand.core/1"). */
  readonly salt: Hex32;
  /** keccak256 of AHandCore's creation code: reproducible from `commit` with the settings below. */
  readonly initcodeHash: Hex32;
  /** keccak256 of the code at `core`. Information only: EIP-712 immutables differ per chain. */
  readonly runtimeHash: Hex32;
  /** A block at or before Core's deployment; 0 when unknown (scan from genesis). */
  readonly deployBlock: number;
  /** The test tokens on 31337; empty elsewhere. */
  readonly tokens: readonly DeploymentToken[];
  /** The test stand-in for Multicall3's aggregate3 on 31337; null elsewhere. */
  readonly forwarder: HexAddress | null;
  /** KeyAccountFactory on 31337; null elsewhere. */
  readonly accountFactory: HexAddress | null;
  /** AHandTip over this Core, where one is deployed: on 31337 now. The field is optional in the file; absent reads as null. */
  readonly tip: HexAddress | null;
  /** The git commit the Core was built from, when the deployer said so. */
  readonly commit: string | null;
  /** Whether src/ or foundry.toml differed from `commit`, when the deployer said so. */
  readonly dirty: boolean | null;
  readonly solc: string;
  readonly optimizerRuns: number;
  readonly evmVersion: string;
  readonly oz: string;
}

export class DeploymentError extends Error {
  constructor(message: string) {
    super(`deployment JSON: ${message}`);
    this.name = "DeploymentError";
  }
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const KINDS: readonly TokenKind[] = ["usd", "blacklist"];
const FIELDS = [
  "chainId", "core", "factory", "salt", "initcodeHash", "runtimeHash", "deployBlock", "tokens",
  "forwarder", "accountFactory", "commit", "dirty", "solc", "optimizerRuns", "evmVersion", "oz",
] as const;

/** `core` of a placeholder. */
export const NO_CORE = "0x0000000000000000000000000000000000000000";

/**
 * The placeholder of a chain: the record committed for a chain before Core is deployed there
 * (contracts/deployments/8453.json, docs/deploy.md "Genesis on Base"). Every value is zero, empty or
 * null, so nothing reads it as a deployment: parseDeployment refuses it, the generation leaves the
 * chain out of DEPLOYMENTS, contracts/script/check-deployment.sh stops on it, and Deploy.s.sol
 * writes the real record over it.
 */
export function placeholderOf(chainId: number) {
  const zero32 = `0x${"0".repeat(64)}`;
  return {
    chainId, core: NO_CORE, factory: NO_CORE, salt: zero32, initcodeHash: zero32, runtimeHash: zero32, deployBlock: 0,
    tokens: [], forwarder: null, accountFactory: null, commit: null, dirty: null, solc: "", optimizerRuns: 0, evmVersion: "", oz: "",
  };
}

/** Whether a parsed deployment JSON is exactly its chain's placeholder. */
export function isPlaceholder(input: unknown): boolean {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return false;
  const chainId = (input as { chainId?: unknown }).chainId;
  if (typeof chainId !== "number") return false;
  const want = placeholderOf(chainId);
  const keys = Object.keys(input);
  return (
    keys.length === Object.keys(want).length &&
    keys.every((key) => key in want && JSON.stringify((input as Record<string, unknown>)[key]) === JSON.stringify(want[key as keyof typeof want]))
  );
}

function record(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new DeploymentError(`${where} is not an object`);
  return value as Record<string, unknown>;
}

function address(value: unknown, where: string): HexAddress {
  if (typeof value !== "string" || !ADDRESS.test(value)) throw new DeploymentError(`${where} is not an address`);
  return value as HexAddress;
}

function hash(value: unknown, where: string): Hex32 {
  if (typeof value !== "string" || !HASH.test(value)) throw new DeploymentError(`${where} is not a 32-byte hex value`);
  return value as Hex32;
}

function count(value: unknown, where: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new DeploymentError(`${where} is not a whole number`);
  return value;
}

function text(value: unknown, where: string): string {
  if (typeof value !== "string" || value.length === 0) throw new DeploymentError(`${where} is not a text`);
  return value;
}

/** Freezes a record and its tokens, so no code that holds it can change where it points. */
export function freezeDeployment(deployment: Deployment): Deployment {
  for (const token of deployment.tokens) Object.freeze(token);
  Object.freeze(deployment.tokens);
  return Object.freeze(deployment);
}

function json(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch (error) {
    throw new DeploymentError(`the file is not JSON: ${(error as Error).message}`);
  }
}

/**
 * Reads a deployment JSON (parsed or as text) and returns it typed and frozen, or throws
 * DeploymentError naming the first field that is missing or malformed. It checks the shape only: an
 * address may be in any case, and its EIP-55 checksum is not checked here (the package has no
 * keccak). Whether the values agree is checked elsewhere: for the records this package ships, by the
 * plugin that generates them (plugins/deployments.ts: checksums, factory, salt, initcode hash, create2
 * address); against the chain, by `contracts/script/check-deployment.sh` and the app's Core check.
 * A placeholder (placeholderOf) is refused: it records no deployment.
 */
export function parseDeployment(input: unknown): Deployment {
  const raw = record(typeof input === "string" ? json(input) : input, "the file");
  for (const key of FIELDS) {
    if (!(key in raw)) throw new DeploymentError(`field ${key} is missing`);
  }

  const chainId = count(raw.chainId, "chainId");
  const local = chainId === 31337;
  if (isPlaceholder(raw)) throw new DeploymentError(`chain ${chainId} has a placeholder, not a deployment: Core is not deployed there yet`);
  if (typeof raw.core === "string" && raw.core.toLowerCase() === NO_CORE) {
    throw new DeploymentError("core is the zero address, yet the other fields are not a placeholder's: fill in every field or none");
  }

  if (!Array.isArray(raw.tokens)) throw new DeploymentError("tokens is not a list");
  const tokens = raw.tokens.map((entry, i): DeploymentToken => {
    const token = record(entry, `tokens[${i}]`);
    const kind = token.kind;
    if (!KINDS.includes(kind as TokenKind)) throw new DeploymentError(`tokens[${i}].kind is not one of ${KINDS.join(", ")}`);
    const decimals = count(token.decimals, `tokens[${i}].decimals`);
    if (decimals > 255) throw new DeploymentError(`tokens[${i}].decimals is above 255`);
    return {
      address: address(token.address, `tokens[${i}].address`),
      symbol: text(token.symbol, `tokens[${i}].symbol`),
      decimals,
      kind: kind as TokenKind,
    };
  });

  const giver = (key: "forwarder" | "accountFactory"): HexAddress | null => {
    if (raw[key] === null) {
      if (local) throw new DeploymentError(`${key} is null on chain 31337`);
      return null;
    }
    if (!local) throw new DeploymentError(`${key} is set off chain 31337: test code is never deployed there`);
    return address(raw[key], key);
  };

  if (raw.commit !== null && (typeof raw.commit !== "string" || !COMMIT.test(raw.commit))) {
    throw new DeploymentError("commit is neither null nor a 40-digit commit");
  }
  if (raw.dirty !== null && typeof raw.dirty !== "boolean") throw new DeploymentError("dirty is neither null nor true or false");

  return freezeDeployment({
    chainId,
    core: address(raw.core, "core"),
    factory: address(raw.factory, "factory"),
    salt: hash(raw.salt, "salt"),
    initcodeHash: hash(raw.initcodeHash, "initcodeHash"),
    runtimeHash: hash(raw.runtimeHash, "runtimeHash"),
    deployBlock: count(raw.deployBlock, "deployBlock"),
    tokens,
    forwarder: giver("forwarder"),
    accountFactory: giver("accountFactory"),
    tip: raw.tip === undefined || raw.tip === null ? null : address(raw.tip, "tip"),
    commit: raw.commit as string | null,
    dirty: raw.dirty as boolean | null,
    solc: text(raw.solc, "solc"),
    optimizerRuns: count(raw.optimizerRuns, "optimizerRuns"),
    evmVersion: text(raw.evmVersion, "evmVersion"),
    oz: text(raw.oz, "oz"),
  });
}
