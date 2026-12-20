# Documentation index

This directory documents the aHand protocol and the reference implementation in this
repository: the contracts in `contracts/`, the web client in `apps/web`, the view server in
`apps/view`, the preview card in `packages/card`, the SDK in `packages/sdk`, delivery in
`packages/deliver`, and the local infrastructure in `infra/`. The code is the source of truth; these pages describe what is built and why.

> **The current SDK and link format.** Core was rewritten (`contracts/src/AHandCore.sol`), and the
> SDK with it. `contracts/src/AHandSignals.sol` is a new contract beside Core, written step by
> step: it mints four Signals for taking part in a Hand, ✋ for raising one and, once it is thanked, 🤝 for passing it on, 🙌 for the answer and 🙏 for asking; it has the ERC-1155 interface with its metadata, and a Signal cannot be moved. Each side of a thanked Hand can donate once to a donee its owner lists, straight or swapped on Uniswap v3 or v4 into the measure (USDC): the giver, and on the asking side only the account Signals records as having asked, the raiser or the author the Hand's data names. Both sides get 👍 by the square root of what was counted. How the Signals look is answered by a separate metadata contract, `contracts/src/AHandSignalsMeta.sol`, and the owner of `AHandSignals` can name another. Both are on Base Sepolia over
> this Core, Signals as an earlier build without ✋ and 🤝, and the public app's configuration does not name them yet ([deployments](../contracts/deployments/README.md)). The SDK reads them, and so does the app on a network whose configuration names them: signed replies, Downs (/down), and 🙏, 🙌, 👍 and 👎 in a person's sheet, which does not show ✋ and 🤝 yet. Two pages describe Core and the SDK as they are now:
> [the SDK](sdk.md) and [links](links.md). [Delivery](delivery.md) describes how a giver's answer
> reaches the raiser over Nostr relays (`packages/deliver`, and `infra/relay` for local tests).
> [Notifications](notify.md) describes how a person in a Farcaster client is told of an answer, a reply or a thanks (`apps/notify`).
> [Counts](count.md) describes the numbers the app sends to its own site and what is kept of them (`apps/count`).
> [The view server](view.md) describes the preview server for messengers' link previews (`apps/view`).
> [The web app](app.md) describes `apps/web`, the static app on the current Core, and
> [the public test deployment](public-test-deployment.md) how the site and the test site are served.
> [Limits](limits.md) says what Core, the token and the site can't promise, [defaults](defaults.md)
> the choices the app makes that Core leaves open, [deploy](deploy.md) how anyone checks that Core is
> the Core this tree builds, the [runbook](runbook.md) what still works when a part is down, and
> [the watcher](watch.md) what tells that one is, or that Core's balance does not cover what it owes.
> [How it works](how-it-works.md) follows one Hand from raise to thanks, [core](core.md) is the
> contract, [app duties](app-duties.md) what Core leaves to any app, [without the site](without-the-site.md)
> the three ways to move money with no site, [evidence](evidence.md) which check shows what, [reviews](reviews.md)
> what outside reviews read and found, and the
> [glossary](glossary.md) the words of the screens.
> The numbered folders below were written for the earlier Core (with an earlier `AHandSignals`,
> `AHandWitness`, a subgraph and the earlier link codec) and have not been brought up to date yet;
> `30-architecture` and `40-applications` still describe the earlier web app (TanStack Start, server
> routes, XMTP), which `apps/web` replaced:
> read them as the history of the design, and where they disagree with the code or with these
> pages, the code and these pages hold.
>
> **Deployments.** The deployment registry is `contracts/deployments/<chainId>.json`, which
> `@ahand/abi` (`packages/abi`) exposes as `DEPLOYMENTS`, together with each network's USDC
> (`NETWORKS`). The earlier `packages/abi/src/addresses.{chain}.json` files and the `AHAND_CHAIN`
> setting that chose one of them are gone, as are the earlier exports `DeployedAddresses`,
> `AHandSignalsAbi` and `AHandWitnessAbi`.
> Its Core ABI export is now `aHandCoreAbi` (was `AHandCoreAbi`) and the test token's is `mockUsdAbi`
> (was `MockUSDAbi`): @wagmi/cli writes them, in its camelCase naming.
>
> **Gone with the earlier Core.** The subgraph, the earlier anvil stand and the seeder were written
> for the earlier Core and are no longer in the tree. The local stand is now `infra/stand`
> (`bun run stand`).

## Map

| Area | Purpose |
|---|---|
| [`00-project`](00-project/README.md) | Vision, glossary, scope, and open questions. |
| [`10-model`](10-model/README.md) | Product and protocol semantics without contract-level detail. |
| [`20-protocol`](20-protocol/README.md) | State machine, signed artifacts, settlement, events, and invariants. |
| [`30-architecture`](30-architecture/README.md) | Contracts, SDK, web client, ENS, and deployment. |
| [`40-applications`](40-applications/README.md) | The web application and the application model. |
| [`50-implementation`](50-implementation/README.md) | Current status and the test suite. |
| [`70-decisions`](70-decisions/README.md) | Architecture Decision Records for load-bearing choices. |
| [`templates`](templates/README.md) | The ADR template. |

## Recommended reading by task

**Working on Core** — [glossary](00-project/glossary.md),
[protocol model](10-model/README.md), [economics](10-model/economics.md),
[core state machine](20-protocol/core-state-machine.md),
[routing](20-protocol/capabilities-and-routing.md),
[settlement](20-protocol/settlement-and-giver-protection.md),
[events](20-protocol/events-and-indexing.md),
[invariants](20-protocol/invariants-and-threat-model.md),
[contract boundaries](30-architecture/contract-boundaries.md).

**Working on the web app or an integration** —
[actors and roles](10-model/actors-and-roles.md),
[privacy and metadata](10-model/privacy-and-metadata.md),
[tags, context, and Signals](10-model/tags-context-and-signals.md),
[the SDK](sdk.md), [links](links.md),
[web app](40-applications/web-app.md).

**Working on link previews** — [links](links.md), [the view server](view.md).

**Working on indexing** — [Core's events](core.md#events),
[events and indexing](20-protocol/events-and-indexing.md); there is no subgraph ([why](30-architecture/subgraph.md)).

## Editing discipline

1. Update the narrowest relevant document instead of duplicating a rule.
2. Link to the source rule from explanatory documents.
3. Add or amend an ADR when a change alters identity, economics, trust, privacy, or Core authority.
4. Record unresolved choices in [open questions](00-project/open-questions.md); do not silently pick a value in code.
5. Docs describe the implementation. When code and docs disagree, fix one of them in the same change.
