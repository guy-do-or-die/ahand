/**
 * Writes the CVM's docker compose for the verifier, reproducibly from this commit.
 *
 *   bun packages/judge/scripts/compose.ts [--out FILE] [--model stub|aci] [--ens-check strict|warn]
 *                                         [--factory 0x…] [--freeze-at UNIX] [--daily-cap USD] [--check FILE]
 *
 * --freeze-at: from that time the model's daily cap drops to $1 (READER §10.2 V3) without a redeploy.
 *
 * The verifier runs from the pinned `oven/bun` image; its code is not in an image of ours but in
 * the compose itself, so the compose hash in the quote covers the code byte for byte:
 *
 *   1. `bun build src/main.ts --target=bun --minify` inside the pinned image (same bun, same output);
 *   2. gzip (level 9, no name, no time) and base64, inside the same image;
 *   3. cut into pieces under 128 KB (Linux's limit on one environment string) as literal
 *      `JUDGE_JS_<i>` environment values, which any docker compose version reads;
 *   4. a few lines of loader in `command` join, gunzip and import them.
 *
 * Every other value is a literal too (chain, Core, guard factory, USDC, relays, RPCs), so the
 * quote covers them (O7). Only `ACI_KEY` and `JUDGE_ID_KEY` come from the encrypted environment
 * (`${…}` here, `allowed_envs` in the app compose, O3).
 *
 * `--check FILE` rebuilds and says whether FILE is byte for byte what this commit writes: how a
 * judge of the hackathon (or a helper) ties the compose hash to the source.
 *
 * Inside the container this script is run again with `--inner`; that half needs no docker.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { RECOMMENDED_RELAYS } from "@ahand/deliver";

/** oven/bun:1.4.4-slim, multi-arch manifest digest (5 Dec 2026). */
export const BUN_IMAGE = "oven/bun@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4";
export const CHUNK = 120_000;
export const PORT = 8080;

const REPO = resolve(import.meta.dirname, "../../..");

const BASE_SEPOLIA = {
  chainId: 84532,
  rpc: "https://sepolia.base.org",
  usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
};
const ENS_RPC = "https://ethereum-sepolia-rpc.publicnode.com";

/** The loader: joins JUDGE_JS_0…n, gunzips, writes /tmp/mod.js, imports it and calls its `main`. */
const LOADER = [
  'const p=[];for(let i=0;process.env["JUDGE_JS_"+i];i++){p.push(process.env["JUDGE_JS_"+i]);delete process.env["JUDGE_JS_"+i]}',
  'require("fs").writeFileSync("/tmp/mod.js",Bun.gunzipSync(Buffer.from(p.join(""),"base64")));',
  '(await import("/tmp/mod.js")).main()',
].join("");

function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}

/** The compose text, from the bundle's bytes and the literals. Pure: same inputs, same bytes. */
export function composeText(bundle: Buffer, v: { model: string; ensCheck: string; core: string; factory: string; usdc: string; relays: string[]; freezeAt?: string; dailyCapUsd?: string; flags?: string }): string {
  const gz = Bun.gzipSync(new Uint8Array(bundle), { level: 9 });
  const b64 = Buffer.from(gz).toString("base64");
  const chunks: string[] = [];
  for (let i = 0; i < b64.length; i += CHUNK) chunks.push(b64.slice(i, i + CHUNK));
  const sha = createHash("sha256").update(bundle).digest("hex");
  const lines = [
    "# The sealed reader's verifier, the mod (packages/judge). Written by packages/judge/scripts/compose.ts;",
    `# rebuild and compare with: bun packages/judge/scripts/compose.ts --check <this file> ${v.flags ?? ""}`.trimEnd(),
    `# mod.js sha256 ${sha}, ${bundle.length} bytes`,
    "services:",
    "  mod:",
    `    image: ${BUN_IMAGE}`,
    "    restart: always",
    "    ports:",
    `      - "${PORT}:${PORT}"`,
    "    volumes:",
    "      - /var/run/dstack.sock:/var/run/dstack.sock",
    `    command: ["bun", "-e", ${JSON.stringify(LOADER)}]`,
    "    environment:",
    "      JUDGE_MODE: tee",
    `      MODEL: ${v.model}`,
    `      CHAIN_ID: "${BASE_SEPOLIA.chainId}"`,
    `      BASE_RPC: ${BASE_SEPOLIA.rpc}`,
    `      CORE: "${v.core}"`,
    `      GUARD_FACTORY: "${v.factory}"`,
    `      USDC: "${v.usdc}"`,
    `      RELAYS: ${v.relays.join(",")}`,
    `      ENS_RPC: ${ENS_RPC}`,
    `      ENS_CHECK: ${v.ensCheck}`,
    `      PORT: "${PORT}"`,
    ...(v.freezeAt ? [`      JUDGE_FREEZE_AT: "${v.freezeAt}"`] : []),
    ...(v.dailyCapUsd ? [`      JUDGE_DAILY_CAP_USD: "${v.dailyCapUsd}"`] : []),
    "      JUDGE_ID_KEY: ${JUDGE_ID_KEY}",
    "      ACI_KEY: ${ACI_KEY}",
    ...chunks.map((c, i) => `      JUDGE_JS_${i}: "${c}"`),
    "",
  ];
  return lines.join("\n");
}

function deployed(): { core: string; factory?: string } {
  const core = JSON.parse(readFileSync(join(REPO, "contracts/deployments/84532.json"), "utf8")).core as string;
  const guardFile = join(REPO, "contracts/deployments/84532-guard.json");
  const factory = existsSync(guardFile) ? (JSON.parse(readFileSync(guardFile, "utf8")).factory as string) : undefined;
  return { core, factory };
}

/** Inside the pinned image: bundle and write the compose. */
function inner(argv: string[]): void {
  const out = flag(argv, "--out")!;
  const bundleFile = "/tmp/mod-bundle/mod.js";
  const build = spawnSync("bun", ["build", "src/main.ts", "--target=bun", "--minify", `--outfile=${bundleFile}`], {
    cwd: join(REPO, "packages/judge"),
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (build.status !== 0) throw new Error("bun build failed");
  const bundle = readFileSync(bundleFile);
  const d = deployed();
  const factory = flag(argv, "--factory") ?? d.factory;
  if (!factory) throw new Error("no contracts/deployments/84532-guard.json: pass --factory 0x…");
  const text = composeText(bundle, {
    model: flag(argv, "--model") ?? "stub",
    ensCheck: flag(argv, "--ens-check") ?? "strict",
    core: d.core,
    factory,
    usdc: BASE_SEPOLIA.usdc,
    relays: RECOMMENDED_RELAYS.map((r) => r.url),
    ...(flag(argv, "--freeze-at") ? { freezeAt: String(Number(flag(argv, "--freeze-at"))) } : {}),
    ...(flag(argv, "--daily-cap") ? { dailyCapUsd: String(Number(flag(argv, "--daily-cap"))) } : {}),
    flags: ["--model", "--ens-check", "--factory", "--freeze-at", "--daily-cap"].flatMap((f) => (flag(argv, f) ? [f, flag(argv, f)!] : [])).join(" "),
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
}

/** On the host: run the inner half in the pinned image, the repository mounted read-only. */
function outer(argv: string[]): number {
  const check = flag(argv, "--check");
  const out = resolve(check ? join(REPO, "packages/judge/dist/compose.check.yml") : (flag(argv, "--out") ?? join(REPO, "packages/judge/dist/compose.yml")));
  mkdirSync(dirname(out), { recursive: true });
  const passOn = ["--model", "--ens-check", "--factory", "--freeze-at", "--daily-cap"].flatMap((f) => (flag(argv, f) ? [f, flag(argv, f)!] : []));
  const run = spawnSync(
    "docker",
    [
      "run", "--rm", "--network", "none",
      "-u", `${process.getuid?.() ?? 1000}:${process.getgid?.() ?? 1000}`,
      "-v", `${REPO}:${REPO}:ro`,
      "-v", `${dirname(out)}:/out`,
      "-w", REPO,
      "-e", "HOME=/tmp",
      BUN_IMAGE,
      "bun", "packages/judge/scripts/compose.ts", "--inner", "--out", `/out/${out.split("/").pop()}`, ...passOn,
    ],
    { stdio: "inherit" },
  );
  if (run.status !== 0) return run.status ?? 1;
  const bytes = readFileSync(out);
  const sha = createHash("sha256").update(bytes).digest("hex");
  if (check) {
    const same = Buffer.compare(bytes, readFileSync(resolve(check))) === 0;
    console.log(same ? `same: ${check} is what this commit writes (sha256 ${sha})` : `DIFFERENT: ${check} is not what this commit writes`);
    return same ? 0 : 1;
  }
  console.log(`${out}: ${bytes.length} bytes, sha256 ${sha}`);
  return 0;
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  if (argv.includes("--inner")) inner(argv);
  else process.exit(outer(argv));
}
