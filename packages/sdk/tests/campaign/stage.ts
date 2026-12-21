import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  concatHex,
  encodeAbiParameters,
  encodeDeployData,
  encodeFunctionData,
  getAddress,
  keccak256,
  parseAbi,
  serializeErc6492Signature,
  stringToBytes,
  type Abi,
  type Address,
  type Hex,
  type PublicClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { type AccountSetup, type Call } from "../../src/index.js";
import { REPO_ROOT, startChain, type Chain } from "../helpers/anvil.js";

/**
 * The stage of the campaign (campaign.test.ts): one local chain with Core, Tip and Signals, tokens
 * of every kind the contracts' tests have, and people who sign in every way a giver can. A call is
 * sent at a chosen second from any address, and a refused one gives back the bytes it was refused
 * with. A life starts from the same state each time (`begin`), so it can be played again alone.
 */

/** The first second of every life: fixed, so that expiries and signatures repeat. */
export const FIRST_SECOND = 2_100_000_000;
/** What a block may use: far above one transaction, to see what a thank does with gas to spare. */
export const BLOCK_GAS = 120_000_000;

const ERC20 = parseAbi([
  "function mint(address to, uint256 amount)",
  "function balanceOf(address account) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function setBlocked(address account, bool on)",
  "function setRefuses(address account, bool on)",
  "function setHooked(address account, bool on)",
  "function setFeeOn(bool on)",
]);
export { ERC20 };

export type TokenKind = "plain" | "blocks" | "answers-false" | "calls-payees" | "sender-fee" | "receiver-fee" | "late-sender-fee" | "late-receiver-fee" | "no-code";

export interface Token {
  name: string;
  address: Address;
  kind: TokenKind;
  decimals: number;
}

/** Someone who signs: with a key, through an account's code, or for an account that is not there yet. */
export interface Person {
  name: string;
  address: Address;
  kind: "key" | "delegated" | "account" | "wrapping" | "loud" | "silent" | "undeployed";
  /** The key that signs: the person's own, or its account's owner. */
  key: Hex;
  setup?: AccountSetup;
}

/** Code a payee can have that a token calls when it pays it. */
export interface HookPayee {
  address: Address;
  does: "burns" | "gives-back" | "spends";
}

export interface Sent {
  ok: boolean;
  /** What a refused call was refused with. */
  output: Hex;
  /** Why the machine stopped it, where no revert did. */
  stopped?: string;
  gasUsed: number;
  hash: Hex;
  blockNumber: bigint;
}

interface Artifact {
  abi: Abi;
  bytecode: Hex;
  deployed: Hex;
}

function artifact(file: string, name: string): Artifact {
  const json = JSON.parse(readFileSync(join(REPO_ROOT, "contracts/out", file, `${name}.json`), "utf8"));
  return { abi: json.abi, bytecode: json.bytecode.object, deployed: json.deployedBytecode.object };
}

const named = (name: string): Hex => keccak256(stringToBytes(`aHand campaign: ${name}`));
const addressNamed = (name: string): Address => getAddress(`0x${named(name).slice(26)}`);

const COINBASE_STYLE = parseAbi([
  "function initialize(address owner)",
  "function replaySafeHash(bytes32 hash) view returns (bytes32)",
]);
const FACTORY = parseAbi([
  "function createAccount(address owner, uint256 salt) returns (address)",
  "function getAddress(address owner, uint256 salt) view returns (address)",
]);

export class Stage {
  private snapshot: Hex = "0x";
  private requests = 0;
  tip!: Address;
  signals!: Address;
  owner!: Address;
  tokens: Token[] = [];
  people: Person[] = [];
  hooks: HookPayee[] = [];
  burners: Address[] = [];
  strangers: Address[] = ["one", "two", "three", "four"].map((name) => addressNamed(`stranger ${name}`));
  /** The donees listed at the start, in the order of their numbers; one of them is a person. */
  donees: Address[] = [];

  private constructor(readonly chain: Chain) {}

  get client(): PublicClient {
    return this.chain.client;
  }

  get core(): Address {
    return this.chain.core;
  }

  async rpc<T>(method: string, params: unknown[]): Promise<T> {
    const [answer] = await this.batch<T>([[method, params]]);
    return answer!;
  }

  /** Several requests in one, answered in order. */
  private async batch<T>(requests: readonly (readonly [string, unknown[]])[]): Promise<T[]> {
    const first = this.requests;
    this.requests += requests.length;
    const response = await fetch(this.chain.rpc, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(requests.map(([method, params], at) => ({ jsonrpc: "2.0", id: first + at, method, params }))),
    });
    const answers = (await response.json()) as { id: number; result?: T; error?: { message: string; data?: unknown } }[];
    return answers
      .sort((a, b) => a.id - b.id)
      .map(({ result, error }, at) => {
        if (error) throw Object.assign(new Error(`${requests[at]![0]}: ${error.message}`), { data: error.data });
        return result as T;
      });
  }

  static async open(port?: number): Promise<Stage> {
    const chain = await startChain(port === undefined ? {} : { port });
    const stage = new Stage(chain);
    try {
      await stage.build();
      return stage;
    } catch (error) {
      await chain.stop();
      throw error;
    }
  }

  close(): Promise<void> {
    return this.chain.stop();
  }

  /** A sent transaction is mined at once, but a moment after its hash is given. */
  private async receipt(hash: Hex): Promise<{ status: Hex; gasUsed: Hex; blockNumber: Hex; contractAddress: Address }> {
    for (let left = 2_000; left > 0; --left) {
      const receipt = await this.rpc<{ status: Hex; gasUsed: Hex; blockNumber: Hex; contractAddress: Address } | null>("eth_getTransactionReceipt", [hash]);
      if (receipt) return receipt;
      await new Promise((done) => setTimeout(done, 2));
    }
    throw new Error(`transaction ${hash} was never mined`);
  }

  private async deploy({ abi, bytecode }: Artifact, args: unknown[] = []): Promise<Address> {
    const data = encodeDeployData({ abi, bytecode, args });
    const hash = await this.rpc<Hex>("eth_sendTransaction", [{ from: this.chain.deployer.address, data, gas: "0x1c9c380" }]);
    const receipt = await this.receipt(hash);
    if (receipt.status !== "0x1") throw new Error("a contract of the stage was not deployed");
    return getAddress(receipt.contractAddress);
  }

  private async build(): Promise<void> {
    await this.rpc("anvil_autoImpersonateAccount", [true]);
    await this.rpc("evm_setBlockGasLimit", [`0x${BLOCK_GAS.toString(16)}`]);
    this.owner = this.chain.deployer.address;
    this.tip = await this.deploy(artifact("AHandTip.sol", "AHandTip"), [this.core]);

    const token = async (name: string, kind: TokenKind, file: string, decimals = 6) => {
      this.tokens.push({ name, kind, decimals, address: await this.deploy(artifact(`${file}.sol`, name)) });
    };
    this.tokens.push({ name: "MockUSD", kind: "plain", decimals: 6, address: this.chain.tokens.find(({ kind }) => kind === "usd")!.address });
    this.tokens.push({ name: "BlacklistToken", kind: "blocks", decimals: 6, address: this.chain.tokens.find(({ kind }) => kind === "blacklist")!.address });
    await token("MockDollar18", "plain", "MockDollar18", 18);
    await token("WholeUnitToken", "plain", "MockDollar18", 0);
    await token("HookToken", "calls-payees", "HookToken");
    await token("NoReturnToken", "plain", "NoReturnToken");
    await token("ReturnsFalseToken", "answers-false", "ReturnsFalseToken");
    await token("SenderFeeToken", "sender-fee", "FeeTokens");
    await token("ReceiverFeeToken", "receiver-fee", "FeeTokens");
    await token("LateSenderFeeToken", "late-sender-fee", "FeeTokens");
    await token("LateReceiverFeeToken", "late-receiver-fee", "FeeTokens");
    this.tokens.push({ name: "an address without code", kind: "no-code", decimals: 6, address: addressNamed("no token") });

    // The router, the PoolManager and the pictures are never asked here: nothing in the SDK builds a swap.
    this.signals = await this.deploy(artifact("AHandSignals.sol", "AHandSignals"), [
      this.core, this.owner, this.tokens[0]!.address, addressNamed("router"), addressNamed("pool manager"), addressNamed("meta"),
    ]);

    for (const name of ["ann", "ben", "cat", "dan", "eve"]) {
      this.people.push({ name, kind: "key", key: named(name), address: privateKeyToAccount(named(name)).address });
    }
    const keyAccount = artifact("KeyAccount.sol", "KeyAccount");
    const ownerOf = (name: string) => privateKeyToAccount(named(name)).address;
    const delegate = await this.deploy(keyAccount, [ownerOf("another")]);
    const delegated = ownerOf("fay");
    await this.rpc("anvil_setCode", [delegated, concatHex(["0xef0100", delegate])]);
    this.people.push({ name: "fay", kind: "delegated", key: named("fay"), address: delegated });
    this.people.push({ name: "gus", kind: "account", key: named("gus"), address: await this.deploy(keyAccount, [ownerOf("gus")]) });
    const wrapping = await this.deploy(artifact("Core.wallets.t.sol", "CoinbaseStyleWallet"));
    await this.must(this.owner, { to: wrapping, data: encodeFunctionData({ abi: COINBASE_STYLE, functionName: "initialize", args: [ownerOf("hal")] }) });
    this.people.push({ name: "hal", kind: "wrapping", key: named("hal"), address: wrapping });
    this.people.push({ name: "ida", kind: "loud", key: named("ida"), address: await this.deploy(artifact("Core.t.sol", "HugeAnswerWallet"), [ownerOf("ida")]) });
    this.people.push({ name: "jon", kind: "silent", key: named("jon"), address: await this.deploy(artifact("Core.t.sol", "BurningWallet")) });
    const { accountFactory, forwarder } = this.chain;
    if (!accountFactory || !forwarder) throw new Error("the account factory or the forwarder is not built");
    const later = await this.client.readContract({ address: accountFactory, abi: FACTORY, functionName: "getAddress", args: [ownerOf("kim"), 7n] });
    this.people.push({
      name: "kim",
      kind: "undeployed",
      key: named("kim"),
      address: getAddress(later),
      setup: { forwarder, factory: accountFactory, factoryData: encodeFunctionData({ abi: FACTORY, functionName: "createAccount", args: [ownerOf("kim"), 7n] }) },
    });

    this.hooks = (["burns", "gives-back", "spends"] as const).map((does) => ({ does, address: addressNamed(`payee that ${does}`) }));
    // More of the kind that burns all it is given, each at its own address: what a thank costs at worst.
    this.burners = Array.from({ length: 10 }, (_, at) => addressNamed(`burner ${at}`));
    this.hooks.push(...this.burners.map((address) => ({ does: "burns" as const, address })));
    for (const { does, address } of this.hooks) if (does === "burns") await this.rpc("anvil_setCode", [address, artifact("Core.t.sol", "Burner").deployed]);
    await this.rpc("anvil_setCode", [this.hooks[1]!.address, artifact("Core.t.sol", "GivesBack").deployed]);
    const hooked = this.tokens.find(({ kind }) => kind === "calls-payees")!;
    for (const { address } of this.hooks) await this.must(this.owner, { to: hooked.address, data: encodeFunctionData({ abi: ERC20, functionName: "setHooked", args: [address, true] }) });

    for (const token of this.tokens) {
      if (token.kind === "no-code") continue;
      // Eve has none of any token.
      for (const person of this.people) {
        if (person.name === "eve") continue;
        await this.must(this.owner, { to: token.address, data: encodeFunctionData({ abi: ERC20, functionName: "mint", args: [person.address, 1n << 210n] }) });
      }
    }
    const signals = artifact("AHandSignals.sol", "AHandSignals").abi;
    this.donees = [addressNamed("donee one"), addressNamed("donee two"), this.people[2]!.address, addressNamed("donee gone")];
    for (const donee of this.donees) await this.must(this.owner, { to: this.signals, data: encodeFunctionData({ abi: signals, functionName: "addDonee", args: [donee] }) });
    await this.must(this.owner, { to: this.signals, data: encodeFunctionData({ abi: signals, functionName: "removeDonee", args: [4n] }) });

    await this.rpc("evm_setNextBlockTimestamp", [FIRST_SECOND]);
    await this.rpc("evm_mine", []);
    this.snapshot = await this.rpc<Hex>("evm_snapshot", []);
  }

  /** Back to the start: every life begins from the same state. */
  async begin(): Promise<void> {
    await this.rpc("evm_revert", [this.snapshot]);
    this.snapshot = await this.rpc<Hex>("evm_snapshot", []);
  }

  /** What `run` leaves is undone. */
  async aside<T>(run: () => Promise<T>): Promise<T> {
    const before = await this.rpc<Hex>("evm_snapshot", []);
    try {
      return await run();
    } finally {
      await this.rpc("evm_revert", [before]);
    }
  }

  /** Sends a call from any address, mined alone in a block of the second `at`; without one, of the latest block's. */
  async send(from: Address, call: Call, at?: number, gas = 30_000_000): Promise<Sent> {
    // Any address can be a payee that calls Core itself, so whoever calls has gas money.
    await this.batch([["anvil_setBalance", [from, "0xffffffffffffffffffffffff"]], ...(at === undefined ? [] : [["evm_setNextBlockTimestamp", [at]] as [string, unknown[]]])]);
    const hash = await this.rpc<Hex>("eth_sendTransaction", [{ from, to: call.to, data: call.data, gas: `0x${gas.toString(16)}` }]);
    const receipt = await this.receipt(hash);
    const sent = { hash, gasUsed: Number(receipt.gasUsed), blockNumber: BigInt(receipt.blockNumber) };
    if (receipt.status === "0x1") return { ...sent, ok: true, output: "0x" };
    const trace = await this.rpc<{ output?: Hex; error?: string }>("debug_traceTransaction", [hash, { tracer: "callTracer", tracerConfig: { onlyTopCall: true } }]);
    return { ...sent, ok: false, output: trace.output ?? "0x", stopped: trace.error };
  }

  /** Sends a call that has to go through. */
  async must(from: Address, call: Call, at?: number): Promise<Sent> {
    const sent = await this.send(from, call, at);
    if (!sent.ok) throw new Error(`a call of the stage was refused: ${sent.stopped} ${sent.output}`);
    return sent;
  }

  /** `balanceOf` of many at once; zero for a token without code. */
  async balances(token: Address, who: readonly Address[]): Promise<bigint[]> {
    const calls = who.map((account) => ["eth_call", [{ to: token, data: encodeFunctionData({ abi: ERC20, functionName: "balanceOf", args: [account] }) }, "latest"]] as const);
    return (await this.batch<Hex>(calls.map(([method, params]) => [method, [...params]]))).map((word) => (word === "0x" ? 0n : BigInt(word)));
  }

  /** A person's signature of a digest, in the form its own code takes; wrapped for an account that is not there yet. */
  async sign(person: Person, digest: Hex, { wrap = true }: { wrap?: boolean } = {}): Promise<Hex> {
    const owner = privateKeyToAccount(person.key);
    if (person.kind === "wrapping") {
      const safe = await this.client.readContract({ address: person.address, abi: COINBASE_STYLE, functionName: "replaySafeHash", args: [digest] });
      return encodeAbiParameters(
        [{ type: "tuple", components: [{ type: "uint256" }, { type: "bytes" }] }],
        [[0n, await owner.sign({ hash: safe })]],
      );
    }
    const signature = await owner.sign({ hash: digest });
    if (person.kind !== "undeployed" || !wrap) return signature;
    return serializeErc6492Signature({ address: person.setup!.factory, data: person.setup!.factoryData, signature });
  }

  /** Makes the third hook payee spend `gas` before it takes the money. */
  async spends(gas: number): Promise<void> {
    // floor = gasleft - gas; while (gasleft > floor) {}
    const code = `0x62${gas.toString(16).padStart(6, "0")}5a035b805a1160065700` as Hex;
    await this.rpc("anvil_setCode", [this.hooks[2]!.address, code]);
  }
}
