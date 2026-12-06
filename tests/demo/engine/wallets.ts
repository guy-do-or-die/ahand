/**
 * Wallet kinds: how a persona's browser context gets a wallet and how the persona answers the
 * app's connect sheet. One entry per kind in WALLETS; a new kind (a smart account, say) is one
 * more entry and nothing else changes.
 *
 * Keys never enter a page. The dev wallet signs with anvil's public keys inside local builds
 * only (apps/web/src/wallet/dev.ts refuses any chain but 31337); the injected wallet forwards
 * every request to this test process, which signs (tests/e2e/lib/fork/key-wallet.ts, which itself
 * refuses any RPC not on this machine).
 */
import type { BrowserContext, Locator, Page } from "@playwright/test";
import { encodeFunctionData, numberToHex, type Address } from "viem";

import { TID } from "../../../apps/web/src/testids";
import { account } from "../../e2e/lib/accounts";
import { FORK_WALLET_NAME, injectForkWallet } from "../../e2e/lib/fork/key-wallet";
import { BURNER_CHAIN_ID, burnerAddresses } from "./burners";
import { BURNER_WALLET_NAME, injectBurner } from "./signer";
import { approveInPrivy, loginEmail, privyAddress, privyWindow, signInPrivy } from "./privy";
import type { Scenario, WalletSpec } from "./scenario";
import type { World } from "./world";

export interface WalletKind<S extends WalletSpec = WalletSpec> {
  /** Before the persona's first page: inject a provider, if this kind needs one. */
  prepare(context: BrowserContext, spec: S, world: World): Promise<void>;
  /** Opens the connect sheet if it is closed and chooses this persona's wallet in it. */
  choose(page: Page, spec: S): Promise<void>;
  /** This wallet's entry in the open connect sheet, for code that waits on several prompts at once. */
  entry(page: Page, spec: S): Locator;
  /** The address this wallet answers for, or null when it has none. */
  address(spec: S): Address | null;
  /** After a press that signs: answers the wallet's own confirmation window, if this kind shows one. */
  approve?(page: Page, spec: S): Promise<void>;
  /** How this kind answers a prompt that `entry` found, when a press on the entry is not enough. */
  answer?(page: Page, spec: S): Promise<void>;
}

const none: WalletKind<{ kind: "none" }> = {
  async prepare() {},
  async choose() {
    throw new Error("this persona has no wallet: give it one in the scenario, or let it act without one");
  },
  entry(page) {
    return page.getByTestId("no-wallet-has-no-entry");
  },
  address: () => null,
};

const dev: WalletKind<{ kind: "dev"; account: 1 | 2 | 3 | 4 | 5 | "not-set-up" }> = {
  async prepare(_context, _spec, world) {
    if (world.target !== "stand") throw new Error("the dev wallet exists in local builds only: use an injected wallet on a fork or a branch site");
  },
  choose: (page, spec) => chooseIn(page, page.getByTestId(`${TID.wallet.devAccount}-${spec.account}`)),
  entry: (page, spec) => page.getByTestId(`${TID.wallet.devAccount}-${spec.account}`),
  address: (spec) => (spec.account === "not-set-up" ? null : (account(spec.account).address as Address)),
};

/**
 * Presses a wallet's entry in the way in, opening it first when it is closed: by the screen's own
 * "Log in" where it has one, by the header's where it has none. A sheet that is still opening
 * shows none of them for a moment, so this waits for whichever comes (the race
 * tests/e2e/lib/feat-raise notes). Entered from the header, the app brings the person's sheet up,
 * and this closes it again, as tests/e2e/lib/accounts.ts does.
 */
async function chooseIn(page: Page, entry: Locator): Promise<void> {
  const own = page.getByTestId(TID.wallet.connect).first();
  const header = page.getByTestId(TID.shell.logIn);
  await entry.or(own).or(header).first().waitFor({ timeout: 15_000 });
  if (await entry.isVisible()) return entry.click();
  if (await own.isVisible()) {
    await own.click();
    return entry.click();
  }
  await header.click();
  await entry.click();
  const sheet = page.getByTestId(TID.shell.person);
  // By its class, not its name: the page may be in either language.
  if (await sheet.waitFor({ timeout: 5_000 }).then(() => true, () => false)) {
    await page.locator("dialog[open] .ah-sheet__close").click();
    await sheet.waitFor({ state: "hidden" });
  }
}

/** The kit's connect option of a wallet the browser announced by name (EIP-6963). */
const chooseAnnounced = (page: Page, name: string) => chooseIn(page, page.getByTestId(TID.kit.connectOption).filter({ hasText: name }));

const burner: WalletKind<{ kind: "burner"; index: number }> = {
  async prepare(context, spec, world) {
    if (world.chainId !== BURNER_CHAIN_ID) throw new Error(`burners are for Base Sepolia (a fork of it, or a branch site), not chain ${world.chainId}`);
    await injectBurner(context, world.rpcUrl, spec.index);
  },
  choose: (page) => chooseAnnounced(page, BURNER_WALLET_NAME),
  entry: (page) => page.getByTestId(TID.kit.connectOption).filter({ hasText: BURNER_WALLET_NAME }),
  address: (spec) => burnerAddresses()[spec.index - 1] ?? null,
};

const injected: WalletKind<{ kind: "injected"; account: number }> = {
  async prepare(context, spec, world) {
    await injectForkWallet(context, world.rpcUrl, world.chainId, account(spec.account).privateKey);
  },
  choose: (page) => chooseAnnounced(page, FORK_WALLET_NAME),
  entry: (page) => page.getByTestId(TID.kit.connectOption).filter({ hasText: FORK_WALLET_NAME }),
  address: (spec) => account(spec.account).address as Address,
};

/** The app's own control that opens Privy's window: the screen's "Log in", or the header's where the screen has none. */
function logInControl(page: Page): Locator {
  return page.getByTestId(TID.wallet.connect).or(page.getByTestId(TID.shell.logIn)).first();
}

/** One JSON-RPC call to the target's chain. */
async function rpcCall(url: string, method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const body = (await response.json()) as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(`${method}: ${body.error.message}`);
  return body.result;
}

/**
 * On the stand, a Privy test account's wallet gets what anvil's accounts 1 to 5 got at the deploy:
 * gas, and 1 000 test dollars minted by anvil's unlocked account 0 (a fork funds it when it comes up).
 */
async function fundOnStand(world: World, wallet: Address): Promise<void> {
  const usd = world.tokens.usd;
  if (!usd) return;
  await rpcCall(world.rpcUrl, "anvil_setBalance", [wallet, numberToHex(10n ** 19n)]);
  const data = encodeFunctionData({ abi: [{ type: "function", name: "mint", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [] }], functionName: "mint", args: [wallet, 1_000n * 10n ** 6n] });
  const tx = await rpcCall(world.rpcUrl, "eth_sendTransaction", [{ from: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", to: usd, data }]);
  for (let i = 0; i < 40 && (await rpcCall(world.rpcUrl, "eth_getTransactionReceipt", [tx])) === null; i++) await new Promise((done) => setTimeout(done, 250));
}

const privyTest: WalletKind<{ kind: "privy-test"; account: number }> = {
  async prepare(_context, spec, world) {
    if (!world.stand.privy) throw new Error("this target's build has no Privy: bring a stand up with --privy-port or a fork with --privy-port (an origin Privy allows), or use a branch site");
    const wallet = privyAddress(spec.account);
    if (world.target === "stand" && wallet) await fundOnStand(world, wallet);
  },
  async choose(page, spec) {
    await signInPrivy(page, spec.account, logInControl(page));
    // Entered from the header, the app brings the person's sheet up: closed again, as chooseIn does.
    const sheet = page.getByTestId(TID.shell.person);
    if (await sheet.waitFor({ timeout: 4_000 }).then(() => true, () => false)) {
      await page.locator("dialog[open] .ah-sheet__close").click();
      await sheet.waitFor({ state: "hidden" });
    }
  },
  entry: (page) => loginEmail(page).or(privyWindow(page).locator("input[type=email]")).first(),
  answer: (page, spec) => signInPrivy(page, spec.account, logInControl(page)),
  approve: async (page) => void (await approveInPrivy(page)),
  address: (spec) => privyAddress(spec.account),
};

export const WALLETS = { none, dev, injected, burner, "privy-test": privyTest } as const;

/**
 * A scenario's wallet on a target. A scenario says "test account n" (`dev`); each target has its
 * own: the app's dev wallet on the stand, anvil's key n injected on a fork (the public build has no
 * dev wallet), burner n on a branch site. DEMO_WALLETS=burner uses burners on a fork too, to
 * rehearse a site run. Kinds the target cannot have are refused here, before any browser opens.
 */
export function walletOnTarget(spec: WalletSpec, target: "stand" | "fork" | "site"): WalletSpec {
  if (spec.kind === "none") return spec;
  // On the stand only one brought up with --privy-port has Privy; the kind's prepare says so otherwise.
  if (spec.kind === "privy-test") return spec;
  // On a branch site every key is a burner: anvil's public keys never sign on a public network.
  const burners = target === "site" || (target === "fork" && process.env.DEMO_WALLETS === "burner");
  if (spec.kind === "burner") {
    if (target === "stand") throw new Error("burners are for Base Sepolia; the stand is chain 31337");
    return spec;
  }
  if (target === "stand") return spec;
  if (spec.kind === "injected" && !burners) return spec;
  const n = spec.account;
  if (typeof n !== "number" || n < 1 || n > 5) {
    throw new Error(`test account ${String(n)} has no stand-in on ${target}: the dev wallet's "not set up yet" account lives on the stand only`);
  }
  // Account 5's "answers differently each time" is the dev wallet's: elsewhere it is a plain key.
  if (burners) return { kind: "burner", index: n };
  return { kind: "injected", account: n };
}

export function walletOf<S extends WalletSpec>(spec: S): WalletKind<S> {
  return WALLETS[spec.kind] as unknown as WalletKind<S>;
}

/**
 * Why a scenario cannot be played with burners (DEMO_WALLETS=burner on a fork, or a branch site),
 * or undefined when it can. The SDK and seed steps act as anvil's account 1 (craft.ts, seed.ts), so
 * a Hand they raise is not the burner persona's to thank; an injected key outside 1–5 has no burner.
 */
export function burnerUnfit(scenario: Scenario): string | undefined {
  const sdk = scenario.steps.find((step) => step.do === "raise-sdk" || step.do === "shake-sdk" || step.do === "give-sdk" || step.do === "seed");
  if (sdk) return `its "${sdk.do}" step acts as anvil's account 1, not as a burner`;
  const odd = Object.values(scenario.personas).find((p) => p.wallet.kind === "injected" && (p.wallet.account < 1 || p.wallet.account > 5));
  if (odd) return `${odd.name}'s injected key ${odd.wallet.kind === "injected" ? odd.wallet.account : ""} has no burner`;
  return undefined;
}
