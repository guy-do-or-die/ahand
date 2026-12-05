/**
 * The enclave's image under Phala's limit (scripts/compose.ts): the bundle leaves out exactly the
 * npm packages of apps/mod/enclave, at the versions apps/mod pins; the compose stays under
 * MAX_COMPOSE_BYTES; and the loader installs those packages from the committed lock alone, with
 * an environment that carries no setting of the compose, before it imports the mod.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { generatePrivateKey, privateKeyToAddress } from "viem/accounts";

import { CHAIN, LOADER, MAX_COMPOSE_BYTES, composeText, deployed, enclaveFiles } from "../scripts/compose.ts";

const REPO = resolve(import.meta.dirname, "../../..");
const MOD = resolve(import.meta.dirname, "..");
const json = (path: string) => JSON.parse(readFileSync(join(REPO, path), "utf8"));
const deps = enclaveFiles();

interface Lock {
  workspaces: Record<string, { dependencies: Record<string, string> }>;
  packages: Record<string, [string, string, unknown, string]>;
}
const lock = Bun.JSONC.parse(deps.lock.toString("utf8")) as Lock;

/** The package name of a bare import (`viem/accounts` → `viem`, `@phala/aci-verifier/bun` → `@phala/aci-verifier`). */
const packageOf = (path: string) => path.split("/").slice(0, path.startsWith("@") ? 2 : 1).join("/");
const BUILTIN = new Set(builtinModules);

/** The npm packages a built bundle still imports (node's own modules aside). */
const npmImports = (js: Buffer) =>
  [...new Set(new Bun.Transpiler({ loader: "js" }).scanImports(js.toString("utf8")).map((i) => i.path).filter((path) => !/^(node|bun):/.test(path) && !BUILTIN.has(path)).map(packageOf))].sort();

/**
 * The mod's bundle as compose.ts builds it, the enclave's packages left out (`left: "enclave"`), or
 * with every npm package left out (`left: "npm"`), to see which of them the bundled code imports.
 */
async function bundle(left: "enclave" | "npm"): Promise<Buffer> {
  const out = await Bun.build({
    entrypoints: [join(MOD, "src/main.ts")],
    target: "bun",
    minify: true,
    ...(left === "enclave" ? { external: deps.externals } : {}),
    plugins:
      left === "npm"
        ? [
            {
              name: "npm-left-out",
              setup(build) {
                build.onResolve({ filter: /^[^./]/ }, (a) =>
                  (a.kind as string) === "entry-point" || a.path.startsWith("@ahand/") || /^(node|bun):/.test(a.path) || BUILTIN.has(a.path) ? undefined : { path: a.path, external: true },
                );
              },
            },
          ]
        : [],
  });
  if (!out.success) throw new Error(out.logs.join("\n"));
  return Buffer.from(await out.outputs[0]!.arrayBuffer());
}

const literals = () => ({ model: "stub", core: deployed().core, factory: privateKeyToAddress(generatePrivateKey()), usdc: CHAIN.usdc, relays: ["wss://a.example"], deps, freezeAt: "1796536800" });

describe("what the enclave installs", () => {
  test("the bundle leaves out exactly the npm packages of apps/mod/enclave/package.json", async () => {
    // With every npm package left out, the code that stays imports these and no other...
    expect(npmImports(await bundle("npm"))).toEqual(deps.externals);
    // ...and with only these left out, nothing else is imported: the rest is in the bundle.
    expect(npmImports(await bundle("enclave"))).toEqual(deps.externals);
    expect(deps.externals).toEqual(["@phala/aci-verifier", "@phala/dstack-sdk", "nostr-tools", "viem", "zod"]);
  });

  test("each at the version apps/mod pins, or the workspace package that imports it", () => {
    const pins: Record<string, string> = { ...json("packages/deliver/package.json").dependencies, ...json("packages/sdk/package.json").dependencies, ...json("apps/mod/package.json").dependencies };
    const enclave = JSON.parse(deps.pkg.toString("utf8")).dependencies as Record<string, string>;
    for (const [name, version] of Object.entries(enclave)) expect(`${name}@${version}`).toBe(`${name}@${pins[name]}`);
  });

  test("bun.lock is the lock of that package.json, and every package in it has a sha512 integrity hash", () => {
    expect(lock.workspaces[""]!.dependencies).toEqual(JSON.parse(deps.pkg.toString("utf8")).dependencies);
    const entries = Object.values(lock.packages);
    expect(entries.length).toBeGreaterThan(deps.externals.length);
    for (const [id, , , integrity] of entries) expect(`${id} ${integrity}`).toMatch(/ sha512-[A-Za-z0-9+/]{86}==$/);
  });
});

describe("the compose's size", () => {
  test("the real bundle with the lock is under the limit, which leaves Phala's pre-launch script 20 KB of its 200 KB", async () => {
    const js = await bundle("enclave");
    const text = composeText(js, literals());
    expect(MAX_COMPOSE_BYTES).toBe(180_000);
    expect(Buffer.byteLength(text)).toBeLessThan(MAX_COMPOSE_BYTES);
    expect(text).toContain(`      MOD_LOCK: "${deps.lock.toString("base64")}"\n`);
    expect(text).toContain(`      MOD_PACKAGE: "${deps.pkg.toString("base64")}"\n`);
  });

  test("a compose over the limit is refused, not written", () => {
    const noise = randomBytes(140_000);
    expect(() => composeText(noise, literals())).toThrow(/over 180000/);
  });
});

/** A registry on this machine that remembers what it was asked and answers `respond`. */
function registry(respond: () => Response) {
  const asked: string[] = [];
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      asked.push(new URL(req.url).pathname);
      return respond();
    },
  });
  return { asked, url: `http://127.0.0.1:${server.port}/`, stop: () => server.stop(true) };
}

const dirs: string[] = [];
afterAll(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/**
 * Runs the compose's loader as the container would (`bun -e LOADER` with the compose's
 * environment), a mod.js that prints MAIN, its folder under TMPDIR, and HOME's bunfig naming
 * `registry` as bun's. The compose's environment also names `decoy` as the registry, twice: an
 * install that saw the compose's environment would ask it.
 */
async function load(registryUrl: string, decoyUrl: string) {
  const root = mkdtempSync(join(tmpdir(), "mod-loader-"));
  dirs.push(root);
  const home = join(root, "home");
  mkdirSync(home);
  writeFileSync(join(home, ".bunfig.toml"), `[install]\nregistry = "${registryUrl}"\n`);
  const js = Buffer.from('export function main(){console.log("MAIN")}');
  const compose = composeText(js, literals());
  const env: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: home, TMPDIR: root, BUN_CONFIG_REGISTRY: decoyUrl, NPM_CONFIG_REGISTRY: decoyUrl };
  for (const line of compose.slice(compose.indexOf("    environment:\n")).split("\n").slice(1).filter(Boolean)) {
    const at = line.indexOf(": ");
    const value = line.slice(at + 2).replace(/^"(.*)"$/, "$1");
    if (!value.startsWith("${")) env[line.slice(0, at).trim()] = value;
  }
  const child = Bun.spawn([process.execPath, "-e", LOADER], { env, stdout: "pipe", stderr: "pipe" });
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  await child.exited;
  return { code: child.exitCode, out, err, dir: join(root, "mod"), js };
}

/** The tarball path of every package in the lock, as a registry is asked for it. */
const tarballs = () => [...new Set(
  Object.values(lock.packages)
    .map(([id]) => {
      const at = id.lastIndexOf("@");
      const name = id.slice(0, at);
      return `/${name}/-/${name.split("/").pop()}-${id.slice(at + 1)}.tgz`;
    })
  )].sort();

describe("the loader installs only from the committed lock", () => {
  test("it asks the registry for the lock's tarballs and nothing else, never the compose's registry, and does not start when they do not come", async () => {
    const reg = registry(() => new Response("no", { status: 404 }));
    const decoy = registry(() => new Response("no", { status: 404 }));
    try {
      const r = await load(reg.url, decoy.url);
      expect(r.code).not.toBe(0);
      expect(r.out).not.toContain("MAIN");
      expect(r.err).toMatch(/ E_INSTALL code=1\n/);
      expect([...new Set(reg.asked)].sort()).toEqual(tarballs());
      expect(decoy.asked).toEqual([]);
      // What it wrote: the bundle, and the committed package.json and bun.lock, byte for byte.
      expect(readFileSync(join(r.dir, "mod.js")).equals(r.js)).toBe(true);
      expect(readFileSync(join(r.dir, "package.json")).equals(deps.pkg)).toBe(true);
      expect(readFileSync(join(r.dir, "bun.lock")).equals(deps.lock)).toBe(true);
    } finally {
      reg.stop();
      decoy.stop();
    }
  }, 60_000);

  test("a tarball other than the lock's hash is refused: the install stops and the mod does not start", async () => {
    const reg = registry(() => new Response(new Uint8Array(512).fill(7)));
    const decoy = registry(() => new Response("no", { status: 404 }));
    try {
      const r = await load(reg.url, decoy.url);
      expect(r.code).not.toBe(0);
      expect(r.out).not.toContain("MAIN");
      expect(r.err).toContain("Integrity check failed");
      expect(existsSync(join(r.dir, "node_modules", "viem", "package.json"))).toBe(false);
    } finally {
      reg.stop();
      decoy.stop();
    }
  }, 60_000);

  test("the install's command is frozen to the lock, production only, no package scripts, run by the loader's own bun", () => {
    expect(LOADER).toContain('Bun.spawnSync([process.execPath,"install","--frozen-lockfile","--production","--ignore-scripts"],{cwd:d,env:{PATH:e.PATH,HOME:e.HOME}');
    expect(LOADER.indexOf("spawnSync")).toBeLessThan(LOADER.indexOf("import(d"));
  });
});
