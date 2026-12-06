import {
  aHandGuardAbi,
  aHandGuardFactoryAbi,
  checkQuote,
  COLLATERAL_SOURCES,
  checkSealTarget,
  fetchHeld,
  fetchInfo,
  fixtureEns,
  pinnedEns,
  readGuardDescription,
  SEPOLIA_RPCS,
  sepoliaEns,
  sepoliaReader,
  type GuardDescription,
  type HeldBody,
  type GuardEns,
  type ModRecords,
  type OpenedAddress,
  type SealCheck,
  type SealTarget,
  verifyWithCollateral,
} from "@ahand/sdk";
import type { Address, Hex } from "viem";

import { clientOf } from "../../chain";
import { config, type AppConfig } from "../../config";

/**
 * A guarded Hand on /give (a Hand with a mod): its answer is sealed to the mod N, whole and
 * with one value per hidden-fact slot, never to the asker. Before anything is confirmed the SDK's
 * `checkSealTarget` runs; any red line and nothing is sent ("not checked, not sent").
 *
 * On the stand (a local chain) the mod runs on the operator's machine, so line 3 says
 * "operator", and the ENS records are the stand's own, fixed. Anywhere else both are refusals.
 */

/** Set by the build from the configuration's `guard` (vite.config.ts). */
declare const __AHAND_GUARD__: boolean | undefined;

/** Whether this build offers guarded Hands at all: without `guard` none is, and the check below is never emitted. */
export const GUARDED: boolean = typeof __AHAND_GUARD__ === "boolean" ? __AHAND_GUARD__ : config.guard !== undefined;

/** Whether this build may take line 3 "operator" and the stand's records: a local chain only. */
export function onStand(): boolean {
  return config.chain.local === true;
}

/**
 * The mod's records as this build fixes them (`guard.pinned`): Core is the canonical one, the
 * reward token the configuration's USDC, and the factory stands on the configuration's chain.
 * Undefined where the build reads the mod's name instead.
 */
export function pinnedRecords(c: Pick<AppConfig, "guard" | "cores" | "tokens" | "chain">): Omit<ModRecords, "block"> | undefined {
  const pinned = c.guard?.pinned;
  if (!pinned) return undefined;
  const core = c.cores.canonical ?? undefined;
  const token = c.tokens.find((each) => each.kind === "usdc")?.address;
  // A record the configuration lacks stays unset: line 2 then names it as missing, never guessed.
  return { ...(core ? { core } : {}), ...(token ? { token } : {}), jId: pinned.jId, endpoint: pinned.endpoint, factory: pinned.factory, factoryChain: c.chain.id };
}

/**
 * Where the check takes the mod's records from. On a public chain: the build's own (`guard.pinned`),
 * else ENS through the configured Sepolia RPCs. On the stand, whose Core no ENS name points at:
 * the stand's own records, from its mod (`guard.endpoints`, an exact http origin there), the
 * clone's factory and the factory's USDC.
 */
async function guardEns(opened: OpenedAddress, said: GuardDescription): Promise<GuardEns> {
  const guard = config.guard;
  if (!onStand()) {
    const pinned = pinnedRecords(config);
    if (pinned) return pinnedEns(pinned);
    return sepoliaEns(sepoliaReader(guard?.ens?.rpcUrls.length ? guard.ens.rpcUrls : SEPOLIA_RPCS));
  }
  const endpoint = guard?.endpoints.find((pattern) => !pattern.includes("*"));
  if (!endpoint) throw new Error("the stand names no mod");
  const base = clientOf(opened.domain.chainId);
  const { jId } = await fetchInfo(endpoint);
  const factory = (await base.readContract({ address: said.guard, abi: aHandGuardAbi, functionName: "factory" })) as Address;
  const token = (await base.readContract({ address: factory, abi: aHandGuardFactoryAbi, functionName: "measure" })) as Address;
  return fixtureEns({ core: opened.domain.verifyingContract, token, jId, endpoint, factory, factoryChain: opened.domain.chainId });
}

/** The guarded description, or undefined for an ordinary Hand. A Hand that names a guard but reads wrong is still guarded: its check fails. */
export function guardOf(opened: OpenedAddress): GuardDescription | "broken" | undefined {
  if (!GUARDED) return undefined;
  const said = readGuardDescription(opened);
  if (!("missing" in said)) return said;
  return said.missing === "guard" || said.missing === "description" ? undefined : "broken";
}

/**
 * Line 3's signature check: the quote's chain to Intel's root and its TCB status, by @phala/dcap-qvl
 * with collateral from the configured services in order (@ahand/sdk `verifyWithCollateral`: Phala's
 * PCCS, then Intel's PCS when it fails or is slow). Loaded only when a mod in a TEE is asked: a stand's
 * operator has no quote. A verified report that is not a TDX TD report is no quote of ours. The
 * raise with a mod (screens/raise, its Mod piece) checks the mod's quote with it too.
 */
export async function verifyQuote(quote: Uint8Array): Promise<{ status: string }> {
  // A build with no guarded Hand never emits the verifier (it names Intel's and Phala's services).
  if (!GUARDED) throw new Error("this build offers no guarded Hand");
  const qvl = await import("@phala/dcap-qvl");
  const verified = await verifyWithCollateral(qvl, quote, config.guard?.pccs ?? COLLATERAL_SOURCES);
  if (!verified.report.asTd10()) throw new Error("not a TDX TD report");
  return { status: verified.status };
}

/** Lines 1–8 for this Hand, as the helper's app reads them. */
export async function runSealCheck(opened: OpenedAddress, said: GuardDescription): Promise<SealCheck> {
  if (!GUARDED) throw new Error("this build offers no guarded Hand");
  const patterns = config.guard?.endpoints ?? [];
  return checkSealTarget({
    opened,
    base: clientOf(opened.domain.chainId),
    ens: await guardEns(opened, said),
    quote: (endpoint, ens) => checkQuote({ endpoint, ens, verify: verifyQuote }),
    endpoints: patterns,
    stand: onStand(),
  });
}

/**
 * Waits for the mod's receipt (`Held`, K's signature): the answer arrived and its order is
 * fixed. The outbox keeps sending meanwhile; no receipt after the tries is said, never hidden.
 */
export async function waitHeld(target: SealTarget, giveHash: Hex, tries = 20, pauseMs = 3000): Promise<HeldBody | undefined> {
  if (!GUARDED) return undefined;
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const held = await fetchHeld(target, giveHash);
      if (held) return held;
    } catch {
      // the mod did not answer this time: asked again below
    }
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
  return undefined;
}
