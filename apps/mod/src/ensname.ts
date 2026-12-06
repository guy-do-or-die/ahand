/**
 * Step C5a in the mod: a rule that names a person by ENS name (@ahand/sdk ensname.ts).
 *
 * For every answer to such a Hand the mod reads the name again on Ethereum mainnet, among decoys in
 * one Multicall3 batch (the second read), and counts the consent the answer carries only when:
 *   - the address and the holder are still those of the raise (sealed in the rule), and the name
 *     lives past the Hand's deadline;
 *   - the consent is addr(name)'s signature over the consent text for this Hand and this Give's signer.
 * "match": the person signed. "mismatch": a consent that does not hold, or a name that changed
 * hands since the raise. "none": no consent came, or mainnet could not be read (said as a code in
 * the log; never a guess either way).
 */
import { checkConsent, mainnetClient, personChange, readPerson, type PersonRecord } from "@ahand/sdk";
import { isAddress, type Address, type Hex, type PublicClient } from "viem";

import type { Card, Consent, RulePerson } from "./api.ts";
import { log } from "./log.ts";

export interface ConsentInput {
  person: RulePerson | undefined;
  deadline: number;
  chainId: number;
  core: Address;
  handId: bigint;
  /** The Give's signer: the consent is for this answer. */
  signer: Address;
  consent: { sig: Hex } | undefined;
}

/** A rule's person, shaped as the SDK writes it; anything else refuses the rule. */
export function validPerson(person: unknown): person is RulePerson {
  const p = person as Partial<RulePerson> | null;
  return (
    !!p &&
    typeof p.name === "string" &&
    /^[^\s]+\.eth$/.test(p.name) &&
    p.name.length <= 255 &&
    typeof p.addr === "string" &&
    isAddress(p.addr) &&
    typeof p.holder === "string" &&
    isAddress(p.holder) &&
    Number.isSafeInteger(p.block)
  );
}

export class PersonCheck {
  private readonly client: PublicClient | undefined;
  private readonly read: (client: PublicClient, name: string) => Promise<PersonRecord>;

  constructor(o: { rpcs?: readonly string[]; client?: PublicClient; read?: (client: PublicClient, name: string) => Promise<PersonRecord> } = {}) {
    this.client = o.client ?? (o.rpcs?.length ? mainnetClient(o.rpcs) : undefined);
    this.read = o.read ?? ((client, name) => readPerson(client, name));
  }

  /** The card's consent for one answer, or undefined when the rule names nobody. */
  async consentOf(i: ConsentInput): Promise<Consent | undefined> {
    if (!i.person) return undefined;
    if (!i.consent) return "none";
    if (!this.client) {
      log("E_NO_MAINNET", {});
      return "none";
    }
    let now: PersonRecord;
    try {
      now = await this.read(this.client, i.person.name);
    } catch {
      log("E_MAINNET_READ", {});
      return "none";
    }
    const change = personChange(i.person, now, i.deadline);
    if (change) {
      log("I_PERSON_CHANGED", { why: change });
      return "mismatch";
    }
    const ok = await checkConsent(this.client, now.addr, i.consent.sig, { name: i.person.name, chainId: i.chainId, core: i.core, handId: i.handId, signer: i.signer });
    return ok ? "match" : "mismatch";
  }
}

/**
 * The card with its consent, keys in the Card type's order (cardsHash depends on it). A consent
 * that does not hold turns a checked card into a fail: an impostor is never the answer the mod awards.
 */
export function withConsent(card: Card, consent: Consent | undefined): Card {
  if (!consent) return card;
  const { giveHash, verdict, checks, met, contact, facts, speaker, reasons, hops, copies, wrongGuessesBefore, order, mode } = card;
  return {
    giveHash,
    // an impostor's checked card is a fail: the person the rule names did not sign it
    verdict: consent === "mismatch" && verdict === "checked" ? "fail" : verdict,
    ...(checks ? { checks } : {}),
    ...(met !== undefined ? { met } : {}),
    ...(contact !== undefined ? { contact } : {}),
    ...(facts !== undefined ? { facts } : {}),
    ...(speaker ? { speaker } : {}),
    reasons,
    consent,
    hops,
    copies,
    wrongGuessesBefore,
    order,
    mode,
  };
}

/** C5a: on a rule that names a person, only an answer the person signed may be awarded. */
export function awardable(cards: readonly Card[], person: RulePerson | undefined): Card[] {
  return person ? cards.filter((card) => card.consent === "match") : [...cards];
}
