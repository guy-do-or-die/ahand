/**
 * Prints a running mod's image measurements and checks what binds them, from its own
 * `GET /v1/attest` with a fresh nonce (READER.md §8.3 line 3, §10.1 C1: the pins come from here).
 *
 *   bun apps/mod/scripts/measure.ts <mod base URL> [--compose FILE] [--json]
 *
 * Prints: TCB status of the quote (Intel collateral through Phala's PCCS, or Intel's PCS when it
 * does not answer: @ahand/sdk `verifyWithCollateral`), MRTD, RTMR0–3,
 * mr_config_id, whether report_data = sha256("ahand-mod/v1"‖K‖N‖J_id) ‖ nonce, the RTMRs
 * replayed from the event log against the quote's, the compose-hash and key-provider events,
 * sha256(app_compose), allowed_envs and the other app-compose flags, the OS image from vm_config,
 * and, with --compose FILE, whether the CVM runs exactly that docker compose.
 * Exit 0 only when every check holds.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import * as qvl from "@phala/dcap-qvl";
import { COLLATERAL_SOURCES, verifyWithCollateral } from "@ahand/sdk";
import { recoverMessageAddress, toBytes, type Hex } from "viem";

import { REPORT_DATA_TAG, type AttestBody, type InfoBody } from "../src/api.ts";

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

interface Event {
  imr: number;
  event_type: number;
  digest: string;
  event: string;
  event_payload: string;
}

async function signedJson<T>(url: string): Promise<{ value: T; signer: string }> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const s = (await r.json()) as { body: string; sig: Hex };
  return { value: JSON.parse(s.body) as T, signer: await recoverMessageAddress({ message: s.body, signature: s.sig }) };
}

/**
 * dstack's MrConfigV3 (dstack-types mr_config.rs): sha256 of "dstack-mr-config-v3:" ‖ 0x00 ‖ the JCS
 * document (keys sorted, no spaces, lowercase hex without 0x), rebuilt from the event log.
 */
function mrConfigV3(events: Event[], composeHash: string): string {
  const payload = (name: string) => events.find((e) => e.event === name)?.event_payload ?? "";
  const provider = JSON.parse(payloadText(events.find((e) => e.event === "key-provider")) ?? "{}") as { name?: string; id?: string };
  const doc = {
    app_id: payload("app-id").toLowerCase(),
    compose_hash: composeHash.toLowerCase(),
    init_script_hashes: events.filter((e) => e.event === "init-script-hash").map((e) => e.event_payload.toLowerCase()),
    instance_id: payload("instance-id").toLowerCase(),
    key_provider: provider.name ?? "",
    key_provider_id: (provider.id ?? "").toLowerCase(),
    version: 3,
  };
  return createHash("sha256").update("dstack-mr-config-v3:").update(Buffer.from([0])).update(JSON.stringify(doc)).digest("hex");
}

function replay(events: Event[]): string[] {
  const rtmr = [0, 1, 2, 3].map(() => Buffer.alloc(48));
  for (const e of events) {
    if (e.imr < 0 || e.imr > 3) continue;
    const d = Buffer.from(e.digest.replace(/^0x/, ""), "hex");
    rtmr[e.imr] = createHash("sha384").update(Buffer.concat([rtmr[e.imr]!, d])).digest();
  }
  return rtmr.map((b) => b.toString("hex"));
}

const payloadText = (e: Event | undefined) => (e ? Buffer.from(e.event_payload, "hex").toString("utf8") : undefined);

async function main(argv: string[]): Promise<number> {
  const base = argv.find((a) => /^https?:\/\//.test(a))?.replace(/\/+$/, "");
  if (!base) {
    console.error("usage: bun apps/mod/scripts/measure.ts <mod base URL> [--compose FILE] [--json]");
    return 2;
  }
  const composeAt = argv.indexOf("--compose");
  const composeFile = composeAt >= 0 ? argv[composeAt + 1] : undefined;
  const asJson = argv.includes("--json");
  const checks: [string, boolean][] = [];
  const out: Record<string, unknown> = {};

  const info = await signedJson<InfoBody>(`${base}/v1/info`);
  checks.push(["/v1/info signed by its K", info.signer === info.value.k]);
  out.info = info.value;
  const nonce = `0x${hex(crypto.getRandomValues(new Uint8Array(32)))}` as Hex;
  const att = await signedJson<AttestBody>(`${base}/v1/attest?nonce=${nonce}`);
  checks.push(["/v1/attest signed by the same K", att.signer === info.value.k]);
  const a = att.value;
  const want = createHash("sha256")
    .update(Buffer.from(REPORT_DATA_TAG))
    .update(toBytes(a.preimage.k))
    .update(toBytes(a.preimage.n))
    .update(toBytes(a.preimage.jId))
    .digest("hex") + nonce.slice(2);
  checks.push(["preimage names the K, N and J_id of /v1/info", a.preimage.k === info.value.k && a.preimage.n === info.value.n && a.preimage.jId === info.value.jId]);
  checks.push(["report_data = sha256(tag‖K‖N‖J_id) ‖ our nonce", a.report_data.slice(2).toLowerCase() === want]);

  if (info.value.mode === "operator" || a.quote === "0x") {
    out.mode = "operator";
    checks.push(["a TEE quote", false]);
  } else {
    const quoteBytes = Buffer.from(a.quote.slice(2), "hex");
    const td = qvl.Quote.parse(quoteBytes).report.asTd10() ?? qvl.Quote.parse(quoteBytes).report.asTd15()?.base;
    if (!td) throw new Error("not a TDX quote");
    const verified = await verifyWithCollateral(qvl, quoteBytes, COLLATERAL_SOURCES).catch((e: Error) => ({ status: `ERROR ${e.message}` }) as { status: string });
    const m = {
      tcbStatus: verified.status,
      mrtd: hex(td.mrTd),
      rtmr0: hex(td.rtMr0),
      rtmr1: hex(td.rtMr1),
      rtmr2: hex(td.rtMr2),
      rtmr3: hex(td.rtMr3),
      mrConfigId: hex(td.mrConfigId),
      reportData: hex(td.reportData),
      debug: (td.tdAttributes[0]! & 1) === 1,
    };
    out.measurements = m;
    checks.push(["TCB status UpToDate", m.tcbStatus === "UpToDate"]);
    checks.push(["not a debug TD", !m.debug]);
    checks.push(["quote's report_data is the one served", m.reportData === a.report_data.slice(2).toLowerCase()]);
    let events: Event[] = [];
    try {
      events = JSON.parse(a.event_log) as Event[];
    } catch {
      /* checked below */
    }
    const replayed = replay(events);
    checks.push(["RTMR0–3 replayed from event_log equal the quote's", replayed.join() === [m.rtmr0, m.rtmr1, m.rtmr2, m.rtmr3].join()]);
    // The compose-hash event carries the 32 raw bytes (hex in event_payload), or on some images their hex as text.
    const composeEvent = events.find((e) => e.event === "compose-hash");
    const composeText = payloadText(composeEvent);
    const composeHash = composeText && /^(0x)?[0-9a-f]{64}$/.test(composeText) ? composeText.replace(/^0x/, "") : composeEvent?.event_payload;
    const keyProvider = payloadText(events.find((e) => e.event === "key-provider"));
    const appId = events.find((e) => e.event === "app-id")?.event_payload;
    const appComposeHash = sha256(a.app_compose);
    out.events = { composeHash, keyProvider, appId, osImageHash: events.find((e) => e.event === "os-image-hash")?.event_payload };
    out.appComposeSha256 = appComposeHash;
    checks.push(["compose-hash event = sha256(app_compose)", !!composeHash && composeHash.replace(/^0x/, "") === appComposeHash]);
    // mr_config_id is zero, 01‖C (dstack's V1) or 03‖sha256("dstack-mr-config-v3:\0" ‖ JCS document) (V3, which
    // Phala's VMM writes when the app pins its KMS). The V3 document names only values RTMR3's events carry
    // (app id, compose hash, instance id, the key provider and its id, the init scripts), so it is rebuilt
    // from them here; RTMR3, replayed above, stays the authority.
    checks.push(["mr_config_id is zero, 01‖C, or V3 over RTMR3's own events", /^0+$/.test(m.mrConfigId) || m.mrConfigId.startsWith(`01${appComposeHash}`) || m.mrConfigId.startsWith(`03${mrConfigV3(events, appComposeHash)}`)]);
    checks.push(["no init script ran", !events.some((e) => e.event === "init-script-hash")]);
    checks.push(["key-provider is Phala's KMS", !!keyProvider && /kms/i.test(keyProvider)]);
    try {
      const app = JSON.parse(a.app_compose) as Record<string, unknown>;
      const allowed = (app.allowed_envs as string[] | undefined) ?? [];
      out.appCompose = {
        allowed_envs: allowed,
        public_logs: app.public_logs,
        public_sysinfo: app.public_sysinfo,
        kms_enabled: app.kms_enabled,
        local_key_provider_enabled: app.local_key_provider_enabled,
        pre_launch_script: typeof app.pre_launch_script === "string" ? `sha256 ${sha256(app.pre_launch_script)}` : app.pre_launch_script,
        docker_compose_sha256: typeof app.docker_compose_file === "string" ? sha256(app.docker_compose_file) : undefined,
      };
      checks.push(["allowed_envs is exactly ACI_KEY, MOD_ID_KEY", [...allowed].sort().join() === "ACI_KEY,MOD_ID_KEY"]);
      checks.push(["public_logs off", app.public_logs === false]);
      checks.push(["no local key provider", app.local_key_provider_enabled !== true]);
      if (composeFile) {
        const mine = readFileSync(composeFile, "utf8");
        checks.push([`docker compose is exactly ${composeFile}`, app.docker_compose_file === mine]);
      }
    } catch {
      checks.push(["app_compose is JSON", false]);
    }
    try {
      const vm = JSON.parse(a.vm_config) as Record<string, unknown>;
      out.vmConfig = { os_image_hash: vm.os_image_hash, cpu_count: vm.cpu_count, memory_size: vm.memory_size, spec_version: vm.spec_version };
    } catch {
      out.vmConfig = a.vm_config;
    }
  }
  out.checks = Object.fromEntries(checks);
  if (asJson) console.log(JSON.stringify(out, null, 2));
  else {
    console.log(JSON.stringify({ ...out, checks: undefined }, null, 2));
    for (const [name, ok] of checks) console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  }
  return checks.every(([, ok]) => ok) ? 0 : 1;
}

process.exit(await main(process.argv.slice(2)));
