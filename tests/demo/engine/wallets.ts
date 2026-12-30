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
import { encodeAbiParameters, keccak256, numberToHex, pad, type Address } from "viem";

import { TID } from "../../../apps/web/src/testids";
import { account } from "../../e2e/lib/accounts";
import { FORK_WALLET_NAME, injectForkWallet } from "../../e2e/lib/fork/key-wallet";
import { BURNER_CHAIN_ID, burnerAddresses } from "./burners";
import { BURNER_WALLET_NAME, injectBurner } from "./signer";
import { approveInPrivy, loginEmail, privyAddress, privyWindow, signInPrivy } from "./privy";
import type { Scenario, Token, WalletSpec } from "./scenario";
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

/** The world of the scenario playing now, for what a sign-in learns (one scenario at a time per worker). */
let playing: World | undefined;

/**
 * After a Privy sign-in: a test account's wallet is known now. On a fork, a wallet with no money
 * yet (an account added to the file before its first sign-in) gets what fork.ts gives every
 * test wallet, and its balances are noted from there, so the end checks count from what it had.
 */
async function signedIn(page: Page, n: number): Promise<void> {
  const wallet = await signInPrivy(page, n, logInControl(page));
  const world = playing;
  if (!world) return;
  if (world.target === "fork" && (await world.balance("usd", wallet)) < 100_000_000n) {
    await fundOnFork(world, wallet);
  }
  for (const token of Object.keys(world.tokens) as Token[]) await world.remember(token, wallet);
}

/** 1 000 test USDC and 10 ETH on the fork, the way fork.ts funds test wallets (USDC's balance slot is 9). */
async function fundOnFork(world: World, holder: Address): Promise<void> {
  const call = (method: string, params: unknown[]) =>
    fetch(world.rpcUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }).then((r) => r.json());
  const slot = keccak256(encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [holder, 9n]));
  await call("anvil_setStorageAt", [world.token("usd"), slot, pad(numberToHex(1_000n * 1_000_000n))]);
  await call("anvil_setBalance", [holder, numberToHex(10n ** 19n)]);
}

const privyTest: WalletKind<{ kind: "privy-test"; account: number }> = {
  async prepare(_context, _spec, world) {
    if (!world.stand.privy) throw new Error("this target's build has no Privy: bring a fork up with --privy-port (an origin Privy allows), or use a branch site");
    playing = world;
  },
  choose: (page, spec) => signedIn(page, spec.account),
  entry: (page) => loginEmail(page).or(privyWindow(page).locator("input[type=email]")).first(),
  answer: (page, spec) => signedIn(page, spec.account),
  approve: async (page) => void (await approveInPrivy(page)),
  address: (spec) => privyAddress(spec.account),
};

/** A Farcaster client's own account: the app is already in with it, so nothing is ever chosen. */
const farcaster: WalletKind<Extract<WalletSpec, { kind: "farcaster" }>> = {
  async prepare(_context, spec, world) {
    if (world.target !== "stand") throw new Error("the stand-in Farcaster client signs with the stand's unlocked anvil accounts: the stand only");
    if (spec.ether === "none") await world.empty(account(spec.account).address as Address);
  },
  async choose() {},
  entry: (page) => page.locator('[data-demo="a-farcaster-client-asks-nothing"]'),
  address: (spec) => account(spec.account).address as Address,
};

export const WALLETS = { none, dev, injected, burner, "privy-test": privyTest, farcaster } as const;

/**
 * A scenario's wallet on a target. A scenario says "test account n" (`dev`); each target has its
 * own: the app's dev wallet on the stand, anvil's key n injected on a fork (the public build has no
 * dev wallet), burner n on a branch site. DEMO_WALLETS=burner uses burners on a fork too, to
 * rehearse a site run. Kinds the target cannot have are refused here, before any browser opens.
 */
export function walletOnTarget(spec: WalletSpec, target: "stand" | "fork" | "site"): WalletSpec {
  if (spec.kind === "none") return spec;
  if (spec.kind === "farcaster") {
    if (target !== "stand") throw new Error("the stand-in Farcaster client runs on the stand only");
    return spec;
  }
  if (spec.kind === "privy-test") {
    if (target === "stand") throw new Error("Privy test accounts sign in on a fork with Privy or a branch site, not the stand");
    return spec;
  }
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
