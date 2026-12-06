/**
 * Line 6 against real ENSv2 contracts: an anvil fork of Ethereum Sepolia (started with
 * --auto-impersonate) where mod.ahand.eth and its AHandSpawner are deployed (periphery
 * DeployModEns, GuardsModEns, ConnectModEns: runs A, B1, B2). The test spawns a fresh Hand name as J_id and reads it the way
 * a helper's app does: the PermissionedResolver answers only resolve(name, data).
 *
 *   SEPOLIA_FORK_RPC=http://127.0.0.1:<port> bunx vitest run tests/ens-fork.test.ts
 *
 * The tree on the fork names Hands of Ethereum Sepolia itself (periphery's ModEns.HANDS_CHAIN_ID),
 * not of the SDK's HANDS_CHAIN_ID (Base Sepolia, where no reader of names stands yet).
 *
 * Skipped without SEPOLIA_FORK_RPC.
 */
import { describe, expect, test } from "vitest";
import { createPublicClient, createWalletClient, http, parseAbi, zeroAddress, zeroHash, type Address, type Hex, type PublicClient } from "viem";
import { sepolia } from "viem/chains";

import { checkSealTarget, readHandName, readModRecords, sepoliaEns, sepoliaReader, type QuoteCheck } from "../src/index.js";
import { describeGuarded, ruleHashOf } from "../src/guard.js";
import { ENS_CHAIN_ID } from "../src/guard-names.js";

const RPC = process.env.SEPOLIA_FORK_RPC;
/** The chain whose Hands the fork's spawner names: the names' own chain. */
const NAMED_CHAIN_ID = ENS_CHAIN_ID;
const SPAWNER_ABI = parseAbi([
  "function mod() view returns (address)",
  "function spawn(uint256 handId, uint64 expiry, address k, bytes32 n, address guard, bytes32 ruleHash, bytes32 compose) returns (address)",
]);

describe.skipIf(!RPC)("line 6 on a Sepolia fork with a spawned name", () => {
  const client = createPublicClient({ chain: sepolia, transport: http(RPC) }) as PublicClient;
  const reader = sepoliaReader([RPC as string]);
  const K: Address = "0x1000000000000000000000000000000000000001";
  const G: Address = "0x6000000000000000000000000000000000000006";
  const N: Hex = `0x${"4e".repeat(32)}`;
  const C: Hex = `0x${"cc".repeat(32)}`;
  const RULE_HASH = ruleHashOf(`0x${"aa".repeat(32)}`, "{}");
  const handId = BigInt(Date.now());

  test("a fresh name reads whole through resolve(), and line 6 passes on it", async () => {
    const records = await readModRecords(reader, NAMED_CHAIN_ID);
    expect(records.spawner && records.core && records.endpoint).toBeTruthy();
    const spawner = records.spawner as Address;
    const jId = await client.readContract({ address: spawner, abi: SPAWNER_ABI, functionName: "mod" });
    await client.request({ method: "anvil_setBalance" as never, params: [jId, "0x8AC7230489E80000"] as never });
    const now = Number((await client.getBlock()).timestamp);
    const expiry = now + 30 * 86400;
    const wallet = createWalletClient({ chain: sepolia, transport: http(RPC), account: jId });
    const hash = await wallet.writeContract({ address: spawner, abi: SPAWNER_ABI, functionName: "spawn", args: [handId, BigInt(expiry), K, N, G, RULE_HASH, C] });
    expect((await client.waitForTransactionReceipt({ hash })).status).toBe("success");

    const name = await readHandName(reader, spawner, NAMED_CHAIN_ID, handId);
    expect(name).toMatchObject({ k: K, guard: G, inbox: N, rule: RULE_HASH, compose: C, expiry, hand: `eip155:${NAMED_CHAIN_ID}:${(records.core as Address).toLowerCase()}/${handId}` });
    expect(name?.resolver).toBe(name?.spawned);
    expect(name?.name).toMatch(new RegExp(`^h${NAMED_CHAIN_ID}-${(records.core as Address).slice(2, 10).toLowerCase()}-${handId}\\.mod\\.ahand\\.eth$`));

    // The whole check, Base mocked to this Hand, the quote a TEE pass with this C, ENS the fork.
    const described = describeGuarded({ title: "q", guard: G, k: K, inbox: N, reveal: N, ruleHash: RULE_HASH, rulePublicText: JSON.stringify({ v: 2, question: "q", checks: [{ id: "c1", text: "Says how to reach her" }], contact: false, slots: [{ id: "h1", label: "The cat?", kind: "name" }], deadline: now + 3600, autoAward: true }), author: K });
    const base = {
      getBlock: async () => ({ number: 1n, timestamp: BigInt(now) }),
      getCode: async () => `0x363d3d373d3d3d363d73${"11".repeat(20)}5af43d82803e903d91602b57fd5bf3`,
      readContract: async ({ functionName }: { functionName: string }) =>
        functionName === "hands" ? [G, expiry, now - 1, 0, records.token, 250, 8000, 5_000_000n, zeroAddress, described.dataHash]
        : functionName === "thanks" ? [zeroHash, zeroHash]
        : functionName === "terms" ? { modKey: K, deadline: now + 3600, modThanks: true, ruleHash: RULE_HASH }
        : functionName === "implementation" ? `0x${"11".repeat(20)}`
        : true,
    } as unknown as PublicClient;
    const quote: QuoteCheck = { state: "pass", k: K, n: N, jId: records.jId as Address, facts: { compose: C } };
    const statusUrls: string[] = [];
    const result = await checkSealTarget({
      opened: { domain: { name: "aHand", version: "core", chainId: NAMED_CHAIN_ID, verifyingContract: records.core as Address }, hand: { handId, raiser: G, token: records.token as Address, rootKey: zeroAddress, payoutGasK: 250, minClaimBps: 8000, dataHash: described.dataHash }, ofHand: { statements: described.publicPart.statements ?? [], texts: described.publicPart.texts ?? [] } },
      base,
      ens: sepoliaEns(reader),
      quote: async () => quote,
      fetch: (async (url: string) => (statusUrls.push(url), new Response("{}", { status: 503 }))) as unknown as typeof fetch,
    });
    expect(result.lines.slice(0, 6).map((l) => `${l.name}:${l.state}:${l.why ?? ""}`)).toEqual(["hand:pass:", "ens:pass:", "quote:pass:", "mod:pass:", "rule:fail:status-signature", "name:pass:"]);
    // Status goes through the name's own endpoint (and fails here only because nothing answers it).
    expect(statusUrls).toEqual([name?.endpoint]);
  }, 120_000);
});
