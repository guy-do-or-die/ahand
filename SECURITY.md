# Security

## Reporting a vulnerability

Report it privately, through GitHub:
[Report a vulnerability](https://github.com/guy-do-or-die/ahand/security/advisories/new) (the
"Security" tab of this repository). Only the maintainers see a report sent there. Please do not
open a public issue, pull request or discussion, and do not post the details anywhere else.

A useful report says:

- **what** can happen, and who gains or loses;
- **where**: the contract and function, or the file of the app or the SDK, with a line;
- **how to reproduce** it: a Foundry test is best, exact steps will do;
- **on what**: the commit, and the deployment's address and network if you tried one;
- **how serious** you think it is (below).

"I read this part and found nothing" helps too.

## Scope

Most important first.

1. **Core**, `contracts/src/AHandCore.sol`. It holds every reward. Any way to move a reward other
   than its documented paths, to pay the wrong address or amount, to lock money for good, to count
   waiting money twice, or to close a Hand its raiser did not thank. [Core](docs/core.md).
2. **Tip**, `contracts/src/AHandTip.sol`. It pays a route with the caller's own money and holds
   nothing. Any way to take more than the caller meant, or anyone else's money or allowance.
3. **Signals**, `contracts/src/AHandSignals.sol` and `AHandSignalsMeta.sol`. Any way to spend
   another account's allowance, to count more than reached the fund, or to record or mark an
   account without the signature the code requires. Signals has an owner; what the owner can and
   cannot do is in the comment above the contract.
4. **The SDK**, `packages/sdk`. Any way it builds, signs or verifies a route, a Shake or a Give
   differently from Core, or lets a link's key leak.
5. **The web app**, `apps/web`, with `exit.html`. Any way it makes a person sign or send something
   other than what the screen says, sends money to an address the person did not choose, or leaks
   a link's key.

The view server, the delivery package and the exit kit are welcome too. So is the server that pays
the gas of Hands with no reward, `apps/sponsor`: any way past [its bounds](docs/sponsor.md#its-bounds),
or to its key.

Out of scope:

- what [limits](docs/limits.md) and the tests named `…_pinned` or `test_accepted_…` in
  `contracts/test` already describe as meant. A worse consequence of one of them is in scope;
- the test deployment on Base Sepolia losing test tokens, which are worth nothing;
- the local stand and the test relay (`infra/stand`, `infra/relay`), which never serve real users;
- attacks that need a person's own device or wallet to be already taken over.

## How serious

- **Critical**: someone can take or lock other people's rewards, waiting money or allowances.
- **High**: a wrong payee or amount, or a Hand that cannot be closed, under realistic conditions.
- **Medium**: the same under unusual conditions, or Signals' marks forged at scale.
- **Low**: little harm, or a comment or page that says other than the code.

## What happens after a report

Core and Tip have no owner, no pause and no upgrade. Nobody can stop them or move money out of them.
A fix to either is a new contract at a new address: the site moves to it, and Hands already in the
old one finish there. So for a flaw in Core or Tip, keeping it private matters most until the site
has moved and people have been told how to take their money out.

<!-- OWNER DECIDES: a response time, if any is promised. Until then, no time is promised. -->
<!-- OWNER DECIDES: a reward for a report, its amount and who pays it. Until then the line below stays. -->

aHand has no bug bounty yet. No time to answer is promised.

Where each contract runs, and how to check that its code is this repository's:
[deployments](contracts/deployments/README.md) and [deploy](docs/deploy.md).

## What was checked

No professional audit has been done. What has been checked, by whom, on which commit and with what
result: [reviews](docs/reviews.md).
