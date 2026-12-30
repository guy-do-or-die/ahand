# Defaults

Core leaves these choices to the app. Each row is what the app does now, and where the code says so. Anything here can be changed without touching Core.

## A new Hand

The build's configuration sets three of them, under `defaults` (`apps/web/src/config/base.json` for the site, `base-sepolia.json` for the test site and `config.example.json` for a stand). `/raise` starts from them, and the raiser can change each before raising. The project has decided all three.

| Setting | Default | What it means | Decided |
|---|---|---|---|
| `minClaimBps` | 7000 | the giver keeps at least 70% of the reward, whatever the route | yes, by the project |
| `expiryDays` | 7 | the Hand is open for 7 days, counted from the chain's time | yes, by the project |
| `payoutGasK` | 250 | each payout may use 250 thousand gas. Less leaves some tokens' payouts pending, more makes a long route cost more (see [limits](limits.md#4-a-very-long-route-cant-be-thanked)) | yes, by the project |

Also on `/raise`:

- **Visibility** starts as unlisted: the title shows in previews, the rest stays inside the link ([links](links.md#three-modes-and-who-sees-what)).
- **The token** is the chain's dollar token, USDC on Base and test dollars on a stand (`TOKEN` in `apps/web/src/screens/raise/index.tsx`). Core and the SDK take any ERC-20.
- **The cost** of every transaction is paid by whoever sends it: from its USDC by a wallet Privy keeps, where the configuration has `gas`, and in ETH by any other ([app](app.md#logging-in-through-privy)). Where the configuration has `sponsor`, aHand pays it instead for a Hand with no reward, raised and thanked for by a wallet Privy keeps or inside a Farcaster phone app, within a day's bounds ([gas paid by aHand](sponsor.md)). The site on Base and the test site have it, and nothing else sponsors gas.

## Passing on and thanking

- **A Shake keeps 0%** unless the person passing it chooses a share (`/shake`).
- **A thank is sent with the gas it can need at worst** (`worstThankGas` in `packages/sdk/src/gas.ts`), so no payout gets less than its limit. The gas that is not used is not paid for.
- **Extending is allowed until the expiry second**, as Core allows. In the last ten minutes `/care` warns, by the chain's clock, and the warning is the app's own (`LAST_MINUTES` in `apps/web/src/screens/care/extend.ts`).

## Time

The chain's clock is "now": the latest block's timestamp, in the SDK, the app, `exit.html`, the tools and the tests. An expiry is the chain's time plus the days chosen, and never further than Core's cap less ten minutes ([sdk](sdk.md#the-clock-rule)).

## Links and answers

- **A link is read once and taken out of the address bar** (`apps/web/src/link-intake.ts`). A reload forgets it, with one exception: a login with Google, X, Discord or GitHub leaves the page and comes back, and an opened link, with an answer typed on `/give`, is carried across that one trip in the tab's `sessionStorage` for at most ten minutes (`apps/web/src/link-carry.ts`).
- **The address bar's copy says it has no key.** What stands in the address bar after a link opened shows the Hand and cannot pass it on or answer it. The page says so and where a whole link is from: the reader's own message, or the sender, whose "Someone I know" makes a new one. For a Public Hand it leads to the open Hands as well, where its row opens it (`screens/hand/index.tsx`, `hand.noLink`).
- **A mark a sentence leaves after a link does not break it.** A full stop, a comma, a bracket or a quote right after an address is often made part of the link by the app that shows it. None of them can end a link, a Hand's path or its `d`, so the page drops them before it reads anything (`apps/web/src/link-intake.ts`), the view server before it draws the card (`apps/view/src/preview.ts` `withoutMark`), and the host sends such an address to them instead of answering that there is no such file (`HAND_PATHS` in `apps/web/deploy.ts`). A link broken in any other way is still refused.
- **Answers go to the six relays `@ahand/deliver` recommends**, five public ones and aHand's own, then, when none can be reached, back along the route as a link ([delivery](delivery.md)).

## Logging in and the look

- **Logging in** on a public build is aHand's own screen with Privy behind it: email, Google, X, Farcaster, Discord, GitHub, a passkey or a crypto wallet. Inside a Farcaster client it is the client's own account, and in its web client the email when that gave none. A stand offers the browser's wallets and a dev wallet with the chain's public test accounts ([app](app.md#logging-in-through-privy)).
- **Privy's own confirmation windows** show only with the lens on. With the lens off the app's own review step is the confirmation (`showWalletUIs` in `apps/web/src/wallet/privy-host.tsx`).
- **The theme** follows the device. A switch keeps an override on the device.
