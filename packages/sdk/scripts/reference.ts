/**
 * Writes packages/sdk/REFERENCE.md from the code: every name the SDK exports, under the role it is
 * for (`roles.ts`), with its type and the first paragraph of its comment.
 *
 *   bun run --cwd packages/sdk reference
 *
 * `tests/reference.test.ts` fails when the page differs from what this writes, when an export has
 * no role, and when one has no comment.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

import { SECTIONS } from "./roles.js";

const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const REFERENCE = join(PACKAGE, "REFERENCE.md");

export interface Exported {
  name: string;
  /** How it is used: a call with its types, a constant's type, or a type's own shape. */
  shape: string;
  /** The first paragraph of its comment, on one line; empty without one. */
  about: string;
  /** Its file, from the package's root. */
  file: string;
  entry: "@ahand/sdk" | "@ahand/sdk/app";
}

const FLAGS = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
/** A constant's type longer than this (an ABI) says nothing on a page. */
const LONGEST_TYPE = 160;

/** A returned type longer than this is left out. */
const LONGEST_RETURN = 400;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** The comment that stands right above a declaration: a file's own comment further up is not it. */
function commentOf(declaration: ts.Declaration): string {
  const holder = ts.isVariableDeclaration(declaration) ? declaration.parent.parent : declaration;
  const source = holder.getSourceFile().text;
  const above = source.slice(holder.getFullStart(), holder.getStart());
  const last = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/[ \t]*\n?$/.exec(above);
  if (!last) return "";
  const text = last[1]!.replace(/^[ \t]*\*[ \t]?/gm, "").trim();
  return oneLine(text.split(/\n[ \t]*\n/)[0]!);
}

/** An interface or a type as written, without its comments. */
function declared(node: ts.InterfaceDeclaration | ts.TypeAliasDeclaration): string {
  const printer = ts.createPrinter({ removeComments: true });
  return oneLine(printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile())).replace(/^export /, "");
}

export function exportsOfSdk(): Exported[] {
  const config = ts.getParsedCommandLineOfConfigFile(join(PACKAGE, "tsconfig.json"), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => {} })!;
  const entries = { "@ahand/sdk": join(PACKAGE, "src/index.ts"), "@ahand/sdk/app": join(PACKAGE, "src/app.ts") } as const;
  const program = ts.createProgram(Object.values(entries), config.options);
  const checker = program.getTypeChecker();

  return (Object.keys(entries) as (keyof typeof entries)[]).flatMap((entry) => {
    const module = checker.getSymbolAtLocation(program.getSourceFile(entries[entry])!)!;
    return checker.getExportsOfModule(module).map((found): Exported => {
      const symbol = found.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(found) : found;
      const declaration = symbol.declarations![0]!;
      const name = found.name;
      let shape: string;
      if (ts.isInterfaceDeclaration(declaration) || ts.isTypeAliasDeclaration(declaration)) shape = declared(declaration);
      else if (ts.isClassDeclaration(declaration)) {
        const own = symbol.members ? [...symbol.members.values()].filter((member) => member.flags & ts.SymbolFlags.Property) : [];
        shape = `class ${name} extends Error { ${own.map((field) => `${field.name}${field.flags & ts.SymbolFlags.Optional ? "?" : ""}: ${checker.typeToString(checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(field, declaration)), declaration, FLAGS)};`).join(" ")} }`;
      }
      else {
        const type = checker.getTypeOfSymbolAtLocation(symbol, declaration);
        const calls = checker.getSignaturesOfType(type, ts.SignatureKind.Call);
        if (calls.length > 0) {
          const whole = `${name}${checker.signatureToString(calls[0]!, declaration, FLAGS)}`;
          const returned = checker.typeToString(calls[0]!.getReturnType(), declaration, FLAGS);
          // A typed message's fields, spelled out, are the format's: the page says only what goes in.
          shape = returned.length > LONGEST_RETURN ? whole.slice(0, whole.length - returned.length - 2) : whole;
        }
        else {
          const text = checker.typeToString(type, declaration, FLAGS);
          shape = `const ${name}${text.length > LONGEST_TYPE ? "" : `: ${text}`}`;
        }
      }
      return { name, shape: oneLine(shape), about: commentOf(declaration), file: relative(PACKAGE, declaration.getSourceFile().fileName), entry };
    });
  });
}

export function referencePage(exported: readonly Exported[]): string {
  const byName = new Map(exported.map((one) => [one.name, one]));
  const anchor = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, "").replace(/ /g, "-");
  const lines = [
    "# Reference",
    "",
    "<!-- Written by scripts/reference.ts from the code's own comments: change the comment, then run `bun run --cwd packages/sdk reference`. -->",
    "",
    "Every name the SDK exports, under the role it is for. Start with the [README](README.md): a whole round needs about thirty of them.",
    "",
    ...SECTIONS.map(({ title }) => `- [${title}](#${anchor(title)})`),
  ];
  for (const { title, about, names } of SECTIONS) {
    lines.push("", `## ${title}`, "", about);
    for (const name of names) {
      const one = byName.get(name);
      if (!one) continue;
      lines.push("", `### \`${name}\``, "", "```ts", one.shape, "```", "");
      lines.push(`${one.about} (\`${one.file}\`${one.entry === "@ahand/sdk" ? "" : `, from \`${one.entry}\``})`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/** What keeps the page from being whole: an export without a role or a comment, a role's name that is no export. */
export function gapsOf(exported: readonly Exported[]): string[] {
  const placed = SECTIONS.flatMap((section) => section.names);
  const names = new Set(exported.map((one) => one.name));
  return [
    ...exported.filter((one) => !placed.includes(one.name)).map((one) => `${one.name} (${one.file}) has no role in scripts/roles.ts`),
    ...exported.filter((one) => one.about === "").map((one) => `${one.name} (${one.file}) has no comment right above it`),
    ...placed.filter((name) => !names.has(name)).map((name) => `${name} stands in scripts/roles.ts and is no export`),
    ...placed.filter((name, index) => placed.indexOf(name) !== index).map((name) => `${name} stands in scripts/roles.ts twice`),
  ];
}

if (import.meta.main) {
  const exported = exportsOfSdk();
  const gaps = gapsOf(exported);
  if (gaps.length > 0) {
    console.error(gaps.join("\n"));
    process.exit(1);
  }
  const page = referencePage(exported);
  const before = readFileSync(REFERENCE, "utf8");
  writeFileSync(REFERENCE, page);
  console.log(`${relative(process.cwd(), REFERENCE)}: ${exported.length} names${before === page ? ", unchanged" : ""}`);
}
