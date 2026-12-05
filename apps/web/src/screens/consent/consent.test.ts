import { describe, expect, test } from "bun:test";

import { consentLinkOf, pastedConsent, readConsentLink, typedName } from "./consent";

const LINK = { chainId: 84532, core: "0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251" as const, handId: 7n, signer: "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65" as const };

describe("the consent page's link", () => {
  test("carries the Hand and the answer's signer, and reads back the same", () => {
    const url = consentLinkOf("https://am.ahand.in/", LINK);
    expect(url).toBe("https://am.ahand.in/consent#chain=84532&core=0x62b211df8cee1b1b30e2bc0e265dd22238c78251&hand=7&signer=0x15d34aaf54267db7d7c367839aaf71a00a2c6a65");
    expect(readConsentLink(new URL(url).hash)).toEqual(LINK);
  });

  test.each([
    ["no signer", "#chain=84532&core=0x62b211df8cee1b1b30e2bc0e265dd22238c78251&hand=7"],
    ["a hand that is not a number", "#chain=84532&core=0x62b211df8cee1b1b30e2bc0e265dd22238c78251&hand=x&signer=0x15d34aaf54267db7d7c367839aaf71a00a2c6a65"],
    ["a bad core", "#chain=84532&core=0x12&hand=7&signer=0x15d34aaf54267db7d7c367839aaf71a00a2c6a65"],
    ["nothing", ""],
  ])("with %s is refused", (_what, search) => {
    expect(readConsentLink(search)).toBeUndefined();
  });

  test("a typed name is normalised, and only a name under .eth counts", () => {
    expect(typedName(" Alex.ETH ")).toBe("alex.eth");
    expect(typedName("alex")).toBeUndefined();
  });

  test("a pasted signature is 65 bytes or more of hex", () => {
    expect(pastedConsent(` 0x${"AB".repeat(65)} `)).toBe(`0x${"ab".repeat(65)}`);
    expect(pastedConsent("0x1234")).toBeUndefined();
    expect(pastedConsent("hello")).toBeUndefined();
  });
});
