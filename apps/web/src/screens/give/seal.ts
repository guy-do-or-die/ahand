import {
  checkQuote,
  checkSealTarget,
  fetchHeld,
  fixtureEns,
  readGuardDescription,
  SEPOLIA_RPCS,
  sepoliaEns,
  sepoliaReader,
  type GuardDescription,
  type HeldBody,
  type GuardEns,
  type JudgeRecords,
  type OpenedAddress,
  type SealCheck,
  type SealTarget,
} from "@ahand/sdk";
import type { Hex } from "viem";

import { clientOf } from "../../chain";
import { config } from "../../config";

/**
 * A guarded Hand on /give (the sealed reader): its answer is sealed to the verifier N, whole and
 * with one value per hidden-fact slot, never to the asker. Before anything is confirmed the SDK's
 * `checkSealTarget` runs; any red line and nothing is sent ("not checked, not sent").
 *
 * On the stand (a local chain) the verifier runs on the operator's machine, so line 3 says
 * "operator", and the ENS records are the stand's own, fixed. Anywhere else both are refusals.
 */

/** What the build's configuration says about guarded Hands (`sealed`), until the schema carries it. */
interface SealedConfig {
  /** Two public Sepolia RPCs, the second asked when the first fails. */
  sepoliaRpcs?: string[];
  /** A stand's verifier and addresses, standing in for ENS on a local chain. */
  stand?: Omit<JudgeRecords, "block">;
}

function sealedConfig(): SealedConfig | undefined {
  return (config as unknown as { sealed?: SealedConfig }).sealed;
}

/** Whether this build may take line 3 "operator" and the stand's records: a local chain only. */
export function onStand(): boolean {
  return config.chain.local === true;
}

export function guardEns(): GuardEns {
  const sealed = sealedConfig();
  if (onStand() && sealed?.stand) return fixtureEns(sealed.stand);
  return sepoliaEns(sepoliaReader(sealed?.sepoliaRpcs?.length ? sealed.sepoliaRpcs : SEPOLIA_RPCS));
}

/** The guarded description, or undefined for an ordinary Hand. A Hand that names a guard but reads wrong is still guarded: its check fails. */
export function guardOf(opened: OpenedAddress): GuardDescription | "broken" | undefined {
  const said = readGuardDescription(opened);
  if (!("missing" in said)) return said;
  return said.missing === "guard" || said.missing === "description" ? undefined : "broken";
}

/** Lines 1–8 for this Hand, as the helper's app reads them. */
export function runSealCheck(opened: OpenedAddress): Promise<SealCheck> {
  return checkSealTarget({
    opened,
    base: clientOf(opened.domain.chainId),
    ens: guardEns(),
    quote: (endpoint, ens) => checkQuote({ endpoint, ens }),
    stand: onStand(),
  });
}

/**
 * Waits for the verifier's receipt (`Held`, K's signature): the answer arrived and its order is
 * fixed. The outbox keeps sending meanwhile; no receipt after the tries is said, never hidden.
 */
export async function waitHeld(target: SealTarget, giveHash: Hex, tries = 20, pauseMs = 3000): Promise<HeldBody | undefined> {
  for (let attempt = 0; attempt < tries; attempt++) {
    try {
      const held = await fetchHeld(target, giveHash);
      if (held) return held;
    } catch {
      // the verifier did not answer this time: asked again below
    }
    await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
  return undefined;
}
