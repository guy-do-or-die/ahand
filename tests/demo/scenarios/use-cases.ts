/**
 * The use cases the catalogue tracks: what the protocol is for (ids "uc:…") and the app's screen
 * flows (ids "flow:…"), each named here, so this list is their definition. A scenario
 * names the ids it covers; catalogue.ts prints which are covered, which are planned, and which
 * are out of the browser's reach (Core-only or not built).
 */
export interface UseCase {
  id: string;
  name: string;
  /** "browser": a scenario can show it; "core": tested below the browser only; "not-built": nothing does it yet. */
  reach: "browser" | "core" | "not-built";
}

export const USE_CASES: UseCase[] = [
  { id: "uc:chain", name: "Human seeks human through a chain (flagship)", reach: "browser" },
  { id: "uc:hiring", name: "Hiring / recruiting", reach: "browser" },
  { id: "uc:lost-and-found", name: "Lost-and-found: a QR tag as a bearer link, hidden, zero reward", reach: "browser" },
  { id: "uc:household", name: "Household services: $8–150, short expiry", reach: "browser" },
  { id: "uc:agents", name: "Agents as shakers, raisers, givers (ERC-1271)", reach: "core" },
  { id: "uc:app-shaker", name: "Apps as shakers with a disclosed margin", reach: "browser" },
  { id: "uc:contract-raisers", name: "Contract raisers, pools, DAOs", reach: "core" },
  { id: "uc:zero-reward", name: "Zero-reward asks", reach: "browser" },
  { id: "uc:any-token", name: "Another ERC-20 token: Core and the SDK take it, the app shows it in units; the raise screen offers one token", reach: "core" },
  { id: "uc:long-route", name: "Long routes", reach: "browser" },
  { id: "uc:one-give", name: "Exactly one Give: several winners means several Hands", reach: "browser" },
  { id: "uc:no-disputes", name: "No disputes: the raiser decides; anyone refunds after expiry", reach: "browser" },
  { id: "uc:hidden", name: "Private / hidden asks, anonymous shakers", reach: "browser" },
  { id: "uc:boards", name: "Public boards: the page of open hands, from an open list anybody can run", reach: "browser" },
  { id: "uc:free", name: "aHand pays the network's fee of a hand with no reward", reach: "browser" },
  { id: "uc:notifications", name: "Notifications in a Farcaster client: an answer, a reply, a thank", reach: "browser" },
  { id: "uc:smart-wallets", name: "Smart-contract wallets (Safe, Privy, 7702)", reach: "browser" },
  { id: "uc:blocking-token", name: "Hostile or pausing tokens: a blocked payee waits", reach: "browser" },
  { id: "uc:permissionless", name: "Permissionless finalization: strangers refund and withdraw to the payee", reach: "browser" },
  { id: "uc:exit", name: "Exit / recovery with the site, relay or indexer down", reach: "browser" },
  { id: "uc:signals", name: "Signals: ✋ 🤝 🙌 🙏 for taking part, 👍 for money to a fund, 👎", reach: "browser" },
  { id: "uc:negative", name: "A 👎 on the other side of an ended hand, with its price", reach: "browser" },
  { id: "uc:eas", name: "EAS-timestamped Give", reach: "not-built" },
  { id: "uc:relayed-thank", name: "Relayed thank / auto-refund: only the raiser thanks, and a refund waits for somebody's press", reach: "not-built" },
  { id: "uc:paymaster", name: "Gas paid in USDC, for a wallet Privy keeps on a network with a bundler (no stand or fork has one)", reach: "core" },
  { id: "uc:charity", name: "1 % of the reward to a fund from the list Signals keeps", reach: "browser" },
  { id: "uc:replay", name: "Chain fork / cross-core replay", reach: "core" },
  { id: "uc:branching", name: "Leaked capability key, truncated route: branching", reach: "browser" },
  { id: "uc:cross-language", name: "Cross-language SDK signing", reach: "core" },
  { id: "uc:walletless-shake", name: "Walletless paid shake", reach: "browser" },
  { id: "flow:raise", name: "Raise: compose, steps, share", reach: "browser" },
  { id: "flow:my-hands", name: "My hands: unlock, answers, rebuild on another device", reach: "browser" },
  { id: "flow:care", name: "Care: add to the reward, extend", reach: "browser" },
  { id: "flow:thank", name: "Thank: verdict, re-signed route, predicted receipt", reach: "browser" },
  { id: "flow:hand-view", name: "Hand view: expired, refund", reach: "browser" },
  { id: "flow:shake", name: "Shake: margin, payee", reach: "browser" },
  { id: "flow:give", name: "Give: payee choices, delivery, thread", reach: "browser" },
  { id: "flow:waiting", name: "Waiting: withdraw, or withdraw to the payee for someone else", reach: "browser" },
  { id: "flow:proof", name: "Proof passport and check any link", reach: "browser" },
  { id: "flow:tip", name: "Tip: an answer and its route, the hand open or closed", reach: "browser" },
  { id: "flow:fund", name: "Send money to a fund: under the receipt, or from one's own answer", reach: "browser" },
  { id: "flow:down", name: "Put a 👎: the days left, the price, where the money goes", reach: "browser" },
  { id: "flow:person", name: "A person's sheet: their Signals, and recording a 🤝 or a 🙏", reach: "browser" },
  { id: "flow:open-hands", name: "Open hands: the page anyone finds a public hand on", reach: "browser" },
  { id: "flow:comments", name: "Comments under a public hand, a visitor's and the raiser's", reach: "browser" },
  { id: "flow:about-pages", name: "Print, the page about the contract, without us", reach: "browser" },
];

/** Scenarios to write next: the catalogue lists them as planned, so the gap is visible. */
export const PLANNED: { id: string; title: string; covers: string[]; waitsFor?: string }[] = [
  { id: "answers-on-a-new-device", title: "On a fresh browser the raiser adds her Hand by number: the page says this device holds no reply key, and the device code brings the answers back", covers: ["flow:my-hands"], waitsFor: "a verb for My hands' add-by-number. The reply key comes from the raiser's master with this device's book (IndexedDB, screens/my/session.ts), so a Hand added by number on a fresh browser cannot read its answers and says so; rebuild-other-device shows the way back through the device code" },
  { id: "give-words-survive-social-login", title: "A giver types the answer, then logs in with a social account from Give; back on Give, the words are still there", covers: ["uc:smart-wallets", "flow:give"], waitsFor: "a social login the engine can drive (Privy's test accounts sign in by email only; a social account needs a real one)" },
  { id: "privy-passkey", title: "A giver signs in to Privy with a passkey from a virtual authenticator (CDP WebAuthn) on Base Sepolia", covers: ["uc:smart-wallets"], waitsFor: "privy-email's wallet kind (privy-test) with a passkey instead of the email, and whether Privy's window accepts a CDP virtual authenticator" },
];
