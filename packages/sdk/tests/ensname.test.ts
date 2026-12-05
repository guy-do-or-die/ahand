import { describe, expect, test } from "vitest";
import { createPublicClient, custom, encodeFunctionResult, decodeFunctionData, parseAbi, verifyTypedData, zeroAddress, type PublicClient } from "viem";
import { mainnet } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";

import { checkConsent, consentMessage, consentTypedData, DECOY_NAMES, MAINNET_RPCS, mainnetClient, personChange, personName, readPerson, type ConsentFor, type PersonRecord } from "../src/ensname.js";

const PERSON = privateKeyToAccount(`0x${"11".repeat(32)}`);
const OTHER = privateKeyToAccount(`0x${"22".repeat(32)}`);
const FOR: ConsentFor = { name: "Aidos.eth", chainId: 84532, core: "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251", handId: 7n, signer: "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65" };
const offline = { verifyTypedData: (args: Parameters<typeof verifyTypedData>[0]) => verifyTypedData(args) } as unknown as PublicClient;

describe("the consent", () => {
  test("reads plainly and names the person, the answer's signer and the Hand", () => {
    expect(consentMessage(FOR)).toBe(
      "I am aidos.eth.\nThe answer signed by 0x15d34aaf54267db7d7c367839aaf71a00a2c6a65 speaks for me.\nHand 7 on chain 84532, contract 0x62b211df8cee1b1b30e2bc0e265dd22238c78251.\nIt moves no money and goes only to the mod.",
    );
    expect(consentTypedData(FOR).message).toMatchObject({ name: "aidos.eth", answerSigner: FOR.signer, handId: 7n, chainId: 84532n });
    expect(consentTypedData(FOR).domain).toEqual({ name: "aHand", version: "consent/1" });
  });

  test("counts only for the address that signed it, and only for this answer and this Hand", async () => {
    const sig = await PERSON.signTypedData(consentTypedData(FOR));
    expect(await checkConsent(offline, PERSON.address, sig, FOR)).toBe(true);
    expect(await checkConsent(offline, OTHER.address, sig, FOR)).toBe(false);
    expect(await checkConsent(offline, PERSON.address, sig, { ...FOR, signer: OTHER.address })).toBe(false);
    expect(await checkConsent(offline, PERSON.address, sig, { ...FOR, handId: 8n })).toBe(false);
    expect(await checkConsent(offline, PERSON.address, "0x1234", FOR)).toBe(false);
  });
});

describe("the name", () => {
  test("is normalised and must stand under .eth", () => {
    expect(personName(" Aidos.ETH ")).toEqual({ name: "aidos.eth", secondLevel: "aidos" });
    expect(personName("me.aidos.eth").secondLevel).toBe("aidos");
    expect(() => personName("aidos.com")).toThrow();
    expect(() => personName("eth")).toThrow();
  });

  const raised = { addr: PERSON.address, holder: OTHER.address };
  const now = (change: Partial<PersonRecord> = {}): PersonRecord => ({ name: "aidos.eth", addr: PERSON.address, holder: OTHER.address, expiry: 2_000, block: 1, ...change });
  test.each([
    ["the same address and holder, alive past the deadline", now(), undefined],
    ["an address no longer set", now({ addr: zeroAddress }), "not-resolved"],
    ["another address", now({ addr: OTHER.address }), "addr-changed"],
    ["another holder (the name was sold)", now({ holder: PERSON.address }), "holder-changed"],
    ["a name that runs out before the deadline", now({ expiry: 1_000 }), "expires-before-deadline"],
  ])("a second read with %s", (_what, second, change) => {
    expect(personChange(raised, second, 1_000)).toBe(change);
  });
});

describe("a read on mainnet", () => {
  test("asks for the name among the decoys in one Multicall3 batch, in random order", async () => {
    const MULTICALL = parseAbi(["struct Call3 { address target; bool allowFailure; bytes callData; }", "struct Result { bool success; bytes returnData; }", "function aggregate3(Call3[] calls) payable returns (Result[] returnData)"]);
    const batches: number[] = [];
    const client = createPublicClient({
      chain: mainnet,
      batch: { multicall: { wait: 16, batchSize: 1 << 20 } },
      transport: custom({
        async request({ method, params }: { method: string; params: unknown[] }) {
          // A block after Multicall3 and the Universal Resolver were deployed.
          if (method === "eth_blockNumber") return "0x1900000";
          if (method !== "eth_call") throw new Error(method);
          const { data } = params[0] as { data: `0x${string}` };
          const { args } = decodeFunctionData({ abi: MULTICALL, data });
          batches.push(args[0].length);
          // Every inner call fails: the name reads as unset, which is all this test needs.
          return encodeFunctionResult({ abi: MULTICALL, functionName: "aggregate3", result: args[0].map(() => ({ success: false, returnData: "0x" as const })) });
        },
      }),
    }) as unknown as PublicClient;
    await expect(readPerson(client, "aidos.eth")).rejects.toBeTruthy();
    // 16 names × 5 reads, one batch.
    expect(batches).toEqual([80]);
  });

  test("decoys are names under .eth", () => {
    for (const name of DECOY_NAMES) expect(personName(name).name).toBe(name);
    expect(mainnetClient(MAINNET_RPCS)).toBeTruthy();
  });
});
