/**
 * Builds the SDK as a project outside this repository installs it: one tarball with plain
 * JavaScript and declarations, `@ahand/abi` inside it, and the contracts' build that
 * `@ahand/sdk/testing` deploys on a local chain. It publishes nothing.
 *
 *   bun run --cwd packages/sdk pack          # after `bun install` and `bun run build:contracts`
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const PACKAGE = resolve(import.meta.dirname, "..");
const ROOT = resolve(PACKAGE, "../..");
const STAGE = join(PACKAGE, ".pack");

/** What `startChain` deploys (tests/helpers/anvil.ts). */
const ARTIFACTS = ["AHandCore.sol/AHandCore", "MockUSD.sol/MockUSD", "BlacklistToken.sol/BlacklistToken", "KeyAccount.sol/KeyAccountFactory", "Forwarder.sol/Forwarder"];

function run(command: string, args: string[], cwd: string): string {
  const done = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (done.status !== 0) throw new Error(`${command} ${args.join(" ")} failed:\n${done.stdout}${done.stderr}`);
  return done.stdout;
}

const filesIn = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? filesIn(join(dir, entry.name)) : [join(dir, entry.name)]));

rmSync(STAGE, { recursive: true, force: true });
mkdirSync(STAGE);
run(join(ROOT, "node_modules/.bin/tsc"), ["-p", "tsconfig.pack.json"], PACKAGE);

// @ahand/abi travels inside, so its name becomes a path; a declaration names the .js beside it.
const abi = join(STAGE, "dist/abi/src/index.js");
for (const file of filesIn(join(STAGE, "dist"))) {
  const path = relative(dirname(file), abi);
  const text = readFileSync(file, "utf8");
  const own = text.replaceAll('"@ahand/abi"', `"${path.startsWith(".") ? path : `./${path}`}"`);
  writeFileSync(file, file.endsWith(".d.ts") ? own.replace(/(from "\.{1,2}\/[^"]+)\.ts"/g, '$1.js"') : own);
}

for (const artifact of ARTIFACTS) {
  const from = join(ROOT, "contracts/out", `${artifact}.json`);
  if (!existsSync(from)) throw new Error(`${relative(ROOT, from)} is missing: run \`bun run build:contracts\` first`);
  const { abi: own, bytecode, metadata } = JSON.parse(readFileSync(from, "utf8"));
  const to = join(STAGE, "contracts/out", `${artifact}.json`);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, JSON.stringify({ abi: own, bytecode: { object: bytecode.object }, metadata: { compiler: metadata.compiler, settings: { optimizer: metadata.settings.optimizer, evmVersion: metadata.settings.evmVersion } } }));
}

for (const file of ["README.md", "REFERENCE.md", "examples"]) cpSync(join(PACKAGE, file), join(STAGE, file), { recursive: true });

const manifest = JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8"));
// The pages link to others of the repository, which the tarball does not hold.
const repository = manifest.repository.url.replace(/^git\+|\.git$/g, "");
for (const page of ["README.md", "REFERENCE.md"]) {
  const text = readFileSync(join(STAGE, page), "utf8");
  writeFileSync(join(STAGE, page), text.replaceAll("](../../", `](${repository}/blob/main/`));
}
const entry = (path: string) => ({ types: `./dist/sdk/${path}.d.ts`, default: `./dist/sdk/${path}.js` });
// viem is the application's own: a second copy beside it has types that do not fit the first.
const { "@ahand/abi": _inside, viem, ...dependencies } = manifest.dependencies;
writeFileSync(
  join(STAGE, "package.json"),
  `${JSON.stringify(
    {
      name: manifest.name,
      version: manifest.version,
      description: manifest.description,
      private: manifest.private,
      license: manifest.license,
      repository: manifest.repository,
      type: "module",
      sideEffects: false,
      exports: { ".": entry("src/index"), "./app": entry("src/app"), "./testing": entry("tests/helpers/index") },
      dependencies,
      peerDependencies: { viem: `^${viem}` },
    },
    null,
    2,
  )}\n`,
);

run("bun", ["pm", "pack", "--destination", STAGE, "--quiet"], STAGE);
const tarball = readdirSync(STAGE).find((name) => name.endsWith(".tgz"));
if (!tarball) throw new Error("bun pm pack wrote no tarball");
console.log(join(STAGE, tarball));
