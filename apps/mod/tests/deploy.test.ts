/**
 * scripts/deploy.sh's choice of the Phala CLI: `npx -y phala@1.2.8` unless PHALA_BIN names a CLI
 * installed beforehand. A PHALA_BIN that is not an executable file stops the script before it reads
 * the J_id key or asks for ACI_KEY. Nothing here reaches Phala or the npm registry.
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const SCRIPT = resolve(import.meta.dirname, "../scripts/deploy.sh");

function deploy(env: Record<string, string>) {
  const run = spawnSync("bash", [SCRIPT], { env: { PATH: process.env.PATH ?? "", HOME: "/nonexistent", ...env }, input: "", encoding: "utf8", timeout: 20_000 });
  return { status: run.status, stderr: run.stderr };
}

describe("deploy.sh's Phala CLI", () => {
  test("a PHALA_BIN that is not an executable file is refused before anything is read", () => {
    for (const bin of ["/nonexistent/phala", resolve(import.meta.dirname), join(import.meta.dirname, "deploy.test.ts")]) {
      const run = deploy({ PHALA_BIN: bin, JID_FILE: "/nonexistent/mod-id.json" });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain(`PHALA_BIN=${bin} is not an executable file: nothing deployed`);
    }
  });

  test("says that npx pins the top package only, a risk to the operator's secrets and not to the enclave", () => {
    const text = readFileSync(SCRIPT, "utf8");
    expect(text).toContain("PHALA=(npx -y phala@1.2.8)");
    expect(text).toMatch(/pins the top package only/);
    expect(text).toMatch(/risk to the operator's secrets/);
    expect(text).toMatch(/not to the\n# enclave/);
  });
});
