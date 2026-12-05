/**
 * ENS on Ethereum Sepolia (ENSv2), READER.md §4.1 and §5.2.
 *
 * Reads go through the UniversalResolver, as any wallet's would. At start the verifier checks that
 * Core, the guard factory and USDC it was given (literals in its compose, so in the quote) are what
 * `ahand.eth` and the verifier's name (the SDK's JUDGE_NAME) say; a mismatch stops the start (`checkAgainstCompose`).
 *
 * J_id writes two text keys only, `ahand.instance` and `ahand.demo`, on the verifier name's resolver
 * (the role it holds is per key, READER.md §5.3). `ahand.instance` is K's signed record of this
 * boot: a hint for the restart log, never proof; the quote decides.
 *
 * On the stand there is no Sepolia: `ens` is left out of the configuration and nothing here runs.
 */
import {
  createPublicClient,
  createWalletClient,
  http,
  namehash,
  parseAbi,
  toHex,
  type Address,
  type Hex,
  type LocalAccount,
  type PublicClient,
} from "viem";
import { packetToBytes } from "viem/ens";
import { sepolia } from "viem/chains";
import { AGENT_RECORD, AHAND_NAME, AHAND_RECORD, JUDGE_NAME, JUDGE_RECORD } from "@ahand/sdk";

import { errorCode, log } from "./log.ts";

/** ENSv2 UniversalResolver on Sepolia (checked on chain, READER.md §5). */
export const SEPOLIA_UR: Address = "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe";
export const ROOT_NAME = AHAND_NAME;
export { JUDGE_NAME };

export const KEY = {
  instance: JUDGE_RECORD.instance,
  demo: JUDGE_RECORD.demo,
  token: AHAND_RECORD.token,
  guards: JUDGE_RECORD.guards,
  spawner: JUDGE_RECORD.spawner,
  compose: JUDGE_RECORD.compose,
  endpoint: AGENT_RECORD.web,
} as const;

const RESOLVER_ABI = parseAbi(["function setText(bytes name, string key, string value)"]);

export interface EnsConfig {
  rpc: string;
  /** Default the SDK's JUDGE_NAME; never configurable on a public image (A3), only for the fork rehearsal. */
  judgeName?: string;
  rootName?: string;
  ur?: Address;
}

/** `eip155:<chain>:<address>` → address, if it names that chain. */
export function caip10(value: string | null | undefined, chainId: number): Address | undefined {
  const m = /^eip155:([0-9]+):(0x[0-9a-fA-F]{40})$/.exec(value ?? "");
  if (!m || Number(m[1]) !== chainId) return undefined;
  return m[2] as Address;
}

export function dnsName(name: string): Hex {
  return toHex(packetToBytes(name));
}

export class Ens {
  readonly client: PublicClient;
  readonly judgeName: string;
  readonly rootName: string;
  private readonly ur: Address;

  constructor(
    readonly config: EnsConfig,
    private readonly jid: LocalAccount,
  ) {
    this.client = createPublicClient({ chain: sepolia, transport: http(config.rpc, { retryCount: 2 }) }) as PublicClient;
    this.judgeName = config.judgeName ?? JUDGE_NAME;
    this.rootName = config.rootName ?? ROOT_NAME;
    this.ur = config.ur ?? SEPOLIA_UR;
  }

  text(name: string, key: string): Promise<string | null> {
    return this.client.getEnsText({ name, key, universalResolverAddress: this.ur });
  }

  addr(name: string, coinType?: bigint): Promise<Address | null> {
    return this.client.getEnsAddress({ name, coinType, universalResolverAddress: this.ur });
  }

  resolver(name: string): Promise<Address> {
    return this.client.getEnsResolver({ name, universalResolverAddress: this.ur });
  }

  /** What ENS says about the addresses the compose gave us, and whether each matches. */
  async checkAgainstCompose(want: { chainId: number; core: Address; factory: Address; usdc: Address; jid: Address }) {
    const [core, token, guards, jidAddr] = await Promise.all([
      this.addr(this.rootName, 0x80000000n | BigInt(want.chainId)),
      this.text(this.rootName, KEY.token),
      this.text(this.judgeName, KEY.guards),
      this.addr(this.judgeName),
    ]);
    const same = (a: string | null | undefined, b: string) => !!a && a.toLowerCase() === b.toLowerCase();
    return {
      core: same(core, want.core),
      usdc: same(caip10(token, want.chainId), want.usdc),
      factory: same(caip10(guards, want.chainId), want.factory),
      jid: same(jidAddr, want.jid),
    };
  }

  /** J_id writes one text record on `name`'s resolver; returns the transaction hash. */
  async setText(name: string, key: (typeof KEY)["instance" | "demo"], value: string): Promise<Hex> {
    const resolver = await this.resolver(name);
    const wallet = createWalletClient({ chain: sepolia, account: this.jid, transport: http(this.config.rpc) });
    const { request } = await this.client.simulateContract({
      account: this.jid,
      address: resolver,
      abi: RESOLVER_ABI,
      functionName: "setText",
      args: [dnsName(name), key, value],
    });
    return wallet.writeContract(request);
  }

  /** Writes `ahand.instance`; a failure (no gas, no role) is logged and does not stop the verifier: the record is a hint. */
  async announce(record: string): Promise<Hex | undefined> {
    try {
      const tx = await this.setText(this.judgeName, KEY.instance, record);
      log("I_INSTANCE", { tx });
      return tx;
    } catch (error) {
      log("W_INSTANCE", { kind: errorCode(error) });
      return undefined;
    }
  }

  node(name: string): Hex {
    return namehash(name);
  }
}
