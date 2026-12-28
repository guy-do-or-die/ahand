import type { UsdcGas } from "@ahand/abi";
import type { Call } from "@ahand/sdk";
import { concat, http, type Address, type Hex, type PublicClient, type SignedAuthorization } from "viem";
import { createBundlerClient, getUserOperationHash, toSimple7702SmartAccount, type UserOperation } from "viem/account-abstraction";

import type { AppConfig } from "../config/schema";
import { asker, atNonce, delegatedTo, EXECUTE_OVERHEAD_GAS, signerOf, watchPorts, type GasOwner, type OpFailure, type PreparedOp, type PreparedSend, type Signing, type UserOpPorts, type WatchPorts } from "./userop";

/**
 * A Hand with no reward, raised or thanked for with aHand paying the gas (docs/sponsor.md). The same
 * user operation from the person's own address as gas in USDC sends (userop.ts), with no paymaster
 * and no fee of its own: the site's sponsor server (apps/sponsor) puts it in a transaction of its own
 * and pays for that. The person signs the delegation, once per address, and the operation.
 *
 * What the server may do with it is what was signed and nothing else: this one call, once. It may
 * also not send it at all; then the operation is looked for on the chain, like any other.
 *
 * Whatever keeps it from going this way (the day's bounds, a server with no key) ends the send with
 * nothing sent (send.ts "not-free"): the screen says so and what it costs, and the person decides.
 */

/** Where aHand's own payment goes on this build. */
export interface FreeRoute {
  chainId: number;
  /** The sponsor server's address, whole. */
  server: string;
  gas: Pick<UsdcGas, "entryPoint" | "account">;
  dataSuffix?: Hex;
}

/** The gas the check of a plain key's signature may use; it takes some 30 000. The server takes no more than this. */
export const FREE_VERIFICATION_GAS = 100_000n;
/** The most the call may be given: the server's own bound (apps/sponsor/src/rules.ts). */
export const FREE_CALL_GAS_CAP = 1_000_000n;

export interface FreePorts extends WatchPorts, Pick<UserOpPorts, "signAuthorization" | "signOp" | "hashOf" | "send"> {
  read(): Promise<{ code: Hex | undefined; txNonce: number; opNonce: bigint; block: number }>;
  callData(call: Call): Promise<Hex>;
}

export function freeRouteOf(config: Pick<AppConfig, "chain" | "sponsor">, gas: UsdcGas | undefined, origin: string, dataSuffix?: Hex): FreeRoute | undefined {
  if (!config.sponsor || !gas) return undefined;
  return { chainId: config.chain.id, server: `${origin}/api/sponsor`, gas, ...(dataSuffix ? { dataSuffix } : {}) };
}

/**
 * The way aHand pays, for a send a screen asked to go free (`asked`): undefined when not asked, and
 * "not-free" when there is no route, no login or no token to ask the server with. The screen told the
 * person it is free, so the send then ends with nothing sent and never goes their own way.
 */
export async function freeWayOf<O extends Pick<GasOwner, "accessToken">>(
  asked: boolean,
  owner: O | undefined,
  route: FreeRoute | undefined,
  portsOf: (owner: O, route: FreeRoute, token: string) => Promise<FreePorts>,
): Promise<{ route: FreeRoute; ports: () => Promise<FreePorts> } | "not-free" | undefined> {
  if (!asked) return undefined;
  const token = route && owner?.accessToken ? await owner.accessToken().catch(() => null) : null;
  if (!owner || !route || !token) return "not-free";
  return { route, ports: () => portsOf(owner, route, token) };
}

/** What the call may use: half as much again as the chain said it takes as a transaction, and the account's own share. */
export const freeCallGas = (callGas: bigint) => (callGas * 3n) / 2n + EXECUTE_OVERHEAD_GAS;

/**
 * A few gas more or less, another each time, so that no two operations have one hash. A person who gave up
 * on a lost one and presses again then sends one the server has not seen; of the two, by their one
 * EntryPoint nonce, only one can ever run.
 */
const odd = () => BigInt(crypto.getRandomValues(new Uint16Array(1))[0]! % 1_000);

/** Everything before the server is asked. Sends nothing. `after`: as in `prepareUserOp`. */
export async function prepareFreeOp(
  ports: FreePorts,
  route: FreeRoute,
  calls: readonly Call[],
  callsGas: bigint,
  onSigning: (signing: Signing | undefined) => void,
  after?: number,
): Promise<{ ok: true; prepared: PreparedSend } | { ok: false; failure: OpFailure }> {
  const back = (why: string): { ok: false; failure: OpFailure } => ({ ok: false, failure: { kind: "fallback", why } });
  const callGasLimit = freeCallGas(callsGas) + odd();
  if (calls.length !== 1 || callGasLimit > FREE_CALL_GAS_CAP) return back("more than aHand pays for");
  let before: Awaited<ReturnType<FreePorts["read"]>>;
  let callData: Hex;
  try {
    [before, callData] = await Promise.all([ports.read(), ports.callData(calls[0]!)]);
  } catch {
    return back("the network did not answer");
  }
  const nonce = atNonce(before.opNonce, after);
  if (nonce === undefined) return { ok: false, failure: { kind: "passed" } };
  const delegated = delegatedTo(before.code, route.gas.account);
  if (!delegated && before.code !== undefined && before.code !== "0x") return back("the address has code of its own");
  const ask = asker(onSigning);
  let authorization: SignedAuthorization | undefined;
  if (!delegated) {
    const signed = await ask("delegation", () => ports.signAuthorization(before.txNonce));
    if (!signed.ok) return signed;
    authorization = signed.value;
  }
  const filled: PreparedOp = {
    sender: undefined as never,
    nonce,
    callData,
    callGasLimit,
    verificationGasLimit: FREE_VERIFICATION_GAS,
    preVerificationGas: 0n,
    maxFeePerGas: 0n,
    maxPriorityFeePerGas: 0n,
    ...(authorization ? { authorization, factory: "0x7702" as Address, factoryData: "0x" as Hex } : {}),
  };
  const signed = await ask("operation", () => ports.signOp(filled));
  if (!signed.ok) return signed;
  const op = { ...filled, signature: signed.value };
  return { ok: true, prepared: { op, opHash: ports.hashOf(op), fromBlock: before.block, prefund: 0n } };
}

/** The ports over viem: the chain through `client`, the server at `route.server`, the signatures through Privy. */
export async function freePorts(client: PublicClient, owner: GasOwner, route: FreeRoute, token: string): Promise<FreePorts> {
  const { entryPoint } = route.gas;
  const account = await toSimple7702SmartAccount({ client, owner: signerOf(owner) as never, implementation: route.gas.account });
  const raw = createBundlerClient({ client, transport: http(route.server, { retryCount: 0, timeout: 30_000, fetchOptions: { headers: { authorization: `Bearer ${token}` } } }) });
  const watch = watchPorts(client, route.server, entryPoint, owner.address);
  const own = <T extends PreparedOp>(op: T): T => ({ ...op, sender: owner.address });
  return {
    ...watch,
    async read() {
      const [code, txNonce, opNonce, block] = await Promise.all([
        client.getCode({ address: owner.address }),
        client.getTransactionCount({ address: owner.address, blockTag: "pending" }),
        watch.opNonce(),
        client.getBlockNumber({ cacheTime: 0 }),
      ]);
      return { code, txNonce, opNonce, block: Number(block) };
    },
    async callData(call) {
      const data = await account.encodeCalls([{ to: call.to, data: call.data, value: 0n }]);
      return route.dataSuffix ? concat([data, route.dataSuffix]) : data;
    },
    signAuthorization: (nonce) => owner.signAuthorization({ contractAddress: route.gas.account, chainId: route.chainId, nonce }),
    signOp: (op) => account.signUserOperation({ ...own(op), chainId: route.chainId } as never),
    hashOf: (op) => getUserOperationHash({ chainId: route.chainId, entryPointAddress: entryPoint, entryPointVersion: "0.8", userOperation: own(op) as UserOperation<"0.8"> }),
    send: (op) => raw.sendUserOperation({ ...(own(op) as UserOperation<"0.8">), entryPointAddress: entryPoint } as never),
  };
}
