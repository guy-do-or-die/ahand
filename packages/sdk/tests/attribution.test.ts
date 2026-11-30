import { describe, expect, it } from "vitest";
import { concat, decodeFunctionData, size, zeroAddress, zeroHash, type Hex } from "viem";

import {
  AHAND_BUILDER_CODE,
  CORE_ABI,
  ERC8021_MARKER,
  attributionCodes,
  attributionSuffix,
  codesOf,
  dataSuffix,
  raiseCall,
  refundCall,
} from "../src/index.js";

describe("ERC-8021 attribution", () => {
  it("writes schema 0 byte for byte as Base's docs show it", () => {
    // docs.base.org, Builder Codes: the suffix for "bc_b7k3p9da".
    expect(dataSuffix(["bc_b7k3p9da"])).toBe("0x62635f62376b33703964610b0080218021802180218021802180218021");
    expect(size(dataSuffix([AHAND_BUILDER_CODE]))).toBe(29);
  });

  it("joins several codes with a comma, the length counting the comma", () => {
    const suffix = dataSuffix(["baseapp", AHAND_BUILDER_CODE]);
    expect(size(suffix)).toBe(7 + 1 + 11 + 1 + 1 + 16);
    expect(suffix.endsWith(`13${"00"}${ERC8021_MARKER.slice(2)}`)).toBe(true);
  });

  it("tags with aHand's code by default, adds an application's own before it, and is off with false", () => {
    expect(attributionCodes()).toEqual([AHAND_BUILDER_CODE]);
    expect(attributionCodes({ codes: ["bc_theirs01"] })).toEqual(["bc_theirs01", AHAND_BUILDER_CODE]);
    expect(attributionCodes({ codes: [AHAND_BUILDER_CODE, "bc_theirs01"] })).toEqual(["bc_theirs01", AHAND_BUILDER_CODE]);
    expect(attributionCodes(false)).toEqual([]);
    expect(attributionSuffix(false)).toBeUndefined();
    expect(attributionSuffix()).toBe(dataSuffix([AHAND_BUILDER_CODE]));
  });

  it("refuses what is no code", () => {
    expect(() => dataSuffix([])).toThrow(/at least one/);
    expect(() => dataSuffix(["a,b"])).toThrow(/not a code/);
    expect(() => dataSuffix(["a b"])).toThrow(/not a code/);
    expect(() => dataSuffix([""])).toThrow(/not a code/);
    expect(() => dataSuffix(["é"])).toThrow(/not a code/);
    expect(() => dataSuffix(["x".repeat(256)])).toThrow(/255 bytes/);
  });

  it("reads the codes back from the end of an input, and nothing from an input without them", () => {
    const call = refundCall(zeroAddress, 7n);
    const input = concat([call.data, attributionSuffix({ codes: ["bc_theirs01"] })!]);
    expect(codesOf(input)).toEqual(["bc_theirs01", AHAND_BUILDER_CODE]);
    expect(codesOf(call.data)).toBeUndefined();
    expect(codesOf("0x")).toBeUndefined();
    expect(codesOf(ERC8021_MARKER)).toBeUndefined();
    // A length longer than the input before it, and a schema other than 0.
    expect(codesOf(concat(["0xff", "0x00", ERC8021_MARKER]))).toBeUndefined();
    expect(codesOf(concat(["0x61", "0x01", "0x01", ERC8021_MARKER]))).toBeUndefined();
  });

  it("leaves a call to Core decoding to the same arguments", () => {
    const call = raiseCall(zeroAddress, {
      token: zeroAddress,
      reward: 5n,
      expiry: 1_900_000_000,
      rootKey: zeroAddress,
      payoutGasK: 250,
      minClaimBps: 7000,
      dataHash: zeroHash,
    });
    const tagged = concat([call.data, attributionSuffix()!]) as Hex;
    expect(decodeFunctionData({ abi: CORE_ABI, data: tagged })).toEqual(decodeFunctionData({ abi: CORE_ABI, data: call.data }));
  });
});
