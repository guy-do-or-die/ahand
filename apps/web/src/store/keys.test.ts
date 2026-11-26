import "fake-indexeddb/auto";

import { afterEach, describe, expect, test } from "bun:test";
import { getAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import type { TypedOutcome } from "../wallet/useTypedSigner";
import { closeDb, configureDb } from "./db";
import { setWho } from "../wallet/who";
import { forgetAccount, repeatsOnDevice, unlock, unlockRefusedFor, unlockedFor, type KeysTyped } from "./keys";

// anvil's first public test key: never a real key.
const raiser = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const core = getAddress("0x0f0555972388151d2c187f636a0855b6ee9b9685");

let run = 0;
afterEach(() => closeDb());
function fresh(): void {
  configureDb({ name: `ahand-keys-${process.pid}-${++run}` });
}

const answer = (signature: Hex): TypedOutcome => ({ ok: true, signature, kind: "code", wrapped: false });

describe("the keys confirmation's verdict", () => {
  test("a key's own signature that repeats gives the master", async () => {
    fresh();
    const outcome = await unlock(31337, core, raiser.address, async (typed: KeysTyped) => ({ ...answer(await raiser.signTypedData(typed)), kind: "key" }));
    expect(outcome.ok && outcome.unlocked.master).toMatch(/^0x[0-9a-f]{64}$/);
    expect(outcome.ok && outcome.unlocked.repeats).toBe(true);
    expect(outcome.ok && outcome.unlocked.notKey).toBeUndefined();
  });

  test("a signature that repeats but is not a key's: still 'repeats', no master, and notKey says why", async () => {
    fresh();
    // A smart account's fixed answer (a Safe's pre-approved form): the same every time.
    const fixed = `0x${raiser.address.slice(2).toLowerCase().padStart(64, "0")}${"00".repeat(32)}01` as Hex;
    const outcome = await unlock(31337, core, raiser.address, async () => answer(fixed));
    expect(outcome).toEqual({ ok: true, unlocked: { repeats: true, notKey: true } });
    expect(await repeatsOnDevice(raiser.address)).toBe(true);
  });

  test("answers that differ give no master and no notKey", async () => {
    fresh();
    let n = 0;
    const outcome = await unlock(31337, core, raiser.address, async () => answer(`0x${(++n).toString(16).padStart(2, "0").repeat(65)}` as Hex));
    expect(outcome).toEqual({ ok: true, unlocked: { repeats: false } });
  });

  test("any other failure is reported, never turned into a locked copy", async () => {
    fresh();
    const outcome = await unlock(31337, core, raiser.address, async () => answer("0x"));
    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.reason).toBe("failed");
  });

  test("a refused confirmation is remembered until the next one is asked, so the lock is not said to be opening by itself", async () => {
    fresh();
    const chain = 31338; // its own session key: other tests unlock this account on 31337
    expect(unlockRefusedFor(chain, core, raiser.address)).toBe(false);
    const refused = await unlock(chain, core, raiser.address, async () => ({ ok: false, reason: "rejected" }));
    expect(refused).toEqual({ ok: false, reason: "rejected" });
    expect(unlockRefusedFor(chain, core, raiser.address)).toBe(true);
    expect(unlockedFor(chain, core, raiser.address)).toBeUndefined();

    const again = await unlock(chain, core, raiser.address, async (typed: KeysTyped) => ({ ...answer(await raiser.signTypedData(typed)), kind: "key" }));
    expect(again.ok).toBe(true);
    expect(unlockRefusedFor(chain, core, raiser.address)).toBe(false);
  });

  test("when the account leaves, its master leaves this tab with it; another account's stays", async () => {
    fresh();
    const chain = 31339;
    const other = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
    const signAs = (who: typeof raiser) => async (typed: KeysTyped) => ({ ...answer(await who.signTypedData(typed)), kind: "key" as const });
    expect((await unlock(chain, core, raiser.address, signAs(raiser))).ok).toBe(true);
    expect((await unlock(chain, core, other.address, signAs(other))).ok).toBe(true);
    expect(unlockedFor(chain, core, raiser.address)?.master).toBeDefined();

    // Logged in, then logged out: the frame's copy of who is in changes, and the keys go.
    setWho(raiser.address);
    setWho(undefined);
    expect(unlockedFor(chain, core, raiser.address)).toBeUndefined();
    expect(unlockedFor(chain, core, other.address)?.master).toBeDefined();

    forgetAccount(other.address);
    expect(unlockedFor(chain, core, other.address)).toBeUndefined();
  });
});
