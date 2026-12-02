import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  concatHex,
  createWalletClient,
  encodeFunctionData,
  http,
  keccak256,
  parseAbi,
  stringToBytes,
  zeroAddress,
  zeroHash,
  type Abi,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { foundry } from "viem/chains";

import { PRICES } from "../src/app.js";
import {
  Refusal,
  THANK_GAS_PRAGUE,
  TX_GAS_LIMIT,
  calldataGas,
  checkGive,
  costOf,
  digest,
  domain,
  domainSeparator,
  giveHash,
  giverCodeGasOf,
  l1FeeOf,
  newKey,
  routeHash,
  shakesLeft,
  signGiveWithKey,
  signShake,
  thankCalldata,
  toCoreSignature,
  worstThankGas,
  type AccountSetup,
  type Give,
  type Hand,
  type SignedGive,
  type SignedShake,
} from "../src/index.js";
import { ANVIL_KEYS, REPO_ROOT, startChain, type Chain } from "./helpers/anvil.js";

/**
 * A Safe as the giver, on a local chain: the Give is signed by the Safe's owners and answered for
 * by the Safe's own code (ERC-1271), the thank pays the Safe, and the gas and the money of that
 * thank are what the SDK counts before it is sent (`worstThankGas`, `shakesLeft`, `costOf`).
 *
 * The Safe is Safe v1.4.1 itself: its singleton, proxy factory and fallback handler are put at
 * their canonical addresses from the runtime code in safe-v1.4.1.json, and the Safe is made
 * through the factory as a Safe application makes one.
 *
 * Needs `anvil` (Foundry) and `forge build` in ../../contracts; skipped where either is missing.
 */

const out = join(REPO_ROOT, "contracts/out");
const ready = existsSync(join(out, "AHandCore.sol/AHandCore.json")) && existsSync(join(out, "HookToken.sol/HookToken.json"));

const SAFE = JSON.parse(readFileSync(new URL("./safe-v1.4.1.json", import.meta.url), "utf8")) as {
  contracts: Record<"SafeL2" | "SafeProxyFactory" | "CompatibilityFallbackHandler", { address: Address; code: Hex }>;
};
const SINGLETON = SAFE.contracts.SafeL2.address;
const FACTORY = SAFE.contracts.SafeProxyFactory.address;
const HANDLER = SAFE.contracts.CompatibilityFallbackHandler.address;

const safeAbi = parseAbi([
  "function setup(address[] _owners, uint256 _threshold, address to, bytes data, address fallbackHandler, address paymentToken, uint256 payment, address paymentReceiver)",
  "function getOwners() view returns (address[])",
  "function getThreshold() view returns (uint256)",
  "function VERSION() view returns (string)",
]);
const factoryAbi = parseAbi(["function createProxyWithNonce(address _singleton, bytes initializer, uint256 saltNonce) returns (address proxy)"]);
const erc1271Abi = parseAbi(["function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)"]);

function artifact(file: string, name: string): { abi: Abi; bytecode: Hex; deployed: Hex } {
  const json = JSON.parse(readFileSync(join(out, file, `${name}.json`), "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object, deployed: json.deployedBytecode.object };
}

const REWARD = 100_000_000n;
/** A Safe's signature by two owners: their two keys' signatures, 65 bytes each. */
const TWO_OWNERS_SIG_BYTES = 130;

describe.skipIf(!ready)("a Safe as the giver", () => {
  let chain: Chain;
  let raiser: PrivateKeyAccount;
  let raiserWallet: ReturnType<typeof createWalletClient>;
  const Core = ready ? artifact("AHandCore.sol", "AHandCore") : { abi: [] as Abi, bytecode: "0x" as Hex, deployed: "0x" as Hex };
  const Usd = ready ? artifact("MockUSD.sol", "MockUSD") : Core;
  const Hook = ready ? artifact("HookToken.sol", "HookToken") : Core;
  const AccountFactory = ready ? artifact("KeyAccount.sol", "KeyAccountFactory") : Core;
  const burnerCode = ready ? artifact("Core.t.sol", "Burner").deployed : ("0x" as Hex);
  const Meter = ready ? artifact("SdkGas.t.sol", "Meter") : Core;
  const saysYesCode = ready ? artifact("SdkGas.t.sol", "SaysYes").deployed : ("0x" as Hex);
  let usd: Address;
  let hook: Address;

  const read = (address: Address, abi: Abi, functionName: string, args: unknown[] = []) =>
    chain.client.readContract({ address, abi, functionName, args });

  async function mined(hash: Hex) {
    const receipt = await chain.client.waitForTransactionReceipt({ hash, pollingInterval: 50 });
    expect(receipt.status).toBe("success");
    return receipt;
  }

  async function asRaiser(address: Address, abi: Abi, functionName: string, args: unknown[], gas?: bigint) {
    return mined(await raiserWallet.writeContract({ address, abi, functionName, args, account: raiser, chain: foundry, ...(gas ? { gas } : {}) }));
  }

  async function asDeployer(address: Address, abi: Abi, functionName: string, args: unknown[]) {
    return mined(await chain.wallet.writeContract({ address, abi, functionName, args, account: chain.deployer, chain: foundry }));
  }

  async function setCode(address: Address, code: Hex) {
    await chain.client.request({ method: "anvil_setCode" as never, params: [address, code] as never });
  }

  /** A Safe of these owners, made through the factory with the fallback handler that answers ERC-1271. */
  async function makeSafe(owners: Address[], threshold: number, saltNonce: bigint): Promise<Address> {
    const initializer = encodeFunctionData({
      abi: safeAbi,
      functionName: "setup",
      args: [owners, BigInt(threshold), zeroAddress, "0x", HANDLER, zeroAddress, 0n, zeroAddress],
    });
    const { result } = await chain.client.simulateContract({
      address: FACTORY,
      abi: factoryAbi,
      functionName: "createProxyWithNonce",
      args: [SINGLETON, initializer, saltNonce],
      account: chain.deployer,
    });
    await asDeployer(FACTORY, factoryAbi, "createProxyWithNonce", [SINGLETON, initializer, saltNonce]);
    return result;
  }

  /**
   * The Safe's signature of a digest: each owner signs the Safe's own message for it (EIP-712,
   * `SafeMessage(bytes message)` with the digest as the message, in the Safe's domain), and the
   * signatures go one after another in the order of the owners' addresses.
   */
  async function safeSignature(safe: Address, owners: PrivateKeyAccount[], signed: Hex): Promise<Hex> {
    const sorted = [...owners].sort((a, b) => (BigInt(a.address) < BigInt(b.address) ? -1 : 1));
    const parts: Hex[] = [];
    for (const owner of sorted) {
      parts.push(
        await owner.signTypedData({
          domain: { chainId: foundry.id, verifyingContract: safe },
          types: { SafeMessage: [{ name: "message", type: "bytes" }] },
          primaryType: "SafeMessage",
          message: { message: signed },
        }),
      );
    }
    return concatHex(parts);
  }

  /** What the code at the signer's address says about a signature, asked on the chain as an application asks it. */
  async function askSignerCode(signer: Address, hash: Hex, signature: Hex): Promise<boolean> {
    const answer = await chain.client
      .readContract({ address: signer, abi: erc1271Abi, functionName: "isValidSignature", args: [hash, signature] })
      .catch(() => undefined);
    return answer === "0x1626ba7e";
  }

  /** What checking the giver's signature takes beyond a key's, measured by the SDK as the application measures it. */
  const codeGas = (hand: Hand, signedGive: SignedGive, setup?: AccountSetup) =>
    giverCodeGasOf(chain.client, domain(foundry.id, chain.core), hand, signedGive, setup);

  async function readHand(handId: bigint): Promise<Hand> {
    const onChain = (await read(chain.core, Core.abi, "hands", [handId])) as readonly [Address, number, number, number, Address, number, number, bigint, Address, Hex];
    return { handId, raiser: onChain[0], token: onChain[4], payoutGasK: onChain[5], minClaimBps: onChain[6], rootKey: onChain[8], dataHash: onChain[9] };
  }

  /**
   * A Hand in `token`, passed on by one Shake for each payee, each keeping 1 % for its payee, and
   * the route's last key, whose signature the Give needs besides the giver's.
   */
  async function route(token: Address, payoutGasK: number, payees: Address[]) {
    const keys = Array.from({ length: payees.length + 1 }, () => newKey());
    const { timestamp } = await chain.client.getBlock();
    await asRaiser(chain.core, Core.abi, "raise", [token, REWARD, Number(timestamp) + 86_400, keys[0]!.address, payoutGasK, 0, zeroHash]);
    const hand = await readHand((await read(chain.core, Core.abi, "handsCount")) as bigint);
    const on = domain(foundry.id, chain.core);
    const signedShakes: SignedShake[] = [];
    for (const [position, payee] of payees.entries()) {
      const shake = {
        nextKey: keys[position + 1]!.address,
        payee,
        claimBps: 10_000 - 100 * position,
        nextClaimBps: 9_900 - 100 * position,
        dataHash: zeroHash,
      };
      signedShakes.push({ shake, keySig: await signShake(keys[position]!.privateKey, on, hand, shake) });
    }
    return {
      hand,
      signedShakes,
      keys: keys.map(({ privateKey }) => privateKey),
      lastKey: keys[payees.length]!.privateKey,
      claimBps: 10_000 - 100 * payees.length,
    };
  }

  /** The Give of the route by `signer`, signed by the route's last key and by `giverSig` of its digest. */
  async function giveBy(r: Omit<Awaited<ReturnType<typeof route>>, "keys">, signer: Address, giverSig: (signed: Hex) => Promise<Hex>, giverPayee: Address = signer) {
    const on = domain(foundry.id, chain.core);
    const give: Give = {
      signer,
      payee: giverPayee,
      claimBps: r.claimBps,
      routeHash: routeHash(r.hand, r.signedShakes.map(({ shake }) => shake)),
      dataHash: keccak256(stringToBytes("the answer, salted")),
    };
    const signed = digest(domainSeparator(on), giveHash(r.hand, give));
    const signedGive: SignedGive = { give, keySig: await signGiveWithKey(r.lastKey, on, r.hand, give), giverSig: await giverSig(signed) };
    return { signedGive, signed };
  }

  /** A key's signature of a digest, in Core's form. */
  const keySigns = (key: Hex) => async (signed: Hex) => toCoreSignature(await privateKeyToAccount(key).sign({ hash: signed }));

  /** The Give of the route, signed by its last key and by the Safe's owners. */
  async function safeGive(r: Omit<Awaited<ReturnType<typeof route>>, "keys">, safe: Address, owners: PrivateKeyAccount[]) {
    return giveBy(r, safe, (signed) => safeSignature(safe, owners, signed));
  }

  /** Sends the thank with the worst gas the SDK counts for this Safe, and returns that count and the receipt. */
  async function thankWithWorstGas(r: Omit<Awaited<ReturnType<typeof route>>, "keys">, signedGive: SignedGive, giverCodeGas: number) {
    const worst = worstThankGas(r.hand, r.signedShakes, signedGive, { giverCodeGas });
    const receipt = await asRaiser(chain.core, Core.abi, "thank", [r.hand.handId, r.signedShakes, signedGive, zeroHash], BigInt(worst.gasLimit));
    return { worst, receipt, used: Number(receipt.gasUsed) };
  }

  /**
   * The least gas limit with which this thank goes through and hands the Give's payee, code that
   * notes the gas it is handed, as much as a thank with gas to spare: found by halving, each try
   * sent for real on a state put back afterwards. The route's payees burn their limits.
   */
  async function leastGas(r: Omit<Awaited<ReturnType<typeof route>>, "keys">, signedGive: SignedGive, meter: Address, below: number) {
    const data = thankCalldata(r.hand.handId, r.signedShakes, signedGive);
    const send = async (gas: bigint) => {
      const snapshot = await chain.client.request({ method: "evm_snapshot" as never });
      try {
        const hash = await raiserWallet.sendTransaction({ to: chain.core, data, gas, account: raiser, chain: foundry });
        const receipt = await chain.client.waitForTransactionReceipt({ hash, pollingInterval: 20 });
        return { ok: receipt.status === "success", handed: (await read(meter, Meter.abi, "handed")) as bigint };
      } finally {
        await chain.client.request({ method: "evm_revert" as never, params: [snapshot] as never });
      }
    };
    const whole = await send(BigInt(TX_GAS_LIMIT));
    expect(whole.ok).toBe(true);
    let enough = BigInt(2 * below);
    let short = 21_000n;
    while (enough - short > 1n) {
      const gas = (enough + short) / 2n;
      const tried = await send(gas);
      if (tried.ok && tried.handed === whole.handed) enough = gas;
      else short = gas;
    }
    return Number(enough);
  }

  const balanceOf = (token: Address, who: Address) => read(token, Usd.abi, "balanceOf", [who]) as Promise<bigint>;
  const pendingOf = (token: Address, payee: Address) => read(chain.core, Core.abi, "pending", [token, payee]) as Promise<bigint>;
  const payee = (name: string) => privateKeyToAccount(keccak256(stringToBytes(`safe giver payee ${name}`))).address;

  let owners: PrivateKeyAccount[];
  let safe: Address;

  beforeAll(async () => {
    chain = await startChain();
    raiser = privateKeyToAccount(ANVIL_KEYS[1]!);
    raiserWallet = createWalletClient({ account: raiser, chain: foundry, transport: http(chain.rpc) });
    usd = chain.tokens.find(({ kind }) => kind === "usd")!.address;
    await asRaiser(usd, Usd.abi, "approve", [chain.core, 2n ** 255n]);

    for (const { address, code } of Object.values(SAFE.contracts)) await setCode(address, code);

    hook = (await mined(await chain.wallet.deployContract({ abi: Hook.abi, bytecode: Hook.bytecode, account: chain.deployer, chain: foundry }))).contractAddress!;
    await asDeployer(hook, Hook.abi, "mint", [raiser.address, 100n * REWARD]);
    await asRaiser(hook, Hook.abi, "approve", [chain.core, 2n ** 255n]);

    // A Safe of three owners, two of whom must sign.
    owners = [0, 1, 2].map(() => privateKeyToAccount(newKey().privateKey));
    safe = await makeSafe(
      owners.map(({ address }) => address),
      2,
      1n,
    );
  }, 60_000);

  afterAll(async () => {
    await chain?.stop();
  });

  it("is a real Safe v1.4.1, made through its factory", async () => {
    expect(await read(safe, safeAbi, "VERSION")).toBe("1.4.1");
    expect(await read(safe, safeAbi, "getThreshold")).toBe(2n);
    expect(((await read(safe, safeAbi, "getOwners")) as Address[]).length).toBe(3);
  });

  it("signs a Give with two of its owners: Core and the SDK accept it, one owner's alone they refuse", async () => {
    const r = await route(usd, 200, [payee("a")]);
    const { signedGive, signed } = await safeGive(r, safe, owners.slice(0, 2));
    expect(signedGive.giverSig.length).toBe(2 + 2 * TWO_OWNERS_SIG_BYTES);

    const on = domain(foundry.id, chain.core);
    const hash = await checkGive(on, r.hand, r.signedShakes, signedGive, askSignerCode);
    expect(await read(chain.core, Core.abi, "checkGive", [r.hand.handId, r.signedShakes, signedGive])).toBe(hash);

    // One owner of the two the Safe needs: its code refuses, and so do the SDK and Core.
    const alone: SignedGive = { ...signedGive, giverSig: await safeSignature(safe, owners.slice(0, 1), signed) };
    await expect(checkGive(on, r.hand, r.signedShakes, alone, askSignerCode)).rejects.toEqual(new Refusal("InvalidGiverSig"));
    await expect(read(chain.core, Core.abi, "checkGive", [r.hand.handId, r.signedShakes, alone])).rejects.toThrow();
  }, 60_000);

  it("is measured as Core asks: nothing for a key or a delegated key, the code's check for an account, set up or not yet", async () => {
    const r = await route(usd, 200, []);

    // A key: Core takes its signature, and no code is asked.
    const key = newKey();
    const byKey = await giveBy(r, key.address, keySigns(key.privateKey));
    expect(await codeGas(r.hand, byKey.signedGive)).toBe(0);

    // A key with an EIP-7702 delegation that signed itself: Core still takes the key.
    const delegated = newKey();
    await setCode(delegated.address, `0xef0100${SINGLETON.slice(2)}`);
    const byDelegated = await giveBy(r, delegated.address, keySigns(delegated.privateKey));
    expect(await read(chain.core, Core.abi, "checkGive", [r.hand.handId, [], byDelegated.signedGive])).toBe(giveHash(r.hand, byDelegated.signedGive.give));
    expect(await codeGas(r.hand, byDelegated.signedGive)).toBe(0);

    // An account of the test factory, not set up yet: asked through the forwarder after its setup,
    // and the same, within the estimate's own play, once it is set up.
    expect(chain.accountFactory).not.toBeNull();
    expect(chain.forwarder).not.toBeNull();
    const factory = chain.accountFactory!;
    const accountOwner = newKey();
    const salt = keccak256(stringToBytes("safe giver account"));
    const account = (await read(factory, AccountFactory.abi, "getAddress", [accountOwner.address, salt])) as Address;
    const byAccount = await giveBy(r, account, keySigns(accountOwner.privateKey));
    const setup: AccountSetup = {
      forwarder: chain.forwarder!,
      factory,
      factoryData: encodeFunctionData({ abi: AccountFactory.abi, functionName: "createAccount", args: [accountOwner.address, salt] }),
    };
    const beforeSetup = await codeGas(r.hand, byAccount.signedGive, setup);
    await asDeployer(factory, AccountFactory.abi, "createAccount", [accountOwner.address, salt]);
    const afterSetup = await codeGas(r.hand, byAccount.signedGive);
    expect(beforeSetup).toBeGreaterThan(0);
    expect(afterSetup).toBeGreaterThan(0);
    expect(Math.abs(beforeSetup - afterSetup)).toBeLessThan(5_000);

    // The Safe: its code's check, a few thousand gas above what it adds inside the thank.
    const bySafe = await safeGive(r, safe, owners.slice(0, 2));
    expect(await codeGas(r.hand, bySafe.signedGive)).toBeGreaterThan(30_000);
  }, 60_000);

  it("is paid by the thank what the route leaves it, sent with the worst gas the SDK counts", async () => {
    const shaker = payee("first");
    const r = await route(usd, 200, [shaker]);
    const { signedGive } = await safeGive(r, safe, owners.slice(1, 3));
    const giverCodeGas = await codeGas(r.hand, signedGive);
    const before = await balanceOf(usd, safe);

    const { worst, used, receipt } = await thankWithWorstGas(r, signedGive, giverCodeGas);
    expect(worst.fits).toBe(true);
    expect(used).toBeLessThanOrEqual(worst.gasLimit);

    // The shaker keeps 1 %, the Safe gets the rest at once, and nothing is left pending.
    expect(await balanceOf(usd, shaker)).toBe(REWARD / 100n);
    expect((await balanceOf(usd, safe)) - before).toBe((REWARD * BigInt(r.claimBps)) / 10_000n);
    expect(await pendingOf(usd, safe)).toBe(0n);

    // In money: what the thank cost at its own gas price is never more than the worst count at that price,
    // and the snapshot's price of the worst count is never below the price of what was used.
    const paid = receipt.gasUsed * receipt.effectiveGasPrice;
    expect(paid).toBeLessThanOrEqual(BigInt(worst.gasLimit) * receipt.effectiveGasPrice);
    const counted = costOf(BigInt(worst.gasLimit), PRICES);
    const spent = costOf(receipt.gasUsed, PRICES);
    expect(Number(spent.base.eth)).toBeLessThanOrEqual(Number(counted.base.eth));
    expect(Number(spent.ethereum.eth)).toBeLessThanOrEqual(Number(counted.ethereum.eth));
    // The local chain has no L1 data fee: the SDK adds none, as on Ethereum.
    expect(await l1FeeOf(chain.client, "0x02")).toBeUndefined();
  }, 60_000);

  it("is counted to the gas, but for what the count adds on purpose and the measure of the Safe's code", async () => {
    // A limit of one thousand gas: no payout can start, each uses its limit to the last gas and stays pending.
    const payees = ["one", "two", "three"].map(payee);
    const r = await route(usd, 1, payees);
    const { signedGive } = await safeGive(r, safe, [owners[0]!, owners[2]!]);
    const giverCodeGas = await codeGas(r.hand, signedGive);
    const { worst, used } = await thankWithWorstGas(r, signedGive, giverCodeGas);

    // What the count adds on purpose: 16 gas per payout (the 64/63 of the limit), 17 100 for the
    // first thank on a Core, which this is not, and 580 for a giver's account with an EIP-7702 delegation.
    const onPurpose = 4 * 16 + 17_100 + 580;
    const left = worst.gasLimit - used - onPurpose;
    expect(left).toBeGreaterThanOrEqual(0);
    // The rest is how far the application's measure of the Safe's check is above what the check
    // adds inside the thank: the estimate is the limit `isValidSignature` needs, not what it uses
    // (each call inside it keeps 1/64 back), Core's copy of the call is counted at one gas a byte,
    // and the 64/63 of it all. For two owners of Safe v1.4.1 about 2 500 gas, all on the side of more.
    expect(left).toBeLessThan(3_500);
    expect(await pendingOf(usd, safe)).toBe((REWARD * BigInt(r.claimBps)) / 10_000n);
  }, 60_000);

  it("is counted never below the least gas its thank needs, and only a few thousand above it", async () => {
    const burners = ["l1", "l2"].map((name) => payee(`least ${name}`));
    for (const burner of burners) {
      await setCode(burner, burnerCode);
      await asDeployer(hook, Hook.abi, "setHooked", [burner, true]);
    }
    const r = await route(hook, 200, burners);
    const meter = payee("least meter");
    await setCode(meter, Meter.deployed);
    await asDeployer(hook, Hook.abi, "setHooked", [meter, true]);

    /** The worst gas the SDK counts for this Give's thank, the least that thank needs, and its calldata. */
    const measure = async (signedGive: SignedGive) => {
      const worst = worstThankGas(r.hand, r.signedShakes, signedGive, { giverCodeGas: await codeGas(r.hand, signedGive) }).gasLimit;
      const least = await leastGas(r, signedGive, meter, worst);
      expect(least).toBeLessThanOrEqual(worst);
      return { above: worst - least, least, calldata: calldataGas(thankCalldata(r.hand.handId, r.signedShakes, signedGive)) };
    };

    // The rules are measured with a giver whose key signs for an account with an EIP-7702
    // delegation: what the count adds above it on purpose (the first thank on a Core, the 64/63
    // of each payout) is the same for every giver, so each giver is held to this one.
    const delegated = newKey();
    await setCode(delegated.address, `0xef0100${SINGLETON.slice(2)}`);
    const byKey = await measure((await giveBy(r, delegated.address, keySigns(delegated.privateKey), meter)).signedGive);

    // Code that only answers yes, to a key's signature: the thank needs less than with the key by
    // the key's check Core skips, as Core's own test measured it.
    const yes = payee("says yes");
    await setCode(yes, saysYesCode);
    const yesKey = newKey();
    const byYes = await measure((await giveBy(r, yes, keySigns(yesKey.privateKey), meter)).signedGive);
    const skipped = byKey.least - byKey.calldata - (byYes.least - byYes.calldata);
    expect(skipped).toBeGreaterThanOrEqual(THANK_GAS_PRAGUE.keyCheck);
    expect(skipped - THANK_GAS_PRAGUE.keyCheck).toBeLessThan(100);
    expect(byYes.above).toBeGreaterThanOrEqual(byKey.above);

    // Safes of three owners, one, two or all three of whom must sign.
    const oneOfThree = await makeSafe(owners.map(({ address }) => address), 1, 11n);
    const allThree = await makeSafe(owners.map(({ address }) => address), 3, 13n);
    for (const [account, signers] of [
      [oneOfThree, owners.slice(0, 1)],
      [safe, owners.slice(0, 2)],
      [allThree, owners],
    ] as const) {
      const bySafe = await measure((await giveBy(r, account, (signed) => safeSignature(account, [...signers], signed), meter)).signedGive);
      expect(bySafe.above).toBeGreaterThanOrEqual(byKey.above);
      // What stays above, about 900 gas more for each owner who signs: the estimate is the limit
      // the Safe's check needs, not what it uses (each call inside it keeps 1/64 back), Core's copy
      // of the call is counted at one gas a byte, and the 64/63 of it all.
      expect(bySafe.above - byKey.above).toBeLessThan(1_300 + 1_000 * signers.length);
    }

    // A Safe of forty owners, all of whom sign: 2 600 bytes of signature, whose copy into Core's memory is paid.
    const forty = Array.from({ length: 40 }, () => privateKeyToAccount(newKey().privateKey));
    const fortyOfForty = await makeSafe(forty.map(({ address }) => address), 40, 40n);
    const byForty = await measure((await giveBy(r, fortyOfForty, (signed) => safeSignature(fortyOfForty, forty, signed), meter)).signedGive);
    expect(byForty.above).toBeGreaterThanOrEqual(byKey.above);
  }, 300_000);

  it("is thanked with the worst gas when every shaker's payee burns its limit, and is paid itself", async () => {
    const burners = ["b1", "b2", "b3", "b4"].map(payee);
    for (const burner of burners) {
      await setCode(burner, burnerCode);
      await asDeployer(hook, Hook.abi, "setHooked", [burner, true]);
    }
    const r = await route(hook, 200, burners);
    const { signedGive } = await safeGive(r, safe, owners.slice(0, 2));
    const giverCodeGas = await codeGas(r.hand, signedGive);
    const before = await balanceOf(hook, safe);
    const { worst, used } = await thankWithWorstGas(r, signedGive, giverCodeGas);

    expect(used).toBeLessThanOrEqual(worst.gasLimit);
    for (const burner of burners) expect(await pendingOf(hook, burner)).toBe(REWARD / 100n);
    // The Safe is paid at once: its payout calls no code of its own, and uses its limit's worth less.
    expect((await balanceOf(hook, safe)) - before).toBe((REWARD * BigInt(r.claimBps)) / 10_000n);
    const unusedByTheSafe = Math.ceil((200_000 * 64) / 63);
    expect(used).toBeGreaterThan((worst.gasLimit - unusedByTheSafe) * 0.94);
  }, 60_000);

  it("is told how many more Shakes its route can take, and never more than one transaction carries", async () => {
    // The Safe's check, measured once on a Give of the empty route: its gas does not depend on what is signed.
    const empty = await route(hook, 200, []);
    const giverCodeGas = await codeGas(empty.hand, (await safeGive(empty, safe, owners.slice(0, 2))).signedGive);
    const most = shakesLeft(empty.hand, [], { giverCodeGas, giverSigBytes: TWO_OWNERS_SIG_BYTES });
    expect(most).toBeGreaterThan(50);

    // Payees that burn all they are handed, each paid for the first time, so each payout is at its worst.
    const burnersFor = async (prefix: string, count: number) => {
      const burners = Array.from({ length: count }, (_, n) => payee(`${prefix} ${n}`));
      for (const burner of burners) {
        await setCode(burner, burnerCode);
        await asDeployer(hook, Hook.abi, "setHooked", [burner, true]);
      }
      return burners;
    };

    // As many Shakes as it says: the thank fits, goes through with the worst gas, and every payout gets its whole limit.
    const r = await route(hook, 200, await burnersFor("long", most));
    expect(shakesLeft(r.hand, r.signedShakes, { giverCodeGas, giverSigBytes: TWO_OWNERS_SIG_BYTES })).toBe(0);
    const give = await safeGive(r, safe, owners.slice(0, 2));
    const { worst, used } = await thankWithWorstGas(r, give.signedGive, await codeGas(r.hand, give.signedGive));
    expect(worst.fits).toBe(true);
    // anvil does not refuse a transaction above the limit of EIP-7825, so the count is held to it here.
    expect(worst.gasLimit).toBeLessThanOrEqual(TX_GAS_LIMIT);
    expect(used).toBeLessThanOrEqual(worst.gasLimit);
    expect(used).toBeGreaterThan(worst.gasLimit * 0.94);
    for (const burner of r.signedShakes.map(({ shake }) => shake.payee)) expect(await pendingOf(hook, burner)).toBe(REWARD / 100n);

    // The count prices every byte at its highest, so it may stop one Shake short of the edge, never
    // past it: one Shake more may still fit (and then goes through), two more never do.
    const longer = await route(hook, 200, await burnersFor("longer", most + 2));
    const prefix = (count: number) => ({
      hand: longer.hand,
      signedShakes: longer.signedShakes.slice(0, count),
      lastKey: longer.keys[count]!,
      claimBps: 10_000 - 100 * count,
    });
    const twoMore = await safeGive(prefix(most + 2), safe, owners.slice(0, 2));
    expect(worstThankGas(longer.hand, longer.signedShakes, twoMore.signedGive, { giverCodeGas }).fits).toBe(false);
    const oneMore = prefix(most + 1);
    const oneMoreGive = await safeGive(oneMore, safe, owners.slice(0, 2));
    const counted = worstThankGas(oneMore.hand, oneMore.signedShakes, oneMoreGive.signedGive, { giverCodeGas });
    if (counted.fits) {
      const edge = await thankWithWorstGas(oneMore, oneMoreGive.signedGive, giverCodeGas);
      expect(edge.used).toBeLessThanOrEqual(edge.worst.gasLimit);
      expect(edge.worst.gasLimit).toBeLessThanOrEqual(TX_GAS_LIMIT);
    }
  }, 180_000);
});
