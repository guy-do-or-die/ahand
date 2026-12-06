/**
 * The enclave image's compose (scripts/compose.ts): Base Sepolia with Hand names off. What the
 * compose says, and that the mod started from it reads no ENS, names nothing and awards without a name.
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { MAINNET_RPCS } from "@ahand/sdk";
import type { Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount, privateKeyToAddress } from "viem/accounts";

import { CHAIN, ENCLAVE_MODEL_ID, MAINNET_RPC, REVEAL_AFTER, composeText, deployed, enclaveFiles } from "../scripts/compose.ts";
import type { Card } from "../src/api.ts";
import { award } from "../src/award.ts";
import { keysWith } from "../src/keys.ts";
import { configFrom, type Mod, type ServedHand } from "../src/main.ts";
import { MODELS } from "../src/model.ts";
import { ensureName } from "../src/spawn.ts";
import { node } from "./node.ts";

const REPO = resolve(import.meta.dirname, "../../..");
const json = (path: string) => JSON.parse(readFileSync(join(REPO, path), "utf8"));

const FACTORY = privateKeyToAddress(generatePrivateKey());
const RELAYS = ["wss://a.example", "wss://b.example"];
const text = (over: Partial<Parameters<typeof composeText>[1]> = {}) =>
  composeText(Buffer.from("export function main(){}"), { model: "stub", core: deployed().core, factory: FACTORY, usdc: CHAIN.usdc, relays: RELAYS, deps: enclaveFiles(), ...over });

/** The compose's `environment` as the container gets it: key → value, quotes off. */
function environment(compose: string): Record<string, string> {
  const lines = compose.slice(compose.indexOf("    environment:\n")).split("\n").slice(1);
  return Object.fromEntries(lines.filter(Boolean).map((line) => {
    const at = line.indexOf(": ");
    return [line.slice(0, at).trim(), line.slice(at + 2).replace(/^"(.*)"$/, "$1")];
  }));
}

describe("the compose's literals", () => {
  const site = json("apps/web/src/config/base-sepolia.json");

  test("Base Sepolia over two RPCs, the site's first, and Circle's test USDC as the site and DeployGuard name it", () => {
    expect(CHAIN.chainId).toBe(84532);
    expect(site.chain.id).toBe(CHAIN.chainId);
    expect(CHAIN.rpcs[0]).toBe(site.chain.rpcUrls[0]);
    expect(new Set(CHAIN.rpcs.map((url) => new URL(url).host)).size).toBe(2);
    expect(CHAIN.rpcs.every((url) => url.startsWith("https://"))).toBe(true);
    expect(CHAIN.usdc).toBe(site.tokens.find((t: { kind: string }) => t.kind === "usdc").address);
    expect(readFileSync(join(REPO, "contracts/script/DeployGuard.s.sol"), "utf8")).toContain(`if (chainId == ${CHAIN.chainId}) return ${CHAIN.usdc};`);
  });

  test("the mainnet RPC a person's name is read on is the SDK's and that of the site configuration with a guard", () => {
    // base-sepolia.json gets its guard block once the enclave and the factory exist; until then
    // the one site configuration with a guard is Ethereum Sepolia's.
    expect(MAINNET_RPC).toBe(json("apps/web/src/config/ethereum-sepolia.json").guard.mainnet.rpcUrls[0]);
    expect(MAINNET_RPC).toBe(MAINNET_RPCS[0]);
  });

  test("Core is the deployment record's, read when the compose is built", () => {
    expect(deployed().core).toBe(json(`contracts/deployments/${CHAIN.chainId}.json`).core);
    expect(environment(text()).CORE).toBe(deployed().core);
  });

  test("the records are read from the folder: no Core record stops the build, the factory's may come later", () => {
    const dir = mkdtempSync(join(tmpdir(), "mod-compose-"));
    try {
      expect(() => deployed(dir)).toThrow("no Core");
      const core = privateKeyToAddress(generatePrivateKey());
      writeFileSync(join(dir, `${CHAIN.chainId}.json`), JSON.stringify({ core }));
      expect(deployed(dir)).toEqual({ core, factory: undefined });
      writeFileSync(join(dir, `${CHAIN.chainId}-guard.json`), JSON.stringify({ factory: FACTORY, core: core.toLowerCase(), measure: CHAIN.usdc }));
      expect(deployed(dir)).toEqual({ core, factory: FACTORY });
      writeFileSync(join(dir, `${CHAIN.chainId}-guard.json`), JSON.stringify({ factory: FACTORY, core: FACTORY, measure: CHAIN.usdc }));
      expect(() => deployed(dir)).toThrow("another Core");
      writeFileSync(join(dir, `${CHAIN.chainId}-guard.json`), JSON.stringify({ factory: FACTORY, core, measure: FACTORY }));
      expect(() => deployed(dir)).toThrow("another USDC");
      // A record written before the guard named its token the measure says `usdc`: read the same.
      writeFileSync(join(dir, `${CHAIN.chainId}-guard.json`), JSON.stringify({ factory: FACTORY, core, usdc: FACTORY }));
      expect(() => deployed(dir)).toThrow("another USDC");
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  test("names are off: ENS off, no ENS variable beside it, the mainnet RPC there, and only the two secrets from outside", () => {
    const compose = text();
    expect(Object.keys(environment(compose))).toEqual([
      "MOD_MODE", "MODEL", "CHAIN_ID", "RPCS", "CORE", "GUARD_FACTORY", "USDC", "RELAYS", "MAINNET_RPC", "ENS", "REVEAL_AFTER", "PORT", "MOD_ID_KEY", "ACI_KEY", "MOD_PACKAGE", "MOD_LOCK", "MOD_JS_0",
    ]);
    expect(compose).toContain('      ENS: "off"\n');
    expect(compose).not.toMatch(/ENS_CHECK|ENS_UR|SPAWNER|PUBLIC_URL|11155111/);
    expect(compose.match(/\$\{[A-Z_]+\}/g)).toEqual(["${MOD_ID_KEY}", "${ACI_KEY}"]);
    const env = environment(compose);
    expect(env.CHAIN_ID).toBe("84532");
    expect(env.RPCS).toBe(CHAIN.rpcs.join(","));
    expect(env.MAINNET_RPC).toBe(MAINNET_RPC);
    expect(env.ENS).toBe("off");
  });

  test("the words go out once the thank is in Base Sepolia's safe head, two to three minutes behind the latest", () => {
    expect(REVEAL_AFTER).toBe("safe");
    expect(environment(text()).REVEAL_AFTER).toBe("safe");
    expect(configFrom(environment(text())).revealAfter).toBe("safe");
  });

  test("with the model on, MODEL_ID stands beside MODEL: gemma-4-31b-it unless another known model is named", () => {
    expect(ENCLAVE_MODEL_ID).toBe("google/gemma-4-31b-it");
    const env = environment(text({ model: "aci" }));
    expect(Object.keys(env).slice(0, 3)).toEqual(["MOD_MODE", "MODEL", "MODEL_ID"]);
    expect(env.MODEL_ID).toBe("google/gemma-4-31b-it");
    expect(configFrom(env).modelSpec).toBe(MODELS.gemma4_31b);
    expect(configFrom(environment(text({ model: "aci", modelId: "openai/gpt-oss-120b" }))).modelSpec).toBe(MODELS.gptOss120b);
    expect(() => text({ model: "aci", modelId: "google/gemma-4-31B-it" })).toThrow("no spec for the model");
    expect(environment(text()).MODEL_ID).toBeUndefined();
    expect(configFrom(environment(text())).modelSpec).toBe(MODELS.stub);
  });

  test("the same inputs give the same bytes; the freeze and the cap are literals when given", () => {
    expect(text()).toBe(text());
    const env = environment(text({ freezeAt: "1796536800", dailyCapUsd: "2" }));
    expect(env.MOD_FREEZE_AT).toBe("1796536800");
    expect(env.MOD_DAILY_CAP_USD).toBe("2");
  });

  test("the mod reads it as TEE mode on Base Sepolia with no ENS, no spawner and the mainnet RPC", () => {
    const c = configFrom(environment(text()));
    expect(c.mode).toBe("tee");
    expect(c.chain).toEqual({ chainId: 84532, rpcs: CHAIN.rpcs, core: deployed().core as Address, factory: FACTORY, usdc: CHAIN.usdc as Address });
    expect(c.ens).toBeUndefined();
    expect(c.spawner).toBeUndefined();
    expect(c.publicUrl).toBeUndefined();
    expect(c.mainnet).toEqual([MAINNET_RPC]);
    expect(c.relays).toEqual(RELAYS);
  });
});

const nodes: { stop(): void }[] = [];
afterAll(() => nodes.forEach((n) => n.stop()));

describe("a start in TEE mode from the compose's environment", () => {
  test("serves after one block read: no ENS variable, no contract call, no transaction, nothing asked of mainnet", async () => {
    const base = node({ chainId: CHAIN.chainId });
    const mainnet = node({ chainId: 1 });
    nodes.push(base, mainnet);
    const env = {
      ...environment(text()),
      RPCS: `${base.url}/a,${base.url}/b`,
      RELAYS: base.relay,
      MAINNET_RPC: mainnet.url,
      PORT: "0",
      MOD_ID_KEY: generatePrivateKey(),
      ACI_KEY: "",
    };
    expect(Object.keys(env).filter((key) => /ENS|SPAWNER/.test(key))).toEqual(["ENS"]);
    // The container's environment is the compose's and nothing else: the child gets no variable of this shell.
    const child = Bun.spawn([process.execPath, join(REPO, "apps/mod/src/main.ts")], { env, stdout: "pipe", stderr: "pipe" });
    try {
      let out = "";
      const reader = child.stdout.getReader();
      const decoder = new TextDecoder();
      while (!/ I_LISTEN /.test(out)) {
        const { value, done } = await reader.read();
        if (done) break;
        out += decoder.decode(value);
      }
      expect(out).toMatch(/ I_BOOT mode=TEE chain=84532\n/);
      expect(out).toMatch(/ I_LISTEN port=[0-9]+ relays=1\n/);
      expect(out).not.toMatch(/ENS|SPAWN|INSTANCE|E_CONFIG/);
      expect(new Set(base.seen.methods)).toEqual(new Set(["eth_getBlockByNumber"]));
      expect(mainnet.seen.methods).toEqual([]);
    } finally {
      child.kill();
      await child.exited;
    }
  }, 30_000);
});

describe("an award with names off", () => {
  const GIVE = `0x${"cc".repeat(32)}` as Hex;

  test("goes out without a name: no spawner, and the factory's reader is never read", async () => {
    const keys = keysWith(privateKeyToAccount(generatePrivateKey()));
    const card = { giveHash: GIVE, verdict: "checked" } as Card;
    let sends = 0;
    const h = {
      chainId: CHAIN.chainId, handId: 7n, guard: keys.jid.address, terms: { deadline: 10, modThanks: true }, rule: {},
      answers: new Map([[GIVE, { giveHash: GIVE, shakes: [], give: {} }]]),
      engine: { autoAwardOff: () => false }, cards: [card], plain: { cardsHash: `0x${"dd".repeat(32)}` },
      erased: false, nameStands: false, nameTries: 0,
    } as unknown as ServedHand;
    const noName = async () => {
      throw new Error("a name was read");
    };
    const mod = {
      keys,
      served: () => h,
      engine: { awardCard: (cards: Card[]) => cards.find((c) => c.verdict === "checked") },
      allChecked: async () => {},
      chain: { now: async () => ({ block: 1n, timestamp: 100 }), names: noName, keyOf: noName, readerSpawner: noName, relayThank: async () => (sends++, `0x${"ee".repeat(32)}` as Hex) },
      chainTime: 0,
    } as unknown as Mod;

    expect(await ensureName(mod, h)).toBe(false);
    expect(h.nameTries).toBe(0);
    const body = await award(mod, CHAIN.chainId, 7n);
    expect("refused" in body).toBe(false);
    expect("txHash" in body).toBe(true);
    expect(sends).toBe(1);
  });
});
