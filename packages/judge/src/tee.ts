/**
 * The quote: what binds K, N and J_id to the code that runs (READER.md §7.1, §7.2, §8.3 line 3).
 *
 * `GET /v1/attest?nonce=` answers with everything a helper needs to check line 3 without asking us
 * anything else: the quote over `reportData(K, N, J_id, nonce)`, the event log to replay RTMR3, the
 * app-compose document verbatim (its sha256 is the compose hash), the VM configuration, and the
 * preimage of the report data.
 *
 * Mode "tee": the dstack guest agent. First the v0 `GetQuote` (old OS images and the 0.5 simulator
 * answer it), then the v1 `Attest` when v0 is refused (OS ≥ 0.6).
 * Mode "operator": the same code on the operator's machine (the stand only). There is no quote; the
 * answer says so, and a helper's line 3 is red.
 */
import { DstackClient, DstackClientV0 } from "@phala/dstack-sdk";
import { bytesToHex } from "nostr-tools/utils";
import type { Hex } from "viem";

import type { AttestBody, HostMode } from "./api.ts";

import { reportData, type JudgeKeys } from "./keys.ts";
import { errorCode, log } from "./log.ts";

export type Mode = HostMode;

export interface Platform {
  app_id?: string;
  compose_hash?: Hex;
  instance_id?: string;
  os_image_hash?: string;
  key_provider_info?: string;
  app_compose?: string;
  vm_config?: string;
}

const NONCE = /^(0x)?[0-9a-fA-F]{64}$/;

export function parseNonce(value: string | null): Hex | undefined {
  if (!value || !NONCE.test(value)) return undefined;
  return `0x${value.replace(/^0x/, "").toLowerCase()}`;
}

function hex(value: unknown): string | undefined {
  if (value instanceof Uint8Array) return bytesToHex(value);
  if (typeof value === "string") return value.replace(/^0x/, "");
  return undefined;
}

export class Tee {
  readonly mode: Mode;
  private platform?: Platform;

  constructor(mode: Mode, private readonly endpoint?: string) {
    this.mode = mode;
  }

  /** What the guest agent says about this app: read once, then kept (it does not change while running). */
  async info(): Promise<Platform> {
    if (this.mode === "operator") return {};
    if (this.platform) return this.platform;
    try {
      const v0 = await new DstackClientV0(this.endpoint).info();
      this.platform = {
        app_id: v0.app_id,
        compose_hash: `0x${hex(v0.compose_hash ?? v0.tcb_info?.compose_hash)}` as Hex,
        instance_id: v0.instance_id,
        os_image_hash: v0.os_image_hash ?? v0.tcb_info?.os_image_hash,
        key_provider_info: v0.key_provider_info,
        app_compose: v0.tcb_info?.app_compose,
        vm_config: v0.vm_config,
      };
    } catch (error) {
      log("E_ATTEST", { step: "INFO_V0", kind: errorCode(error) });
      const v1 = await new DstackClient(this.endpoint).info();
      this.platform = {
        app_id: hex(v1.app_id),
        compose_hash: `0x${hex(v1.compose_hash)}` as Hex,
        instance_id: hex(v1.instance_id),
        os_image_hash: hex(v1.os_image_hash),
        key_provider_info: v1.key_provider_info,
        app_compose: v1.app_compose,
        vm_config: v1.vm_config,
      };
    }
    return this.platform;
  }

  /**
   * The answer of `GET /v1/attest`. In operator mode there is no quote: `quote` is "0x" and the
   * dstack fields are empty strings, so a helper's line 3 is red (the stand only).
   */
  async attest(keys: JudgeKeys, nonce: Hex): Promise<AttestBody> {
    const preimage = { k: keys.k.address, n: keys.n, jId: keys.jid.address };
    const rd = reportData(keys.k.address, keys.n, keys.jid.address, nonce);
    const report_data = `0x${bytesToHex(rd)}` as Hex;
    if (this.mode === "operator") {
      return { nonce, quote: "0x", report_data, event_log: "", app_compose: "", vm_config: "", preimage };
    }
    const platform = await this.info();
    try {
      const q = await new DstackClientV0(this.endpoint).getQuote(rd);
      return {
        nonce,
        quote: `0x${hex(q.quote)}` as Hex,
        report_data,
        event_log: q.event_log,
        app_compose: platform.app_compose ?? "",
        vm_config: q.vm_config ?? platform.vm_config ?? "",
        preimage,
      };
    } catch (error) {
      log("E_ATTEST", { step: "QUOTE_V0", kind: errorCode(error) });
    }
    const a = await new DstackClient(this.endpoint).attest(rd);
    return {
      nonce,
      quote: "0x",
      report_data,
      event_log: (await this.eventLog()) ?? "",
      app_compose: platform.app_compose ?? "",
      vm_config: platform.vm_config ?? "",
      preimage,
      attestation: `0x${bytesToHex(a.attestation)}` as Hex,
    };
  }

  /** The event log from the v0 info, when the guest agent still answers it. */
  private async eventLog(): Promise<string | undefined> {
    try {
      const v0 = await new DstackClientV0(this.endpoint).info();
      return JSON.stringify(v0.tcb_info?.event_log ?? []);
    } catch {
      return undefined;
    }
  }
}
