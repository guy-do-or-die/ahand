import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { aHandCoreAbi } from "@ahand/abi";

import { exportsOfSdk } from "../scripts/reference.js";

/**
 * README.md as a stranger uses it: its program runs and prints what the page says, its other
 * examples compile, the names it speaks of exist, its links lead somewhere, and the tarball it
 * tells how to build runs the same round.
 */
const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const README = readFileSync(join(PACKAGE, "README.md"), "utf8");
const ROUND = readFileSync(join(PACKAGE, "examples/round.ts"), "utf8");

const blocks = (language: string) => [...README.matchAll(new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\`$`, "gm"))].map((match) => match[1]!);
const PRINTED = blocks("text")[0]!;

function run(command: string, args: string[], cwd: string): string {
  const done = spawnSync(command, args, { cwd, encoding: "utf8" });
  if (done.status !== 0) throw new Error(`${command} ${args.join(" ")}: ${done.status}\n${done.stdout}${done.stderr}`);
  return done.stdout;
}

describe("the README", () => {
  it("carries examples/round.ts whole", () => {
    expect(blocks("ts")[0]).toBe(ROUND);
  });

  it("says what the round prints: raise, shake, give and thank by one command", () => {
    expect(run("bun", ["examples/round.ts"], PACKAGE)).toBe(PRINTED);
  }, 60_000);

  it("shows only code that compiles", () => {
    const examples = new Map(blocks("ts").map((text, index) => [join(PACKAGE, `examples/readme-${index}.ts`), `${text}\nexport {};\n`]));
    expect(examples.size).toBe(4);
    const config = ts.getParsedCommandLineOfConfigFile(join(PACKAGE, "tests/tsconfig.json"), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} })!;
    const host = ts.createCompilerHost(config.options);
    const { fileExists, readFile, getSourceFile } = host;
    host.fileExists = (path) => examples.has(path) || fileExists(path);
    host.readFile = (path) => examples.get(path) ?? readFile(path);
    host.getSourceFile = (path, options, ...rest) =>
      examples.has(path) ? ts.createSourceFile(path, examples.get(path)!, options) : getSourceFile(path, options, ...rest);
    const program = ts.createProgram([...examples.keys()], config.options, host);
    const problems = [...examples.keys()].flatMap((path) => {
      const file = program.getSourceFile(path)!;
      return [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)];
    });
    expect(problems.map((problem) => ts.flattenDiagnosticMessageText(problem.messageText, "\n"))).toEqual([]);
  }, 60_000);

  it("speaks only of names that exist", async () => {
    const prose = README.replace(/^```[\s\S]*?^```$/gm, "");
    const known = new Set([
      ...exportsOfSdk().flatMap((one) => [one.name, ...(one.shape.match(/\w+/g) ?? [])]),
      ...Object.keys(await import("./helpers/index.js")),
      ...aHandCoreAbi.flatMap((item) => ("name" in item ? [item.name] : [])),
      ...(ROUND.match(/\w+/g) ?? []),
      // Not the SDK's: JavaScript's own, viem's, Foundry's, and files' names.
      "TypeError", "RangeError", "zeroAddress", "anvil", "FOUNDRY_BIN", "ts", "package",
    ]);
    const spoken = [...prose.matchAll(/`([^`\n]+)`/g)].flatMap(([, code]) => (/[/"]/.test(code!) || /^(bun|node|npm) /.test(code!) || /^0x/.test(code!) ? [] : code!.match(/[A-Za-z_]\w+/g) ?? []));
    expect(spoken.length).toBeGreaterThan(50);
    expect([...new Set(spoken)].filter((name) => !known.has(name))).toEqual([]);
  }, 60_000);

  it("links only to files that exist", () => {
    const targets = [...README.matchAll(/\]\(([^)\s]+)\)/g)].map((match) => match[1]!).filter((target) => !target.startsWith("http"));
    expect(targets.length).toBeGreaterThan(5);
    expect(targets.filter((target) => !existsSync(join(PACKAGE, target.split("#")[0]!)))).toEqual([]);
  });
});

describe("the tarball", () => {
  it("runs the round with plain JavaScript and its own contracts, and its declarations compile", () => {
    const tarball = run("bun", ["scripts/pack.ts"], PACKAGE).trim().split("\n").at(-1)!;
    expect(existsSync(tarball)).toBe(true);
    const stage = dirname(tarball);
    // The folder the tarball was made from names itself @ahand/sdk, so the example reads its dist.
    expect(run("bun", ["examples/round.ts"], stage)).toBe(PRINTED);
    run(join(PACKAGE, "../../node_modules/.bin/tsc"), ["--noEmit", "--strict", "--target", "es2022", "--module", "nodenext", "examples/round.ts"], stage);
  }, 180_000);
});
