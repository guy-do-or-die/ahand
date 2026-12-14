import type { PublicClient as ViemPublicClient, Transport } from "viem";

/**
 * A viem public client of any chain. viem's own `PublicClient`, left without arguments, refuses a
 * client made with Base or another OP chain, whose blocks hold one more kind of transaction
 * (`Types of property 'transactions' are incompatible`): nothing here reads that part of a block.
 */
export type PublicClient = ViemPublicClient<Transport, any>;
