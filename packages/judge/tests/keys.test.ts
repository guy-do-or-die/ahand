import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";

import { recoverTypedDataAddress, toBytes, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

import { HELD_TYPES, bodySigner, guardDomain, instanceRecord, keysWith, makeKeys, readInstanceRecord, reportData, signed } from "../src/keys.ts";
import { log, safeValue, setLogSink } from "../src/log.ts";

const jid = privateKeyToAccount(generatePrivateKey());

describe("keys", () => {
  test("J_id comes from the environment, which then no longer holds it", () => {
    const env: Record<string, string | undefined> = { JUDGE_ID_KEY: generatePrivateKey() };
    const keys = makeKeys(env);
    expect(env.JUDGE_ID_KEY).toBeUndefined();
    expect(keys.jid.address).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(() => makeKeys({})).toThrow();
  });

  test("each start draws new K and N", () => {
    const a = keysWith(jid);
    const b = keysWith(jid);
    expect(a.k.address).not.toBe(b.k.address);
    expect(a.n).not.toBe(b.n);
    expect(a.n).toMatch(/^0x[0-9a-f]{64}$/);
  });

  test("report_data = sha256(tag ‖ K ‖ N ‖ J_id) ‖ nonce", () => {
    const keys = keysWith(jid);
    const nonce = `0x${"ab".repeat(32)}` as Hex;
    const rd = reportData(keys.k.address, keys.n, jid.address, nonce);
    const want = createHash("sha256")
      .update(Buffer.concat([Buffer.from("ahand-judge/v1"), toBytes(keys.k.address), toBytes(keys.n), toBytes(jid.address)]))
      .digest();
    expect(Buffer.from(rd.slice(0, 32)).equals(want)).toBe(true);
    expect(Buffer.from(rd.slice(32)).toString("hex")).toBe("ab".repeat(32));
    expect(() => reportData(keys.k.address, keys.n, jid.address, "0x01")).toThrow();
  });

  test("the instance record is K's and reads back", async () => {
    const keys = keysWith(jid);
    const record = await instanceRecord(keys, 123n);
    const read = await readInstanceRecord(record);
    expect(read?.k).toBe(keys.k.address);
    expect(read?.boot).toBe(123n);
    expect(await readInstanceRecord(record.replace("boot=123", "boot=124"))).toBeUndefined();
  });

  test("a signed body recovers to K", async () => {
    const keys = keysWith(jid);
    const s = await signed(keys, { a: 1 });
    expect(s.body).toBe('{"a":1}');
    expect(await bodySigner(s.body, s.sig)).toBe(keys.k.address);
  });

  test("Held is K's EIP-712 in the guard's domain", async () => {
    const keys = keysWith(jid);
    const g = privateKeyToAccount(generatePrivateKey()).address;
    const message = { handId: 7n, giveHash: `0x${"11".repeat(32)}` as Hex, seq: 1n, baseBlock: 99n };
    const sig = await keys.k.signTypedData({ domain: guardDomain(84532, g), types: HELD_TYPES, primaryType: "Held", message });
    expect(await recoverTypedDataAddress({ domain: guardDomain(84532, g), types: HELD_TYPES, primaryType: "Held", message, signature: sig })).toBe(
      keys.k.address,
    );
  });
});

describe("log", () => {
  test("prints codes, numbers and hex; never a word", () => {
    const lines: string[] = [];
    setLogSink((l) => lines.push(l));
    log("I_HELD", { seq: 3, hand: "0x07", word: "barsik", code: "BAD_NONCE", obj: { x: 1 } as unknown as string });
    expect(lines[0]).toContain("seq=3");
    expect(lines[0]).toContain("hand=0x07");
    expect(lines[0]).toContain("code=BAD_NONCE");
    expect(lines[0]).not.toContain("barsik");
    expect(safeValue("Barsik")).toBe("<string>");
  });
});
