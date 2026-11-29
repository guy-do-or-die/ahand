import { l1FeeOf, type Call } from "@ahand/sdk";
import { serializeTransaction, type Address, type PublicClient } from "viem";

/**
 * The L1 data fee of these calls, as `from` would send them one after another now: each is
 * serialized as the wallet will send it (its simulated gas, the chain's fees of the moment, the
 * next nonces) and the chain's OP Stack oracle prices it (`l1FeeOf`). Undefined where the chain
 * has no oracle.
 *
 * The oracle prices the bytes of an unsigned transaction with room for a signature, so the fields
 * matter: written as zeros they leave the bytes short and the fee 1 to 4 % below the receipt's;
 * with the real fields the fee came out 0 to 2 % above it, never below, on four transactions on
 * Base Sepolia (2026-11-29: a Safe set up, an approve, a raise, a thank). A call past those the
 * simulation reached takes the largest gas known.
 */
export async function l1FeeOfCalls(
  client: PublicClient,
  chainId: number,
  calls: readonly Call[],
  gas: readonly bigint[],
  from: Address,
): Promise<bigint | undefined> {
  if (calls.length === 0) return 0n;
  const [nonce, fees] = await Promise.all([client.getTransactionCount({ address: from, blockTag: "pending" }), client.estimateFeesPerGas()]);
  const most = gas.reduce((a, b) => (b > a ? b : a), 0n);
  const each = await Promise.all(
    calls.map((call, step) =>
      l1FeeOf(
        client,
        serializeTransaction({
          chainId,
          type: "eip1559",
          to: call.to,
          data: call.data,
          value: call.value ?? 0n,
          gas: gas[step] ?? most,
          maxFeePerGas: fees.maxFeePerGas,
          maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
          nonce: nonce + step,
        }),
      ),
    ),
  );
  return each.every((fee) => fee !== undefined) ? each.reduce<bigint>((sum, fee) => sum + fee!, 0n) : undefined;
}
