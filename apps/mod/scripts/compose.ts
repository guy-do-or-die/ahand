/**
 * Writes the CVM's docker compose for the mod, reproducibly from this commit.
 *
 *   bun apps/mod/scripts/compose.ts [--out FILE] [--model stub|aci] [--model-id ID] [--factory 0x…]
 *                                         [--freeze-at UNIX] [--daily-cap USD] [--check FILE]
 *
 * --freeze-at: from that time the model's daily cap drops to $1 (READER §10.2 V3) without a redeploy.
 * --model-id: with --model aci, the model at the gateway, one of model.ts `ACI_MODELS`; the
 * default is ENCLAVE_MODEL_ID. It is the literal MODEL_ID, so the quote covers which model judges.
 *
 * The mod runs from the pinned `oven/bun` image; its code is not in an image of ours but in
 * the compose itself, so the compose hash in the quote covers the code byte for byte:
 *
 *   1. `bun build src/main.ts --target=bun --minify` inside the pinned image (same bun, same output),
 *      the workspace packages (@ahand/sdk, @ahand/deliver, @ahand/abi) bundled in and the npm
 *      packages left out: exactly the dependencies of apps/mod/enclave/package.json, at the
 *      versions apps/mod pins (`enclaveFiles`);
 *   2. gzip (level 9, no name, no time) and base64, inside the same image;
 *   3. cut into pieces under 128 KB (Linux's limit on one environment string) as literal
 *      `MOD_JS_<i>` environment values, which any docker compose version reads; the committed
 *      apps/mod/enclave/package.json and bun.lock go beside them as `MOD_PACKAGE` and `MOD_LOCK`;
 *   4. a few lines of loader in `command` write mod.js, package.json and bun.lock to a folder of
 *      their own, run `bun install --frozen-lockfile --production --ignore-scripts` there with
 *      PATH and HOME alone in its environment (no secret, no registry setting of the compose), and
 *      import mod.js.
 *
 * Why the npm packages are installed at start and not carried: Phala refuses a compose that,
 * with its pre-launch script, is over 200 KB, and the compose that carried them was more than
 * twice that. compose.ts refuses a compose over MAX_COMPOSE_BYTES (180 KB), which leaves room for
 * that script.
 *
 * What the start trusts that it did not when the compose carried every byte: the npm registry
 * serves the packages' bytes, and bun.lock's sha512 integrity hashes check each tarball before it
 * is used (a tarball that differs stops the install). The frozen lock refuses any package or
 * version that is not in it, and the lock is a literal of the compose, so the quote's compose hash
 * covers those hashes. If the registry is down or serves other bytes, the start fails and the
 * container restarts (`restart: always`) until it can install. The build itself still needs no
 * network: the lock is committed, and only the enclave installs.
 *
 * Every other value is a literal too (the model, chain, RPCs, Core, guard factory, USDC, relays, the
 * mainnet RPC, names off, the reveal's depth), so the quote covers them (O7). Only `ACI_KEY` and `MOD_ID_KEY` come from the
 * encrypted environment (`${…}` here, `allowed_envs` in the app compose, O3).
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

import { MODELS, modelById } from "../src/model.ts";

/**
 * The enclave's model: in a held-out set of 80 requests it ranked the paid answers highest of the
 * three measured, refused the fewest good ones, and its three seeds disagreed least.
 */
export const ENCLAVE_MODEL_ID = MODELS.gemma4_31b.id;

/** oven/bun:1.4.4-slim, multi-arch manifest digest (5 Dec 2026). */
export const BUN_IMAGE = "oven/bun@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4";
export const CHUNK = 120_000;
export const PORT = 8080;
/** Phala's limit is 200 KB for the compose and its pre-launch script together: 20 KB are left to the script. */
export const MAX_COMPOSE_BYTES = 180_000;

const REPO = resolve(import.meta.dirname, "../../..");

/** What the enclave installs at start: the committed package.json and bun.lock, and the package names the bundle leaves out. */
export function enclaveFiles(dir = join(REPO, "apps/mod/enclave")): { pkg: Buffer; lock: Buffer; externals: string[] } {
  const pkg = readFileSync(join(dir, "package.json"));
  const lock = readFileSync(join(dir, "bun.lock"));
  const externals = Object.keys((JSON.parse(pkg.toString("utf8")) as { dependencies: Record<string, string> }).dependencies).sort();
  return { pkg, lock, externals };
}

/**
 * The one chain of guarded Hands: Base Sepolia, over two public RPCs, the second asked when the
 * first fails. USDC is Circle's test USDC there. Core and the guard factory are not typed here:
 * they are read from contracts/deployments when the compose is built (`deployed`).
 */
export const CHAIN = {
  chainId: 84532,
  rpcs: ["https://sepolia.base.org", "https://base-sepolia-rpc.publicnode.com"],
  usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
};

/**
 * Ethereum mainnet, read only: a rule that names a person by ENS name reads that name there.
 * Nothing else in the image reads ENS: the compose says `ENS: "off"`, so the mod names no Hand,
 * checks no record at start and writes none.
 */
export const MAINNET_RPC = "https://ethereum-rpc.publicnode.com";

/**
 * The enclave reveals a thanked Hand's words once the thank is in Base Sepolia's safe head, the
 * blocks whose batch Ethereum already holds. With 200 ms blocks the safe head trailed the latest by
 * 600 to 810 blocks when measured, two to three minutes. A whole number N instead reveals N blocks
 * under the latest head and trusts Base's sequencer not to reorg its unsafe head; at 200 ms a block,
 * 30 blocks is six seconds. The enclave keeps the safe head.
 */
export const REVEAL_AFTER = "safe";

/** The flags that change the compose's bytes: passed to the inner half and named in the rebuild line. */
const FLAGS = ["--model", "--model-id", "--factory", "--freeze-at", "--daily-cap"];

/**
 * The loader: joins MOD_JS_0…n and gunzips them to mod.js, writes MOD_PACKAGE and MOD_LOCK beside
 * it in a folder emptied first (a restart starts clean), installs from the lock with the very bun
 * that runs it and an environment of PATH and HOME alone, and only when that succeeded imports
 * mod.js and calls its `main`. A failed install exits non-zero: docker restarts the container.
 */
export const LOADER = [
  'const e=process.env,f=require("fs"),d=require("os").tmpdir()+"/mod",b=s=>Buffer.from(s,"base64"),p=[];',
  'for(let i=0;e["MOD_JS_"+i];i++){p.push(e["MOD_JS_"+i]);delete e["MOD_JS_"+i]}',
  'f.rmSync(d,{recursive:true,force:true});f.mkdirSync(d,{recursive:true});',
  'f.writeFileSync(d+"/mod.js",Bun.gunzipSync(b(p.join(""))));',
  'f.writeFileSync(d+"/package.json",b(e.MOD_PACKAGE));f.writeFileSync(d+"/bun.lock",b(e.MOD_LOCK));delete e.MOD_PACKAGE;delete e.MOD_LOCK;',
  'const r=Bun.spawnSync([process.execPath,"install","--frozen-lockfile","--production","--ignore-scripts"],{cwd:d,env:{PATH:e.PATH,HOME:e.HOME},stdout:"inherit",stderr:"inherit"});',
  'if(r.exitCode!==0){console.error(new Date().toISOString()+" E_INSTALL code="+r.exitCode);process.exit(1)}',
  '(await import(d+"/mod.js")).main()',
].join("");

function flag(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i < 0 ? undefined : argv[i + 1];
}

/**
 * The compose text, from the bundle's bytes, the enclave's package.json and bun.lock, and the
 * literals. Pure: same inputs, same bytes. Refused over MAX_COMPOSE_BYTES, and with MODEL aci for a
 * model with no spec in model.ts. With MODEL aci, MODEL_ID is written beside it (ENCLAVE_MODEL_ID
 * unless `modelId` names another).
 */
export function composeText(
  bundle: Buffer,
  v: { model: string; modelId?: string; core: string; factory: string; usdc: string; relays: string[]; deps: { pkg: Buffer; lock: Buffer }; freezeAt?: string; dailyCapUsd?: string; flags?: string },
): string {
  const modelId = v.model === "aci" ? (v.modelId ?? ENCLAVE_MODEL_ID) : undefined;
  if (modelId !== undefined && !modelById(modelId)) throw new Error(`no spec for the model ${modelId} in apps/mod/src/model.ts`);
  const gz = Bun.gzipSync(new Uint8Array(bundle), { level: 9 });
  const b64 = Buffer.from(gz).toString("base64");
  const chunks: string[] = [];
  for (let i = 0; i < b64.length; i += CHUNK) chunks.push(b64.slice(i, i + CHUNK));
  const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
  const lines = [
    "# The mod (apps/mod). Written by apps/mod/scripts/compose.ts;",
    `# rebuild and compare with: bun apps/mod/scripts/compose.ts --check <this file> ${v.flags ?? ""}`.trimEnd(),
    `# mod.js sha256 ${sha(bundle)}, ${bundle.length} bytes`,
    `# apps/mod/enclave/package.json sha256 ${sha(v.deps.pkg)}, bun.lock sha256 ${sha(v.deps.lock)}`,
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
    "      MOD_MODE: tee",
    `      MODEL: ${v.model}`,
    ...(modelId !== undefined ? [`      MODEL_ID: ${modelId}`] : []),
    `      CHAIN_ID: "${CHAIN.chainId}"`,
    `      RPCS: ${CHAIN.rpcs.join(",")}`,
    `      CORE: "${v.core}"`,
    `      GUARD_FACTORY: "${v.factory}"`,
    `      USDC: "${v.usdc}"`,
    `      RELAYS: ${v.relays.join(",")}`,
    `      MAINNET_RPC: ${MAINNET_RPC}`,
    '      ENS: "off"',
    `      REVEAL_AFTER: "${REVEAL_AFTER}"`,
    `      PORT: "${PORT}"`,
    ...(v.freezeAt ? [`      MOD_FREEZE_AT: "${v.freezeAt}"`] : []),
    ...(v.dailyCapUsd ? [`      MOD_DAILY_CAP_USD: "${v.dailyCapUsd}"`] : []),
    "      MOD_ID_KEY: ${MOD_ID_KEY}",
    "      ACI_KEY: ${ACI_KEY}",
    `      MOD_PACKAGE: "${v.deps.pkg.toString("base64")}"`,
    `      MOD_LOCK: "${v.deps.lock.toString("base64")}"`,
    ...chunks.map((c, i) => `      MOD_JS_${i}: "${c}"`),
    "",
  ];
  const text = lines.join("\n");
  const bytes = Buffer.byteLength(text);
  if (bytes > MAX_COMPOSE_BYTES) throw new Error(`the compose is ${bytes} bytes, over ${MAX_COMPOSE_BYTES}: Phala refuses one over 200 KB with its pre-launch script`);
  return text;
}

/**
 * Core from contracts/deployments/<chain>.json and the guard factory from <chain>-guard.json, as
 * they stand when the compose is built. Core's record must be there. The factory's is missing
 * until the factory is deployed: `--factory` names it then. A factory record over another Core or
 * another USDC than the compose's is refused: the mod would serve no guard of it.
 */
export function deployed(dir = join(REPO, "contracts/deployments")): { core: string; factory?: string } {
  const read = (name: string) => {
    const file = join(dir, name);
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { core?: string; factory?: string; measure?: string; usdc?: string }) : undefined;
  };
  const core = read(`${CHAIN.chainId}.json`)?.core;
  if (!core) throw new Error(`no Core in contracts/deployments/${CHAIN.chainId}.json`);
  const guard = read(`${CHAIN.chainId}-guard.json`);
  const differs = (a: string | undefined, b: string) => !!a && a.toLowerCase() !== b.toLowerCase();
  if (differs(guard?.core, core)) throw new Error(`contracts/deployments/${CHAIN.chainId}-guard.json is over another Core than ${CHAIN.chainId}.json`);
  // The factory's token is the record's `measure`; a record written before the guard named it so says `usdc`.
  if (differs(guard?.measure ?? guard?.usdc, CHAIN.usdc)) throw new Error(`contracts/deployments/${CHAIN.chainId}-guard.json is over another USDC than the compose's`);
  return { core, factory: guard?.factory };
}

/** Inside the pinned image: bundle and write the compose. */
function inner(argv: string[]): void {
  const out = flag(argv, "--out")!;
  const bundleFile = "/tmp/mod-bundle/mod.js";
  const deps = enclaveFiles();
  const build = spawnSync("bun", ["build", "src/main.ts", "--target=bun", "--minify", ...deps.externals.flatMap((name) => ["--external", name]), `--outfile=${bundleFile}`], {
    cwd: join(REPO, "apps/mod"),
    stdio: ["ignore", "ignore", "inherit"],
  });
  if (build.status !== 0) throw new Error("bun build failed");
  const bundle = readFileSync(bundleFile);
  const d = deployed();
  const factory = flag(argv, "--factory") ?? d.factory;
  if (!factory) throw new Error(`no contracts/deployments/${CHAIN.chainId}-guard.json: pass --factory 0x…`);
  const text = composeText(bundle, {
    model: flag(argv, "--model") ?? "stub",
    ...(flag(argv, "--model-id") ? { modelId: flag(argv, "--model-id")! } : {}),
    core: d.core,
    factory,
    usdc: CHAIN.usdc,
    relays: RECOMMENDED_RELAYS.map((r) => r.url),
    deps,
    ...(flag(argv, "--freeze-at") ? { freezeAt: String(Number(flag(argv, "--freeze-at"))) } : {}),
    ...(flag(argv, "--daily-cap") ? { dailyCapUsd: String(Number(flag(argv, "--daily-cap"))) } : {}),
    flags: FLAGS.flatMap((f) => (flag(argv, f) ? [f, flag(argv, f)!] : [])).join(" "),
  });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
}

/** On the host: run the inner half in the pinned image, the repository mounted read-only. */
function outer(argv: string[]): number {
  const check = flag(argv, "--check");
  const out = resolve(check ? join(REPO, "apps/mod/dist/compose.check.yml") : (flag(argv, "--out") ?? join(REPO, "apps/mod/dist/compose.yml")));
  mkdirSync(dirname(out), { recursive: true });
  const passOn = FLAGS.flatMap((f) => (flag(argv, f) ? [f, flag(argv, f)!] : []));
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
      "bun", "apps/mod/scripts/compose.ts", "--inner", "--out", `/out/${out.split("/").pop()}`, ...passOn,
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
