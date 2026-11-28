/**
 * anvil's public test accounts (known to everyone; local chains only), and how a spec picks one
 * in the app's dev wallet. Accounts 1 to 5 hold both test tokens on a stand.
 */
import type { Page } from "@playwright/test";
import type { Address, Hex } from "viem";

export interface TestAccount {
  index: number;
  address: Address;
  privateKey: Hex;
  /** The role this account plays in fixtures and in the dev wallet. */
  role: string;
}

export const ACCOUNTS: readonly TestAccount[] = [
  { index: 0, address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266", privateKey: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80", role: "deployer" },
  { index: 1, address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8", privateKey: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d", role: "the raiser in fixtures" },
  { index: 2, address: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC", privateKey: "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a", role: "a shaker" },
  { index: 3, address: "0x90F79bf6EB2c4f870365E785982E1f101E93b906", privateKey: "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6", role: "a shaker" },
  { index: 4, address: "0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65", privateKey: "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a", role: "the helper" },
  { index: 5, address: "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc", privateKey: "0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba", role: "answers differently each time (signs with added entropy)" },
  { index: 6, address: "0x976EA74026E726554dB657fA54763abd0C3a0aa9", privateKey: "0x92db14e403b83dfe3df233f83dfa3a0d7096f21ca9b0d6d6b8d88b2b4ec1564e", role: "owns the account that is not set up yet (its KeyAccount)" },
  { index: 7, address: "0x14dC79964da2C08b23698B3D3cc7Ca32193d9955", privateKey: "0x4bbbf85ce3377467afe5d46f804f221813b2bb87f24d81f60f1fcdbf7cbf4356", role: "spare" },
  { index: 8, address: "0x23618e81E3f5cdF7f54C3d65f7FBc0aBf5B21E8f", privateKey: "0xdbda1821b80551c9d65939329250298aa3472ba22feea921c0cf5d620ea67b97", role: "spare" },
  { index: 9, address: "0xa0Ee7A142d267C1f36714E4a8F75612F20a79720", privateKey: "0x2a871d0798f97d79848a013d4936a73bf4cc922c825d33c1cf7073dff6d409c6", role: "spare" },
];

export function account(index: number): TestAccount {
  const found = ACCOUNTS[index];
  if (!found) throw new Error(`anvil has test accounts 0 to 9, not ${index}`);
  return found;
}

/** The dev wallet's choice for the account that is not set up yet (the KeyAccount of account 6). */
export const NOT_SET_UP = "not-set-up" as const;

/** The data-testid of a dev wallet entry: `dev-account-<n>`, or `dev-account-not-set-up`. */
export function devAccountTestId(which: number | typeof NOT_SET_UP): string {
  return `dev-account-${which}`;
}

/**
 * Connects the dev wallet (local builds only) as account `which`, the way a person would. The
 * sheet already open: its entry is pressed. Else the way in is opened: the screen's own "Connect a
 * wallet" where it has one, the header's "Log in" where it has none. The header brings the
 * person's sheet up once someone is in, and this closes it again. With an account already in, no
 * screen offers a way in, so the header's sheet logs out first. The ids are those of
 * `apps/web/src/testids.ts`.
 */
export async function pickDevAccount(page: Page, which: number | typeof NOT_SET_UP): Promise<void> {
  const entry = page.getByTestId(devAccountTestId(which));
  if (await entry.isVisible()) return entry.click();
  const person = page.getByTestId("shell-person-open");
  if (await person.isVisible()) {
    await person.click();
    await page.getByTestId("shell-person-log-out").click();
  }
  const own = page.getByTestId("connect-wallet").first();
  const header = page.getByTestId("shell-log-in");
  await own.or(header).first().waitFor({ timeout: 15_000 });
  if (await own.isVisible()) {
    await own.click();
    await entry.click();
    return;
  }
  await header.click();
  await entry.click();
  const sheet = page.getByTestId("shell-person");
  await sheet.waitFor({ timeout: 15_000 });
  // By its class, not its name: the page may be in either language.
  await page.locator("dialog[open] .ah-sheet__close").click();
  await sheet.waitFor({ state: "hidden" });
}
