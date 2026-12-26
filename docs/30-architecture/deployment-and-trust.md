# Deployment and trust boundaries

> **History.** This page describes the earlier Core and what was built on it, and is kept as the record of the design. Where each contract is now: [deployments](../../contracts/deployments/README.md). How the site is served: [the site and the test site](../public-test-deployment.md). Who is trusted with what: [limits](../limits.md) and [the runbook](../runbook.md). The rows on gas in USDC, the bundler, the paymaster and Privy are kept as they are now.

## Live deployment — Base Sepolia (chainId 84532)

| Component | Value |
|---|---|
| `AHandCore` | `0x840C2D884ad2d17c3756c4cc86C84E801A57E811` |
| `AHandSignals` | `0x9d4AC0e5aA9A11F161c2D5e39A931Dde24375b17` (immutable `sourceCore` = the Core above) |
| `AHandWitness` | `0x964Ec4995d43cc6Da4BD9666617b0877012Db63a` |
| Reward token | Circle Base Sepolia USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 decimals, `usdScale = 10^12`) |
| `policyAdmin` | `0xa42E5d4447c133440406aAA685DE725Ad381A162` |
| Allowlisted charity | `0x2D9A5736E99eB8c180fDbD8B9F19a46F733B1351` |
| Deploy block | 44613002 |
| Web app | `https://ahand.in`, deployed on Vercel |

**Base mainnet deployment has not happened.** Base Sepolia is the only public deployment; mainnet USDC is not the deployed asset anywhere.

`contracts/deployments/<chainId>.json` is the deployment registry, written by `contracts/script/Deploy.s.sol` and exposed by `@ahand/abi` as `DEPLOYMENTS` (the earlier `packages/abi/src/addresses.{chain}.json` files and `AHAND_CHAIN` are gone). No production value depends on an address hidden only in frontend source.

## Web app services

- **Pinning** — `/api/pin` holds the provider key (`PINATA_JWT`, or `WEB3_STORAGE_TOKEN`) server-side; browsers never see it. Deliberately narrow: it accepts at most 2048 bytes of valid JSON (a discovery-doc pipe, not a file host). The CID is computed locally and the response reports `pinned: false` honestly when no provider confirmed it.
- **Gas in USDC** — for a wallet Privy keeps: any ERC-4337 bundler for EntryPoint v0.8 (the configuration's `gas.bundler`; the public test deployment names Pimlico's public endpoint, no key), EIP-7702 `Simple7702Account`, and Circle Paymaster v0.8, a contract with no key or account behind it; the addresses are `@ahand/abi`'s `usdcGasOf`. The site may pay the gas of a Hand with no reward through a server of its own ([gas paid by aHand](../sponsor.md)); it is off until a configuration turns it on, and nobody else sponsors gas.
- **Auth** — Privy (`VITE_PRIVY_APP_ID`) for social login and embedded wallets, next to ordinary external wallets.
- **Give delivery** — XMTP, `dev` network.
- **ENS display reads** — Ethereum mainnet RPC, overridable via `VITE_ENS_RPC` (see [ENS](ens.md)).

## Local development

The local stand is `infra/stand` (`bun run stand`). The earlier anvil stand with its bundler and mock paymaster, and the Base Sepolia seeder, were removed with the earlier Core.

## Gone with the earlier Core

- The subgraph ([why](subgraph.md)), the earlier anvil stand and the Base Sepolia seeder. The local stand is `infra/stand` (`bun run stand`).
- The address files `packages/abi/src/addresses.{chain}.json` and the `AHAND_CHAIN` setting that chose one. The registry is `contracts/deployments/<chainId>.json`, which `@ahand/abi` exposes as `DEPLOYMENTS`, with each network's USDC in `NETWORKS`.
- The exports `DeployedAddresses`, `AHandSignalsAbi` and `AHandWitnessAbi`. `AHandCoreAbi` is now `aHandCoreAbi` and `MockUSDAbi` is `mockUsdAbi`: @wagmi/cli writes them, in its camelCase naming.

## Trust inventory

| Party | Trusted for | Not trusted for |
|---|---|---|
| `AHandCore` | Escrow and validated settlement, exactly as coded and immutable | Real-world quality of help |
| `policyAdmin` | Token switch and charity eligibility for future Raises; can suspend new admission | Anything touching an existing Hand, `thank`, `reclaim`, `withdraw`; upgrades, rescue, winner selection (none exist) |
| `AHandSignals` | Hook-free materialization of Core-authenticated receipts from its one immutable `sourceCore` | Escrow or settlement authority |
| Raiser | Acceptance judgment — `thank` is raiser-only | Objective universal truth |
| IPFS pinning provider (Pinata) | Availability of discovery docs after the raiser's tab is gone | Integrity — content is verified byte-for-byte against on-chain commitments |
| IPFS gateways | Serving bytes | Integrity — same verification |
| Bundler (Pimlico's public endpoint by default) | Carrying a user operation to the chain, and filling its fee and gas limits within the app's ceilings | Its content: the person signs it, and the bundler sees it and the person's IP before the chain does. The fee, the limits and the prefund it fills: nothing is signed above four times the chain's gas price, three times the counted gas, or five times the estimate of the gas the prefund is priced on (the counted gas, or the worst case a thank names when that is more; at least 0.05 USDC) for the prefund, and the action then goes as ordinary transactions. Ordinary wallet transactions bypass it entirely |
| Circle Paymaster v0.8 | Taking gas in USDC at its oracle's price | More than its permit allows: the permit's value is 0.05 USDC, or twice a dearer operation's prefund within the prefund's ceiling; its proxy is Circle's and upgradeable, as USDC itself is |
| Privy | Auth and embedded-wallet key custody for social-login users | External wallets or any protocol authority |
| XMTP | Delivering Give messages | Settlement — the proof link works from any channel |
| Vercel | Hosting the web app and its API routes (including the pinning key) | Capability secrets — they travel in URL fragments and are never sent to the server |

## Operational fallbacks

- ENS unresolved → raw addresses render everywhere; no action fails.
- Pinning or gateway outage → the board shows what it can verify; link-carried metadata still verifies against on-chain commitments.
- Bundler or paymaster outage → the same action as ordinary transactions, gas paid in ETH.
- Web app outage → the payload is self-identifying; a compatible client can decode and settle against Core directly.
- Push payout failure at settlement → the amount defers into a claim withdrawable permissionlessly to the fixed beneficiary.
- Token or charity later disabled by policy → live Hands still settle, reclaim, and withdraw from their snapshot.
