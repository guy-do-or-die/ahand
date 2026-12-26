# Web app

> **History.** This page describes the earlier Core and what was built on it, and is kept as the record of the design. The app now: [the app](../app.md).

The web app is the reference client for aHand: a TanStack Start (Vinxi) application deployed on Vercel at https://ahand.in. It reads chain state directly over RPC via viem (`getHand`, `handsCount`, Signals `balanceOf`, Witness `witnessedAt`) with no indexer (the [subgraph](../30-architecture/subgraph.md) was removed). Production targets Base Sepolia; local development runs against anvil (chain id 31337), selected via `VITE_CHAIN`. Styling is Tailwind v4; all copy goes through Lingui i18n with an English-only catalog.

## Routes

- `/` — landing: hero, how-it-works, and a live carousel of open Hands read from chain.
- `/raise` — compose and fund a Hand: title, description, reward amount, expiry (1–180 days, default 30), charity share (picker with 1% / 5% / 10% / 30% presets, clamped to the protocol's 1–30% range), and visibility (Public / Preview / Dark); ends on a share screen with the link and its QR code.
- `/hands` — public board: scans the 24 newest Hand IDs and lists only active, unexpired Public Hands. The pinned doc must carry open-hand extras whose rebuilt envelope matches the on-chain `metadataCommitment`; anyone can join a listed Hand directly, and board-originated routes start with aHand's own attributed first-Shaker hop (250 bps disclosed margin, clamped to the giver floor) signed by `/api/app-hop`. RPC or document-loading failures show a retry state rather than an empty board; partial results remain visible and failed scans are not cached.
- `/h/$id` — Hand detail: current state, the route so far, and shake / pass / give / reclaim actions. The discovery document is fetched from an IPFS gateway and verified byte-for-byte against the on-chain `discoveryCommitment` before it is shown.
- `/h/$id/thank` — the raiser's settlement flow.
- `/pocket` — personal dashboard: incoming Gives (XMTP inbox), payout claims, and activity; includes a dev faucet when running on anvil.
- `/dev/gallery` — component gallery, development only.

Discovery reads use `https://gateway.pinata.cloud` by default. Set the public build variable `VITE_IPFS_GATEWAY` to another gateway origin (without `/ipfs`); failed configured-gateway reads fall back to Pinata within the same timeout. Documents are always checked against their on-chain commitment. The shared default timeout is 10 seconds; SSR previews can use a shorter budget. `ipfs.io` is retiring its HTTP retrieval service in September 2026 and is no longer the default. Direct board RPC reads honor `VITE_RPC_URL`.

## Server routes

- `/api/pin` — pins discovery documents (under 4 KB) to IPFS using a server-held key (Pinata JWT or Web3.storage token); the key never reaches the client. The route computes the CID locally and returns `pinned: false` honestly when no key is configured.
- `/api/app-hop` — signs aHand's first-Shaker hop for an open board Hand: the root→child Shake (with the root secret from the verified pinned doc) plus the app account's `ShakerAcceptance` (`APP_SHAKER_KEY`, server-held). Everything is re-derived from chain and the doc; nothing the caller sends is trusted. Without the key the endpoint reports unavailable and board joins fall back to the bare root capability.
- `/api/og/$id` — Satori-rendered Open Graph images for Hand links.
- `/api/rpc` — RPC proxy for local development.

## Auth and wallets

Privy handles social login (email, Google, passkey, Farcaster, Twitter) and provisions an embedded wallet; external wallets connect through wagmi/viem. A wallet Privy keeps pays gas in USDC where the configuration has `gas`: each action is one user operation from the person's own address, delegated by EIP-7702 to `Simple7702Account` (EntryPoint 0.8), sent through the configured bundler, with Circle Paymaster v0.8 taking the gas in USDC under a permit. The site may pay the gas of a Hand with no reward through a server of its own, off until a configuration turns it on ([gas paid by aHand](../sponsor.md)); nobody else sponsors gas, and external wallets pay it in ETH ([the app](../app.md), "Logging in through Privy").

## Give delivery

A Give can be sent directly to the raiser over XMTP (v7, "dev" environment); exporting the Give as a link is the fallback. Hand pages poll XMTP for direct replies, so a conversation can continue where the Hand lives.

## Links and secrets

Share links are ordinary HTTPS URLs on `/h/$id`. An `e=` query parameter carries the base64url-encoded discovery doc so the server can render a preview; the capability secret travels only in the URL fragment and is never sent to the server. Share screens render the same link as a QR code.

## Identity

ENS names and avatars are resolved client-side against Ethereum mainnet (standard wagmi lookups in the `useEnsIdentity` hook) as optional display identity — see [identity and ENS](../10-model/identity-and-ens.md). Resolution is display only and plays no part in authorization.
