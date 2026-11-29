# Security

## Reporting a vulnerability

Please report a vulnerability privately, not in a public issue, pull request or discussion.

The private channel for reports will be named here. Until it is, keep the details out of anything
public.

A useful report says which part is affected, how to reproduce it (a forge test or a script is
best), what an attacker gains, and which commit or deployment it was found on.

## Scope

- **Core**, `contracts/src/AHandCore.sol`: any way to move a reward other than its documented
  paths, to pay the wrong address or amount, to lock money for good, or to settle a Hand its raiser
  did not thank. The functions, checks and events are on [the Core page](docs/core.md).
- **The SDK**, `packages/sdk`: any way it builds, signs or verifies a route, a Shake or a Give
  differently from Core, or lets a link's secret leak.

The web app, the view server, the delivery package and the exit kit are welcome too, but Core and
the SDK come first: they are what other apps build on.

Out of scope:

- what [limits](docs/limits.md) already lists as a limit by design;
- the test deployment on Base Sepolia losing test USDC, which is worth nothing;
- the local stand and the test relay (`infra/stand`, `infra/relay`), which never serve real users.

## State

Core is unaudited and runs only on Base Sepolia, a test network. Its source is frozen byte for byte
(`bun run check:core`), so a fix to Core is a new Core at a new address, not an upgrade: Core has
no owner, no pause and no upgrade ([Core](docs/core.md), [deploy](docs/deploy.md)).
