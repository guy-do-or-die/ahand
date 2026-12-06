import { bytesToHex, getAddress, hexToBytes, isAddressEqual, stringToBytes, type Address, type Hex } from "viem";

import { REPORT_DATA_TAG, type AttestBody, type InfoBody, type Signed } from "../../../apps/mod/src/api.ts";
import type { ModRecords } from "./ens.js";

/**
 * Line 3 of the helper's check: the mod proves, with a fresh TDX quote, which code runs and
 * which keys it holds.
 *
 *   report_data = sha256("ahand-mod/v1" ‖ K ‖ N ‖ J_id) ‖ nonce            (api.ts)
 *   the quote verifies to Intel's root, TCB UpToDate, TD not in debug        (an injected verifier:
 *                                                                              @phala/dcap-qvl in the app)
 *   MRTD and RTMR0–2 are pinned here (the OS image), RTMR3 replays from the event log,
 *   the compose-hash event is sha256(app_compose) = C, and C is pinned here (∩ ahand.compose once written)
 *   app_compose: exactly the two allowed envs, no SSH, no dev image, no local key provider,
 *   and Core, the guard factory and USDC as literals equal to the mod's records (ENS's, or the
 *   build's pinned ones: ens.ts)
 *
 * A mod on the operator's own machine (`mode: "operator"`, a stand) has no quote: the line is
 * "operator", and only a stand accepts it (guard.ts). K, N and J_id are then the mod's word.
 */

/**
 * The image this SDK trusts, as apps/mod/scripts/measure.ts read it from the mod on Phala Cloud's prod5
 * (dstack OS 0.6.5, prod image 4771a29e03e93f0e…): the OS by MRTD and RTMR0–2, the mod by the sha256 of its
 * app_compose, which names apps/mod/compose.yml byte for byte (rebuild it with compose.ts --check).
 */
export const QUOTE_PINS: QuotePins = {
  mrtd: ["0x2a674327c50218dba880066b349b8d559d749ed68dce33fd651c184a877d084b07a9e583767a7ad5da13ed91deec2b70"],
  rtmr0: ["0x68102e7b524af310f7b7d426ce75481e36c40f5d513a9009c046e9d37e31551f0134d954b496a3357fd61d03f07ffe96"],
  rtmr1: ["0x2f72a4db2f7de90adeabe55607b0c1cf209fc243bc773f5862d1b00d3bb198e835e99d502e90a24005f0d1368dd24f29"],
  rtmr2: ["0x3d9910a33a26a769c5146dea31bea0d2924a7746ad09e121dabe709eddd5c647716f4d89279e0e24d8dbb93f9cdb605b"],
  compose: ["0xaa5c06914672050587fd5176b59dd0710da26490b70a641f65ed873f2095e255"],
  ensCompose: false,
};

export interface QuotePins {
  mrtd: Hex[];
  rtmr0: Hex[];
  rtmr1: Hex[];
  rtmr2: Hex[];
  /** sha256 of app_compose. */
  compose: Hex[];
  /**
   * Set at the freeze (В3), when mod-admin writes `ahand.compose`: from then on C must also stand in
   * that record, and a record that is absent fails closed (the owner withdraws a compose by clearing it).
   */
  ensCompose: boolean;
}

/** The envs the mod's compose may let in, exactly. */
export const ALLOWED_ENVS = ["ACI_KEY", "MOD_ID_KEY"] as const;

/** What a quote verifier answers: Intel's chain and the TCB status. */
export interface VerifiedQuote {
  status: string;
}
export type QuoteVerifier = (quote: Uint8Array) => Promise<VerifiedQuote>;

/** Phala's PCCS, where a quote's collateral is fetched first. */
export const PHALA_PCCS = "https://pccs.phala.network";
/** Intel's own PCS: the same collateral, signed by the same Intel root, when Phala's PCCS does not answer. */
export const INTEL_PCS = "https://api.trustedservices.intel.com";
/** The collateral services tried in order. */
export const COLLATERAL_SOURCES = [PHALA_PCCS, INTEL_PCS] as const;
/** How long one service may take for the whole collateral before the next is tried. */
export const COLLATERAL_TIMEOUT_MS = 8_000;

/** What `verifyWithCollateral` needs of @phala/dcap-qvl, which the app or the CLI passes in. */
export interface CollateralVerifier<C, R> {
  getCollateral(url: string, quote: Uint8Array, options: { timeoutMs: number }): Promise<C>;
  verify(quote: Uint8Array, collateral: C, now: number): R;
}

/**
 * Fetches the quote's collateral from each of `sources` in turn and verifies the quote with the
 * first that answers. A service that fails or does not answer within `timeoutMs` (Phala's PCCS timed
 * out for minutes at a time) passes the turn to the next; every one of them serves collateral that
 * the verification checks against Intel's root, so where it came from changes nothing in the
 * verdict. A quote that fails its verification is not tried again elsewhere. Throws the last
 * service's error when none answers.
 */
export async function verifyWithCollateral<C, R>(
  qvl: CollateralVerifier<C, R>,
  quote: Uint8Array,
  sources: readonly string[] = COLLATERAL_SOURCES,
  o: { timeoutMs?: number; now?: () => number } = {},
): Promise<R> {
  const timeoutMs = o.timeoutMs ?? COLLATERAL_TIMEOUT_MS;
  let last: unknown = new Error("no collateral source");
  for (const url of sources) {
    let collateral: C;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // dcap-qvl's own deadline, and one here for a fetch that ignores it
      collateral = await Promise.race([
        qvl.getCollateral(url, quote, { timeoutMs }),
        new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`collateral timed out: ${url}`)), timeoutMs + 500))),
      ]);
    } catch (error) {
      last = error;
      continue;
    } finally {
      clearTimeout(timer);
    }
    return qvl.verify(quote, collateral, Math.floor((o.now?.() ?? Date.now()) / 1000));
  }
  throw last;
}

export interface QuoteCheck {
  state: "pass" | "operator" | "fail";
  why?: string;
  k: Address;
  n: Hex;
  jId: Address;
  facts: Record<string, string>;
}

// The TD report inside a TDX quote: after the 48-byte header (v4), or after 6 more bytes (v5).
const TD = { tdAttributes: 120, mrtd: 136, rtmr0: 328, rtmr1: 376, rtmr2: 424, rtmr3: 472, reportData: 520 } as const;

/** The fields line 3 reads from a TDX quote's TD report. */
export interface TdReport {
  debug: boolean;
  mrtd: Hex;
  rtmr: [Hex, Hex, Hex, Hex];
  reportData: Hex;
}

export function readTdReport(quote: Uint8Array): TdReport {
  if (quote.length < 48 + 584) throw new Error("quote: too short");
  const version = quote[0] | (quote[1] << 8);
  const body = version === 5 ? 54 : 48;
  if (version !== 4 && version !== 5) throw new Error(`quote: version ${version}`);
  const at = (offset: number, length: number) => bytesToHex(quote.slice(body + offset, body + offset + length));
  return {
    debug: (quote[body + TD.tdAttributes] & 1) === 1,
    mrtd: at(TD.mrtd, 48),
    rtmr: [at(TD.rtmr0, 48), at(TD.rtmr1, 48), at(TD.rtmr2, 48), at(TD.rtmr3, 48)],
    reportData: at(TD.reportData, 64),
  };
}

async function digest(algorithm: "SHA-256" | "SHA-384", bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await globalThis.crypto.subtle.digest(algorithm, bytes as unknown as ArrayBuffer));
}

/** report_data as the mod fills it: sha256(tag ‖ K ‖ N ‖ J_id) ‖ nonce. */
export async function reportDataOf(k: Address, n: Hex, jId: Address, nonce: Hex): Promise<Hex> {
  const pre = new Uint8Array([...stringToBytes(REPORT_DATA_TAG), ...hexToBytes(k), ...hexToBytes(n), ...hexToBytes(jId)]);
  return bytesToHex(new Uint8Array([...(await digest("SHA-256", pre)), ...hexToBytes(nonce)]));
}

interface LogEvent {
  imr: number;
  event_type?: number;
  digest: string;
  event?: string;
  event_payload?: string;
}

/** dstack's runtime events (cc-eventlog `DSTACK_RUNTIME_EVENT_TYPE`), the ones RTMR3 is extended with. */
export const DSTACK_RUNTIME_EVENT_TYPE = 0x08000001;

/**
 * A runtime event's digest as dstack computes it (cc-eventlog runtime_events.rs `preimage`):
 *   V1  sha384(u32_le(0x08000001) ‖ ":" ‖ name ‖ ":" ‖ payload)
 *   V2  sha384(JCS {"name":…,"payload":<hex>,"type":134217729})
 */
export async function runtimeEventDigests(name: string, payloadHex: string): Promise<{ v1: Hex; v2: Hex }> {
  const payload = hexToBytes(`0x${payloadHex.replace(/^0x/, "")}`);
  const type = new Uint8Array(4);
  new DataView(type.buffer).setUint32(0, DSTACK_RUNTIME_EVENT_TYPE, true);
  const colon = stringToBytes(":");
  const v1 = new Uint8Array([...type, ...colon, ...stringToBytes(name), ...colon, ...payload]);
  // JCS: keys sorted, no spaces; the name is a JSON string, the payload lower-case hex.
  const v2 = stringToBytes(`{"name":${JSON.stringify(name)},"payload":"${bytesToHex(payload).slice(2)}","type":${DSTACK_RUNTIME_EVENT_TYPE}}`);
  return { v1: bytesToHex(await digest("SHA-384", v1)), v2: bytesToHex(await digest("SHA-384", v2)) };
}

/**
 * Whether every RTMR3 event's digest is the hash of its own name and payload, so the payloads line 3
 * reads (compose-hash, key-provider) are what the quote measured. Without it a server could keep the
 * real digests and swap the payloads: RTMR3 would still replay.
 */
export async function eventsBound(events: LogEvent[]): Promise<boolean> {
  for (const event of events) {
    if (event.imr !== 3) continue;
    if (event.event_type !== undefined && event.event_type !== DSTACK_RUNTIME_EVENT_TYPE) return false;
    if (typeof event.event !== "string" || typeof event.event_payload !== "string") return false;
    const want = `0x${event.digest.replace(/^0x/, "").toLowerCase()}`;
    const { v1, v2 } = await runtimeEventDigests(event.event, event.event_payload);
    // V1's preimage splits back into one (name, payload) only when the name has no ':'.
    if (!((want === v1 && !event.event.includes(":")) || want === v2)) return false;
  }
  return true;
}

/** RTMR3 replayed from dstack's event log: SHA-384 over the register and each digest, zero-padded to 48 bytes. */
export async function replayRtmr3(events: LogEvent[]): Promise<Hex> {
  let mr: Uint8Array = new Uint8Array(48);
  for (const event of events) {
    if (event.imr !== 3) continue;
    const d = hexToBytes(`0x${event.digest.replace(/^0x/, "")}`);
    const buf = new Uint8Array(48 + Math.max(d.length, 48));
    buf.set(mr);
    buf.set(d, 48);
    mr = await digest("SHA-384", buf);
  }
  return bytesToHex(mr);
}

/** The one compose-hash event before system-ready; two is the shape of tampering. */
export function measuredCompose(events: LogEvent[]): Hex | undefined {
  const found: string[] = [];
  for (const event of events) {
    if (event.imr !== 3) continue;
    if (event.event === "system-ready") break;
    if (event.event === "compose-hash" && event.event_payload) found.push(event.event_payload);
  }
  return found.length === 1 ? (`0x${found[0].replace(/^0x/, "").toLowerCase()}` as Hex) : undefined;
}

/** The key provider the event log names: dstack's KMS, never a local one. */
export function keyProviderOf(events: LogEvent[]): string | undefined {
  const event = events.find((e) => e.imr === 3 && e.event === "key-provider");
  if (!event?.event_payload) return undefined;
  try {
    const text = new TextDecoder().decode(hexToBytes(`0x${event.event_payload.replace(/^0x/, "")}`));
    const parsed = JSON.parse(text) as { name?: string };
    return parsed.name;
  } catch {
    return undefined;
  }
}

/**
 * What app_compose allows, read as dstack writes it: exactly the two envs, no SSH, no dev image,
 * no local key provider, the mod's logs not public, and Core, the factory and USDC as literals.
 */
export function checkAppCompose(appCompose: string, expect: { core?: Address; factory?: Address; usdc?: Address }): string | undefined {
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(appCompose) as Record<string, unknown>;
  } catch {
    return "compose-not-json";
  }
  const envs = doc.allowed_envs;
  if (!Array.isArray(envs) || envs.length !== ALLOWED_ENVS.length || !ALLOWED_ENVS.every((name) => envs.includes(name))) return "compose-envs";
  if (doc.local_key_provider_enabled === true) return "compose-local-keys";
  if (doc.public_logs === true) return "compose-public-logs";
  if (doc.kms_enabled === false) return "compose-no-kms";
  const body = String(doc.docker_compose_file ?? "");
  if (/\bssh\b|dstack-dev|-dev@|:dev\b/i.test(body) || doc.ssh === true) return "compose-ssh-or-dev";
  for (const [name, address] of Object.entries(expect)) {
    if (address && !body.toLowerCase().includes(address.toLowerCase())) return `compose-${name}`;
  }
  return undefined;
}

export interface CheckQuoteInput {
  endpoint: string;
  /** The mod's records, from ENS or pinned by the build: what the compose's literals must equal. */
  ens: Pick<ModRecords, "core" | "factory" | "token" | "compose">;
  /** The guard factory's USDC, as the chain says; ENS's `ahand.token` must match it too. */
  verify?: QuoteVerifier;
  pins?: QuotePins;
  fetch?: typeof fetch;
  /** A fresh nonce; random unless a test fixes it. */
  nonce?: Hex;
}

/**
 * The mod's own word about itself: GET /v1/info, the signed body parsed. Not checked against K here:
 * line 3 (checkQuote) checks it, and a stand reads J_id from it for its fixed records.
 */
export async function fetchInfo(endpoint: string, fetcher: typeof fetch = fetch): Promise<InfoBody> {
  const answer = await fetcher(`${endpoint.replace(/\/$/, "")}/v1/info`);
  if (!answer.ok) throw new Error(`info: ${answer.status}`);
  return JSON.parse(((await answer.json()) as Signed<InfoBody>).body) as InfoBody;
}

/**
 * Line 3. Asks /v1/info for the mode; on a TEE asks /v1/attest with a fresh nonce and checks the
 * quote. Never throws for a quote that does not check: the result says why.
 */
export async function checkQuote(input: CheckQuoteInput): Promise<QuoteCheck> {
  const fetcher = input.fetch ?? fetch;
  const pins = input.pins ?? QUOTE_PINS;
  const info = await fetchInfo(input.endpoint, fetcher);
  const k = getAddress(info.k);
  const n = info.n.toLowerCase() as Hex;
  const jId = getAddress(info.jId);
  const base = { k, n, jId };
  const facts: Record<string, string> = { mode: info.mode, k, n, jId };
  if (info.mode === "operator") return { state: "operator", why: "operator", ...base, facts };

  const nonce = input.nonce ?? bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(32)));
  const answer = await fetcher(`${input.endpoint}/v1/attest?nonce=${nonce}`);
  if (!answer.ok) throw new Error(`attest: ${answer.status}`);
  const attest = JSON.parse(((await answer.json()) as Signed<AttestBody>).body) as AttestBody;
  const fail = (why: string, more: Record<string, string> = {}): QuoteCheck => ({ state: "fail", why, ...base, facts: { ...facts, ...more } });

  if (attest.nonce.toLowerCase() !== nonce.toLowerCase()) return fail("nonce");
  const pre = attest.preimage;
  if (!isAddressEqual(pre.k, k) || pre.n.toLowerCase() !== n || !isAddressEqual(pre.jId, jId)) return fail("preimage");
  const expected = await reportDataOf(k, n, jId, nonce);
  let td: TdReport;
  try {
    td = readTdReport(hexToBytes(attest.quote));
  } catch {
    return fail("quote-shape");
  }
  facts.mrtd = td.mrtd;
  if (td.reportData.toLowerCase() !== expected.toLowerCase()) return fail("report-data");
  if (td.debug) return fail("debug");
  if (!input.verify) return fail("no-quote-verifier");
  let verified: VerifiedQuote;
  try {
    verified = await input.verify(hexToBytes(attest.quote));
  } catch {
    return fail("quote-signature");
  }
  facts.tcb = verified.status;
  if (verified.status !== "UpToDate") return fail("tcb");
  const pinned = (list: Hex[], value: Hex) => list.some((pin) => pin.toLowerCase() === value.toLowerCase());
  if (!pinned(pins.mrtd, td.mrtd) || !pinned(pins.rtmr0, td.rtmr[0]) || !pinned(pins.rtmr1, td.rtmr[1]) || !pinned(pins.rtmr2, td.rtmr[2])) return fail("os-not-pinned");
  let events: LogEvent[];
  try {
    events = JSON.parse(attest.event_log) as LogEvent[];
  } catch {
    return fail("event-log");
  }
  if ((await replayRtmr3(events)).toLowerCase() !== td.rtmr[3].toLowerCase()) return fail("rtmr3");
  // Only payloads whose digests are their own hashes are read below.
  if (!(await eventsBound(events))) return fail("event-digest");
  const compose = bytesToHex(await digest("SHA-256", stringToBytes(attest.app_compose)));
  facts.compose = compose;
  if (measuredCompose(events) !== compose.toLowerCase()) return fail("compose-hash");
  if (keyProviderOf(events) !== "kms") return fail("key-provider");
  const bad = checkAppCompose(attest.app_compose, { core: input.ens.core, factory: input.ens.factory, usdc: input.ens.token });
  if (bad) return fail(bad);
  if (!pinned(pins.compose, compose)) return fail("compose-not-pinned");
  // After the freeze, ENS lists the composes too: C must stand in both.
  // After the freeze ENS lists the composes too: C must stand in both, and an absent record fails closed.
  if (input.ens.compose ? !input.ens.compose.toLowerCase().includes(compose.slice(2).toLowerCase()) : pins.ensCompose) return fail("compose-not-in-ens");
  return { state: "pass", ...base, facts };
}
