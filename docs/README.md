# Documentation

What aHand is made of, how to use it and how to change it. The code is the source of truth. The pages at the top of this folder describe it as it is now, and the [numbered folders](#history-the-numbered-folders) keep how the design came about.

## If you are new to aHand

1. [How it works](how-it-works.md): one Hand from raise to thanks, step by step.
2. [Limits](limits.md): what Core, the token and the site can't promise.
3. [Glossary](glossary.md): the words of the screens, one word for one concept.
4. [The whitepaper](whitepaper/whitepaper.en.md): why it is built this way.
5. [Without the site](without-the-site.md): three ways to move the money when no site is there.

## If you build on it

1. [The SDK's README](../packages/sdk/README.md): a whole round in one program, and every name by role.
2. [The SDK](sdk.md): how it works, what it checks and when it refuses.
3. [Links](links.md): the link format, the three modes, and the command-line tool.
4. [Core](core.md): the contract's functions, events, errors and check order.
5. [App duties](app-duties.md): what Core leaves to any app.
6. [Deployments](../contracts/deployments/README.md): which contract is on which network, and at what address. In code: `DEPLOYMENTS` and `NETWORKS` of `@ahand/abi`.
7. [Deploy](deploy.md): how to check that the Core on a network is the one this tree builds.

## If you work on this repository

1. [README](../README.md): what to install, the gate, the local stand, the test ports.
2. [CONTRIBUTING](../CONTRIBUTING.md): text, commits, and what is frozen.
3. The page of the part you touch, below, or [the map](map/README.md): aHand in pictures, by question, with the code behind each.
4. [Evidence](evidence.md): which check shows which property, and what it does not show.

## Every page

| Page | What it is about | Code |
|---|---|---|
| [How it works](how-it-works.md) | one Hand from raise to thanks | |
| [Glossary](glossary.md) | the words of the screens, in English and Russian | `apps/web/src/i18n` |
| [Limits](limits.md) | what can't be promised, numbered | |
| [Defaults](defaults.md) | the choices the app makes that Core leaves open | `apps/web/src/config` |
| [Core](core.md) | the contract that holds the rewards | `contracts/src/AHandCore.sol` |
| [Signals](signals.md) | the contract beside Core that holds ✋ 🤝 🙌 🙏 👍 👎 | `contracts/src/AHandSignals.sol` |
| [The SDK](sdk.md) | links, signatures, checks and transactions | `packages/sdk` |
| [Links](links.md) | the link format | `packages/sdk/src/link.ts`, `tools/ahand.ts` |
| [App duties](app-duties.md) | what Core leaves to any app, and the code that meets it | |
| [The app](app.md) | the web app | `apps/web` |
| [A phone screen](phone.md) | the rules of a screen, and the component of each role | `apps/web/src/ui` |
| [Delivery](delivery.md) | how an answer reaches the raiser over Nostr relays | `packages/deliver`, `infra/relay` |
| [Notifications](notify.md) | how a person is told that something came, in a Farcaster client or in a browser | `apps/notify` |
| [Counts](count.md) | the numbers the app sends to its own site | `apps/count` |
| [Gas paid by aHand](sponsor.md) | for whom the site pays the gas of a Hand with no reward, what bounds it and what it keeps | `apps/sponsor` |
| [The view server](view.md) | link previews in messengers | `apps/view`, `packages/card` |
| [The site and the test site](public-test-deployment.md) | how they are built and served | `apps/web/deploy.ts` |
| [Deploy](deploy.md) | how Core gets its address, and how to check it | `contracts/script` |
| [Runbook](runbook.md) | what still works when a part is down | |
| [The watcher](watch.md) | what tells that a part is down, or that Core's balance does not cover what it owes | `infra/watch` |
| [Without the site](without-the-site.md) | `exit.html`, `ahand.sh`, a block explorer | `contracts/exit` |
| [Evidence](evidence.md) | which check shows what | |
| [Reviews](reviews.md) | what outside reviews read and found | |
| [Whitepaper](whitepaper/whitepaper.en.md) | the idea and its reasons | `docs/whitepaper` |
| [The map](map/README.md) | what runs, what calls what and where its code is, in C4 pictures | `docs/map`, `tools/map` |

Beside the code: [deployments](../contracts/deployments/README.md) and [the replaced ones](../contracts/deployments/history.md), [the exit kit](../contracts/exit/README.md), [the infrastructure](../infra/README.md), and [the demo engine](../tests/demo/README.md) with [its catalogue of use cases](../tests/demo/CATALOGUE.md).

## History: the numbered folders

They were written for the earlier Core, with a charity share, a policy admin, tags, a witness contract, a subgraph and another web app. A page that describes them says **History** at its top and names the page that holds now. Where such a page disagrees with the code or with the pages above, the code and the pages above hold.

| Folder | What is there |
|---|---|
| [`00-project`](00-project/README.md) | the vision, the first glossary, scope and open questions |
| [`10-model`](10-model/README.md) | roles, economics, privacy and signals without the contract's detail |
| [`20-protocol`](20-protocol/README.md) | the earlier Core's states, signatures, events and invariants |
| [`30-architecture`](30-architecture/README.md) | the earlier contracts, web client and services, and [what was removed with them](30-architecture/deployment-and-trust.md#gone-with-the-earlier-core) |
| [`40-applications`](40-applications/README.md) | what an application is to the protocol, which still holds, and the earlier web app |
| [`50-implementation`](50-implementation/README.md) | [the test suites](50-implementation/testing.md) as they are, and the earlier status |
| [`70-decisions`](70-decisions/README.md) | the decision records, each saying what of it still holds, with [a template](templates/README.md) for a new one |

## Changing these pages

1. Change the narrowest page that holds the fact, and link to it from the others.
2. When code and a page disagree, fix one of them in the same change.
3. A change of identity, economics, trust, privacy or Core's authority takes a new [decision record](70-decisions/README.md), or an amended one.
4. A choice nobody has made yet is written on the page of its part as open, never settled silently in code.
5. `bun run test:docs` checks links, paths, addresses and quoted test titles.
