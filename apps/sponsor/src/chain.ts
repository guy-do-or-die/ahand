import { aHandCoreAbi } from "@ahand/abi";
import {
  createPublicClient,
  encodeFunctionData,
  http,
  HttpRequestError,
  isAddressEqual,
  keccak256,
  numberToHex,
  parseAbi,
  parseEventLogs,
  RpcRequestError,
  size,
  type Address,
  type Hex,
  type PublicClient,
  type SignedAuthorization,
} from "viem";
import { entryPoint08Abi, getUserOperationHash, toPackedUserOperation } from "viem/account-abstraction";
import type { PrivateKeyAccount } from "viem/accounts";
import { recoverAuthorizationAddress } from "viem/utils";

import { delegatedTo, DELEGATED, type Paid, type SponsoredOp } from "./rules.ts";

/** What the server reads and sends, so tests can give their own. */
export interface SponsorChain {
  chainId: number;
  hashOf(op: SponsoredOp): Hex;
  /** The Hand's raiser and reward. */
  hand(handId: bigint): Promise<{ raiser: Address; reward: bigint }>;
  /** Why the sender's address may not go this way, or the delegation its operation has to carry (undefined when it stands already). */
  delegation(op: SponsoredOp): Promise<{ refused: string } | { authorization?: SignedAuthorization }>;
  /** The transaction that runs the operation, tried on the latest block: what it may use, or why it would fail. */
  tryOut(op: SponsoredOp, paid: Paid, opHash: Hex, first: boolean): Promise<{ refused: string } | { gas: bigint; data: Hex }>;
  /** The fees now, the most `gas` with this call data may cost by them, and what the server's account holds. */
  price(gas: bigint, data: Hex): Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; most: bigint; held: bigint }>;
  /** What the server's account holds. */
  held(): Promise<bigint>;
  /** What an address holds. */
  balanceOf(address: Address): Promise<bigint>;
  /** Whether an address has code (a contract, or an account delegated by EIP-7702). */
  codeOf(address: Address): Promise<boolean>;
  /** The fees now, and the most a plain transfer of ether costs by them, Ethereum's part included. */
  transferPrice(): Promise<{ maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; most: bigint; l1: bigint }>;
  nonce(): Promise<number>;
  /** Signs and hands the transaction to the network: to EntryPoint unless `to` names another address, with `value` ether. */
  send(tx: { to?: Address; value?: bigint; data: Hex; gas: bigint; nonce: number; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; authorization?: SignedAuthorization }): Promise<"sent" | "refused" | "unknown">;
}

/** A plain transfer of ether. */
export const TRANSFER_GAS = 21_000n;

export interface ChainSettings {
  chainId: number;
  rpcUrls: string[];
  core: Address;
  entryPoint: Address;
  implementation: Address;
}

/** EntryPoint's own work around one operation: its checks, its books and its events. */
const ENTRY_POINT_GAS = 80_000n;
/** An EIP-7702 delegation in a transaction (PER_EMPTY_ACCOUNT_COST). */
const DELEGATION_GAS = 25_000n;
const RPC_MS = 5_000;
/** The OP Stack's price oracle: the part of a transaction's cost that pays for its bytes on Ethereum. */
const GAS_ORACLE: Address = "0x420000000000000000000000000000000000000F";
const ORACLE = parseAbi(["function getL1FeeUpperBound(uint256 unsignedTxSize) view returns (uint256)"]);
/** How often, and how far apart, a transaction that may have gone is looked for before that is all that can be said. */
const LOOKS = 3;
const LOOK_MS = 400;
/** The envelope and the delegation around the call data, in bytes. */
const ENVELOPE = 350;

/** The gas the transaction names: all the operation may use, a 64th more for the calls between, and the transaction's own share. */
export function txGas(op: SponsoredOp, data: Hex, first: boolean): bigint {
  return ((op.callGasLimit + op.verificationGasLimit) * 64n) / 63n + ENTRY_POINT_GAS + 21_000n + BigInt(size(data)) * 40n + (first ? DELEGATION_GAS : 0n);
}

type SimulatedCall = { status: Hex; gasUsed: Hex; logs: { address: Address; topics: [Hex, ...Hex[]]; data: Hex }[]; returnData?: Hex };

/** What a node says of a transaction it looked at and will not take, whatever comes after. */
const NEVER = /insufficient funds|intrinsic gas|gas limit|underpriced|less than block base fee|fee cap|max fee per gas|invalid sender|invalid chain|txpool is full|nonce too low/i;
/** Certain of the transaction it names, unless a gateway asked twice: the first node behind it took this very one, and the second says so. */
const USED = /nonce too low/i;
/** A limit that stands before the node: it was not even read. */
const LIMITS = new Set([-32005, -32016]);

/**
 * Whether the node certainly did not take the transaction: its own word on the transaction, or a
 * limit before it. Any other error, one with a code too, may come after it was passed on: a gateway
 * answers a node's silence with a code of its own.
 */
export function refusedByNode(error: unknown): boolean {
  let node: unknown = error;
  const seen = new Set<unknown>();
  while (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    if (node instanceof RpcRequestError) {
      const { status } = node as { status?: number };
      if (status === 429 || LIMITS.has(node.code)) return true;
      return (status === undefined || status === 400) && NEVER.test(`${node.details}`);
    }
    if (node instanceof HttpRequestError) return node.status === 429;
    node = (node as { cause?: unknown }).cause;
  }
  return false;
}

const alreadyThere = (error: unknown) => /already known|known transaction|already imported/i.test(String((error as { details?: unknown }).details ?? error));

export function viemChain(settings: ChainSettings, account: PrivateKeyAccount): SponsorChain {
  const { chainId, core, entryPoint, implementation } = settings;
  const clients = settings.rpcUrls.map((url) => createPublicClient({ transport: http(url, { timeout: RPC_MS, retryCount: 0 }) }) as PublicClient);
  /** A node that failed goes behind the others, so its silence is waited for once and not at each step. */
  const behind = (client: PublicClient) => {
    const at = clients.indexOf(client);
    if (at >= 0 && at < clients.length - 1) clients.push(...clients.splice(at, 1));
  };
  /** The first node that answers. */
  const ask = async <T>(run: (client: PublicClient) => Promise<T>): Promise<T> => {
    let last: unknown;
    for (const client of [...clients]) {
      try {
        return await run(client);
      } catch (error) {
        last = error;
        behind(client);
      }
    }
    throw last;
  };
  return {
    chainId,
    hashOf: (op) => getUserOperationHash({ chainId, entryPointAddress: entryPoint, entryPointVersion: "0.8", userOperation: op }),
    async hand(handId) {
      const hand = await ask((client) => client.readContract({ address: core, abi: aHandCoreAbi, functionName: "hands", args: [handId] }));
      return { raiser: hand[0], reward: hand[7] };
    },
    async delegation(op) {
      const code = await ask((client) => client.getCode({ address: op.sender }));
      if (delegatedTo(code, implementation)) return {};
      if (code !== undefined && code !== "0x") return { refused: "the address has code of its own" };
      const { authorization } = op;
      if (!authorization) return { refused: "the address is not delegated yet" };
      if (!isAddressEqual(authorization.address, implementation)) return { refused: "the delegation is to another contract" };
      if (authorization.chainId !== chainId) return { refused: "the delegation is for another network" };
      const signer = await recoverAuthorizationAddress({ authorization }).catch(() => undefined);
      if (!signer || !isAddressEqual(signer, op.sender)) return { refused: "the delegation is not the sender's" };
      const nonce = await ask((client) => client.getTransactionCount({ address: op.sender }));
      if (authorization.nonce !== nonce) return { refused: "the delegation is out of date" };
      return { authorization };
    },
    async tryOut(op, paid, opHash, first) {
      const data = encodeFunctionData({ abi: entryPoint08Abi, functionName: "handleOps", args: [[toPackedUserOperation(op)], account.address] });
      const gas = txGas(op, data, first);
      const call = { from: account.address, to: entryPoint, data, gas: numberToHex(gas) };
      const stateOverrides = first ? { [op.sender]: { code: `${DELEGATED}${implementation.slice(2)}` } } : undefined;
      const [block] = await ask(
        (client) =>
          client.request({
            method: "eth_simulateV1",
            params: [{ blockStateCalls: [{ calls: [call], ...(stateOverrides ? { stateOverrides } : {}) }] }, "latest"],
          } as never) as Promise<{ calls: SimulatedCall[] }[]>,
      );
      const ran = block?.calls[0];
      if (!ran || ran.status !== "0x1") return { refused: "EntryPoint refuses the operation" };
      const at = (address: Address) => ran.logs.filter((log) => isAddressEqual(log.address, address)) as never;
      const done = parseEventLogs({ abi: entryPoint08Abi, logs: at(entryPoint), eventName: "UserOperationEvent", strict: true });
      if (done.length !== 1 || done[0]!.args.userOpHash !== opHash || !done[0]!.args.success) return { refused: "the call would fail" };
      const own = parseEventLogs({ abi: aHandCoreAbi, logs: at(core), eventName: paid.action === "raise" ? "Raised" : "Thanked", strict: true });
      return own.length === 1 ? { gas, data } : { refused: "the call would do nothing" };
    },
    async price(gas, data) {
      const [fees, held, l1] = await Promise.all([
        ask((client) => client.estimateFeesPerGas()),
        ask((client) => client.getBalance({ address: account.address })),
        // A chain with no such oracle has no such cost.
        ask((client) => client.readContract({ address: GAS_ORACLE, abi: ORACLE, functionName: "getL1FeeUpperBound", args: [BigInt(size(data) + ENVELOPE)] })).catch(() => 0n),
      ]);
      const { maxFeePerGas, maxPriorityFeePerGas } = fees;
      return { maxFeePerGas, maxPriorityFeePerGas, most: gas * maxFeePerGas + l1, held };
    },
    held: () => ask((client) => client.getBalance({ address: account.address })),
    balanceOf: (address) => ask((client) => client.getBalance({ address })),
    codeOf: async (address) => ((await ask((client) => client.getCode({ address }))) ?? "0x") !== "0x",
    async transferPrice() {
      const [fees, l1] = await Promise.all([
        ask((client) => client.estimateFeesPerGas()),
        ask((client) => client.readContract({ address: GAS_ORACLE, abi: ORACLE, functionName: "getL1FeeUpperBound", args: [BigInt(ENVELOPE)] })).catch(() => 0n),
      ]);
      const { maxFeePerGas, maxPriorityFeePerGas } = fees;
      return { maxFeePerGas, maxPriorityFeePerGas, most: TRANSFER_GAS * maxFeePerGas + l1, l1 };
    },
    nonce: () => ask((client) => client.getTransactionCount({ address: account.address, blockTag: "pending" })),
    async send({ authorization, ...tx }) {
      const plain = { chainId, to: entryPoint, value: 0n, ...tx };
      const raw = authorization
        ? await account.signTransaction({ ...plain, type: "eip7702", authorizationList: [authorization] })
        : await account.signTransaction({ ...plain, type: "eip1559" });
      const hash = keccak256(raw);
      let maybe = false;
      let used = false;
      for (const client of [...clients]) {
        try {
          if ((await client.sendRawTransaction({ serializedTransaction: raw })) === hash) return "sent";
          maybe = true;
        } catch (error) {
          if (alreadyThere(error)) return "sent";
          // After a node that may have taken it, "nonce too low" of the next one may be said of this very transaction.
          if (!refusedByNode(error)) {
            maybe = true;
            behind(client);
          } else if (USED.test(`${(error as { details?: unknown }).details}`)) used = true;
        }
      }
      if (!maybe && !used) return "refused";
      for (let i = 0; i < LOOKS; i++) {
        await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
        if (await ask((client) => client.getTransaction({ hash })).then(() => true, () => false)) return "sent";
      }
      return maybe ? "unknown" : "refused";
    },
  };
}
