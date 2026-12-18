import { plugin } from "bun";
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { LoginAct } from "./LoginWays";
import { PrivyUnavailableError } from "./privy";
import { WALLET_WORDS } from "./words";

const example = readFileSync(join(import.meta.dir, "../config/config.example.json"), "utf8");
plugin({
  name: "ahand-config",
  setup(build) {
    build.module("virtual:ahand-config", () => ({ contents: `export default ${example};`, loader: "js" }));
  },
});
const { problemOf } = await import("./LoginWays");

/** A refusal as Privy 3.52.0 throws it: an Error carrying Privy's own code (`PrivyErrorCode`) and its message. */
function refusal(code: string | undefined, message: string): Error {
  return Object.assign(new Error(message), code ? { privyErrorCode: code } : {});
}

const EVERY_ACT: LoginAct[] = ["send", "code", "social", "passkey", "newPasskey", "farcaster", "app"];

test("a Privy app at its user limit says that no new account can be made, on every way in, and never asks for a new code", () => {
  const capped = [
    // The server's answer: 400 {"error":"User limit reached","code":"max_accounts_reached"}.
    refusal("max_accounts_reached", "User limit reached"),
    // The SDK's own error for the same limit.
    refusal("max_accounts_reached", "This application is in development mode and must be upgraded to production to log in new users."),
    // Sign-ups suspended for the whole Privy account.
    refusal("signup_disabled", "User sign ups are suspended for this account."),
    // Wrapped once more by the app.
    Object.assign(new Error("Privy: login failed"), { cause: refusal("max_accounts_reached", "User limit reached") }),
  ];
  for (const error of capped) for (const act of EVERY_ACT) expect([act, problemOf(error, act)]).toEqual([act, "noNewAccounts"]);
});

test("Privy's limit on requests says to wait, not to get a new code", () => {
  const limited = refusal("too_many_requests", "Too many requests. Please wait to try again.");
  expect(problemOf(limited, "send")).toBe("tooSoon");
  expect(problemOf(limited, "code")).toBe("tooSoon");
  expect(problemOf(limited, "social")).toBe("tooSoon");
});

test("the code step still tells a wrong code from one tried too often", () => {
  expect(problemOf(refusal("invalid_credentials", "Invalid or expired verification code"), "code")).toBe("codeWrong");
  expect(problemOf(refusal("invalid_credentials", "Too many attempts"), "code")).toBe("codeSpent");
  expect(problemOf(new Error("Max attempts reached"), "code")).toBe("codeSpent");
});

test("the limits are said only before the person is in, and Privy out of reach is said on its own", () => {
  expect(problemOf(refusal("max_accounts_reached", "User limit reached"), "code", true)).toBe("failed");
  expect(problemOf(new PrivyUnavailableError("offline", "offline"), "code")).toBeUndefined();
});

test("both limits have a line in each language, and neither sends the person for a new code", () => {
  for (const lang of ["en", "ru"] as const) {
    const ways = WALLET_WORDS[lang].ways;
    for (const line of [ways.noNewAccounts, ways.tooSoon]) {
      expect(line.length).toBeGreaterThan(0);
      expect(line).not.toMatch(/new code|новый код/i);
    }
  }
});
