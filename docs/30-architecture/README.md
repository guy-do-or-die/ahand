# System architecture

> **History.** This page describes the earlier Core and what was built on it, and is kept as the record of the design. The parts now are on [the map](../README.md).

Escrow and authorization live in three small contracts on Base Sepolia. Everything around them — the web client, the SDK, naming, storage, messaging — is replaceable and cannot authorize or block Core money.

- [System overview](system-overview.md) — components, data flows, failure independence
- [Contract boundaries](contract-boundaries.md) — what AHandCore, AHandSignals, and AHandWitness each own
- [SDK and link protocol](sdk-and-link-protocol.md) — replaced: the current SDK is [the SDK](../sdk.md), the link format [links](../links.md)
- [ENS](ens.md) — optional client-side display identity
- [Subgraph](subgraph.md) — removed with the earlier Core
- [Deployment and trust boundaries](deployment-and-trust.md) — addresses, operators, trust inventory

```text
        Privy · XMTP · IPFS pinning                  ENS (mainnet, read-only)
                       │                                      │
                       ▼                                      ▼
              apps/web (ahand.in) ──────── packages/sdk · packages/abi
                       │ raise / thank / reclaim │ capability links
                       ▼                         ▼
   Base Sepolia:  AHandCore ◄─ immutable sourceCore ─ AHandSignals   AHandWitness
```

Each Hand snapshots its terms at `raise`: the single immutable reward token (Base Sepolia USDC) and a mandatory charity share between 1% and 30%. `AHandSignals` is a hook-free soulbound ledger immutably bound to one `AHandCore`; it materializes receipts and earned Up after the fact and has no settlement authority. Naming, indexing, storage, and messaging sit outside the money path entirely.
