# System overview

> **History.** This page describes the earlier Core and what was built on it, and is kept as the record of the design. The parts now are on [the map](../README.md). What still works when one is down: [the runbook](../runbook.md).

## Components

### Contracts (Base Sepolia)

- **AHandCore** — escrow, per-Hand snapshotted terms, EIP-712 route verification, settlement and reclaim allocations, push-with-deferral payouts, and a bounded prospective token/charity policy.
- **AHandSignals** — soulbound ERC-1155-shaped ledger for role receipts (`RAISED`, `SHAKEN`, `GIVEN`, `THANKED`) and earned/received Up, immutably bound to one `sourceCore`. Permissionless, idempotent materialization; no settlement authority. `DOWN` is reserved with no entrypoint.
- **AHandWitness** — optional timestamping of hashes and signed artifacts. Zero Core connectivity.

Details in [Contract boundaries](contract-boundaries.md).

### Web application

The one deployed application is the web app at `https://ahand.in` (see [web app](../40-applications/web-app.md)) — a TanStack Start client with routes for the landing page, `/raise`, the `/hands` public board, `/h/$id` Hand pages, `/h/$id/thank` settlement, and the `/pocket` dashboard. It uses:

- **Privy** for auth (email, Google, passkey, Farcaster, Twitter → embedded wallet) alongside ordinary wagmi/viem external wallets;
- **XMTP** (v7 client, `dev` network) to deliver a Give directly to the raiser as a chat message; link export is the fallback;
- server routes `/api/pin` (server-held IPFS pinning key), `/api/og/$id` (OG images), `/api/rpc` (local-dev RPC proxy).

The app reads chain state directly over RPC (`getHand`, `handsCount`, Signals `balanceOf`, Witness `witnessedAt`); there is no indexer.

### Packages

- **packages/sdk** — pure TypeScript protocol SDK: types, EIP-712 hashing/signing, the payload codec, and route verification. See [SDK and link protocol](sdk-and-link-protocol.md).
- **packages/abi** — Core's ABI generated from forge artifacts, the deployment records of `contracts/deployments/<chainId>.json` (`DEPLOYMENTS`, the deployment registry), and each network's USDC (`NETWORKS`).

### Infra

- `infra/stand` — the local stand (`bun run stand`). The earlier anvil stand and the Base Sepolia seeder were removed with the earlier Core.

## Data flows

### Raise

```text
client builds the three-layer metadata (envelope / discovery / route body)
  → discovery doc is pinned to IPFS through /api/pin (CID computed locally;
    `pinned: false` reported honestly when no provider key is set)
  → wallet funds AHandCore.raise() with the exact USDC deposit
  → Core emits Raised (and HandTagged) with visibility, commitments,
    and the ipfs:// discoveryRef
  → the raiser gets a share link carrying the root capability secret
    in the URL fragment, plus a QR code
```

### Pass

```text
holder opens /h/$id, the app verifies metadata against on-chain commitments
  → SDK creates a fresh child capability and signs a Shake with the parent one
  → holder picks attribution: anonymous, self, or explicit (+ ShakerAcceptance)
  → codec renders a new link containing exactly one secret — the fresh child;
    the parent secret structurally cannot travel
  → link moves through any channel (chat, QR, anything byte-preserving)
```

No Core write is required to pass a Hand.

### Give and Thank

```text
terminal capability signs Give; the Giver wallet signs GiverAcceptance
  → SDK builds a TerminalProof payload — it has no secret slot at all
  → the proof travels to the raiser as an XMTP message or as a
    /h/$id/thank#<proof> link
  → the raiser's client verifies route, Give, and acceptances locally,
    then submits thank() directly (raiser-only, before expiry)
  → Core splits the pool: charity cut, per-hop shaker margins, giver residual;
    pushes each payout with a gas-bounded transfer and defers any failed
    push into a claim withdrawable permissionlessly to the same beneficiary
  → anyone may later call AHandSignals.materializeThank() to mint receipts
    and earned Up for the raiser and giver
```

### Reclaim

```text
after expiry, anyone calls reclaim(handId)
  → full refund is pushed to the raiser; no charity cut on failure
```

## Failure independence

| Failure | What breaks | What remains possible |
|---|---|---|
| Web app (ahand.in) down | Its UI and its pinning/OG endpoints | The payload is self-identifying; another client can decode it and settle against Core directly |
| ENS resolution unavailable | Names and avatars in the UI | Everything — addresses are shown raw; ENS is display-only |
| IPFS gateway or pinning provider down | Fetching discovery docs for board/carousel cards | The board shows what it can verify; Hands opened through a link carry their metadata in the link itself; escrow and commitments are on-chain |
| XMTP down | In-app Give delivery and replies | The Give travels as a plain link |
| Signals unavailable or unmaterialized | Receipt/Up updates and views | Money settlement — Core never calls Signals |

Token/charity policy administration is prospective only and cannot touch a live Hand; see the [administration inventory](contract-boundaries.md#administration-inventory).

## Repository shape

```text
contracts/           Foundry: AHandCore, AHandSignals, AHandWitness, AHandTypes
apps/web/            TanStack Start client (ahand.in)
packages/sdk/        protocol types, hashing, signing, payload codec, verification
packages/abi/        generated ABIs + per-chain addresses
infra/stand/         local stand
docs/                this documentation
```
