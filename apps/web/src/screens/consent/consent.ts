import { personName, type ConsentFor } from "@ahand/sdk";
import { getAddress, isAddress, type Address } from "viem";

/**
 * The consent page's link: the Hand and the answer's signer the person is asked to stand behind,
 * after `#` as the app writes everything a link carries (never a query string the site would see).
 * The name stays with the person, who types it.
 *
 *   /consent#chain=84532&core=0x…&hand=7&signer=0x…
 */
export type ConsentLink = Omit<ConsentFor, "name">;

export function consentLinkOf(site: string, c: ConsentLink): string {
  return `${site.replace(/\/$/, "")}/consent#chain=${c.chainId}&core=${c.core.toLowerCase()}&hand=${c.handId}&signer=${c.signer.toLowerCase()}`;
}

/** The link's parts, or undefined when any is missing or malformed. */
export function readConsentLink(fragment: string): ConsentLink | undefined {
  const q = new Map(fragment.replace(/^#/, "").split("&").map((pair) => pair.split("=", 2) as [string, string]));
  const chain = Number(q.get("chain"));
  const core = q.get("core") ?? "";
  const hand = q.get("hand") ?? "";
  const signer = q.get("signer") ?? "";
  if (!Number.isSafeInteger(chain) || chain <= 0 || !isAddress(core) || !isAddress(signer) || !/^[0-9]{1,78}$/.test(hand)) return undefined;
  return { chainId: chain, core: getAddress(core), handId: BigInt(hand), signer: getAddress(signer) };
}

/** The name as typed, normalised, or undefined while it is not a name under .eth. */
export function typedName(input: string): string | undefined {
  try {
    return personName(input).name;
  } catch {
    return undefined;
  }
}

/** A consent signature as pasted: 0x hex of 65 bytes or more (an account with code signs longer). */
export function pastedConsent(input: string): `0x${string}` | undefined {
  const value = input.trim();
  return /^0x(?:[0-9a-fA-F]{2}){65,2048}$/.test(value) ? (value.toLowerCase() as `0x${string}`) : undefined;
}

export type { Address };
