import { aHandCoreAbi } from "@ahand/abi";
import {
  createPublicClient,
  encodeFunctionData,
  http,
  isAddressEqual,
  keccak256,
  numberToHex,
  parseAbi,
  parseEventLogs,
  parseTransaction,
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
  nonce(): Promise<number>;
  /** Signs and hands the transaction to the network. */
  send(tx: { data: Hex; gas: bigint; nonce: number; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint; authorization?: SignedAuthorization }): Promise<"sent" | "refused" | "unknown">;
}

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
/** The envelope and the delegation around the call data, in bytes. */
const ENVELOPE = 350;

/** The gas the transaction names: all the operation may use, a 64th more for the calls between, and the transaction's own share. */
export function txGas(op: SponsoredOp, data: Hex, first: boolean): bigint {
  return ((op.callGasLimit + op.verificationGasLimit) * 64n) / 63n + ENTRY_POINT_GAS + 21_000n + BigInt(size(data)) * 40n + (first ? DELEGATION_GAS : 0n);
}

type SimulatedCall = { status: Hex; gasUsed: Hex; logs: { address: Address; topics: [Hex, ...Hex[]]; data: Hex }[]; returnData?: Hex };

/** The node certainly did not take it: its own JSON-RPC error with a code. Anything else may come after it did. */
function refusedByNode(error: unknown): boolean {
  let node: unknown = error;
  const seen = new Set<unknown>();
  while (node && typeof node === "object" && !seen.has(node)) {
    seen.add(node);
    if (node instanceof RpcRequestError) return typeof node.code === "number";
    node = (node as { cause?: unknown }).cause;
  }
  return false;
}

const alreadyThere = (error: unknown) => /already known|known transaction|already imported/i.test(String((error as { details?: unknown }).details ?? error));

export function viemChain(settings: ChainSettings, account: PrivateKeyAccount): SponsorChain {
  const { chainId, core, entryPoint, implementation } = settings;
  const clients = settings.rpcUrls.map((url) => createPublicClient({ transport: http(url, { timeout: RPC_MS, retryCount: 0 }) }) as PublicClient);
  /** The first node that answers. A node's own refusal is an answer only where `final` says so. */
  const ask = async <T>(run: (client: PublicClient) => Promise<T>): Promise<T> => {
    let last: unknown;
    for (const client of clients) {
      try {
        return await run(client);
      } catch (error) {
        last = error;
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
    nonce: () => ask((client) => client.getTransactionCount({ address: account.address, blockTag: "pending" })),
    async send({ authorization, ...tx }) {
      const plain = { chainId, to: entryPoint, value: 0n, ...tx };
      const raw = authorization
        ? await account.signTransaction({ ...plain, type: "eip7702", authorizationList: [authorization] })
        : await account.signTransaction({ ...plain, type: "eip1559" });
      const hash = keccak256(raw);
      if (parseTransaction(raw).to?.toLowerCase() !== entryPoint.toLowerCase()) return "refused";
      let maybe = false;
      for (const client of clients) {
        try {
          if ((await client.sendRawTransaction({ serializedTransaction: raw })) === hash) return "sent";
          maybe = true;
        } catch (error) {
          if (alreadyThere(error)) return "sent";
          if (!refusedByNode(error)) maybe = true;
        }
      }
      // One node that may have taken it is enough to never call it refused.
      return maybe ? "unknown" : "refused";
    },
  };
}
