# `infra`

- **`stand`**: the local stand (`bun run stand`): a whole aHand on this machine, one per slot. A
  workspace; `bun run check` typechecks and tests it.
- **`gate`**: `gate.ts`, the steps of `bun run check` and the order they run in ([the gate](../README.md#install-and-check)).
- **`watch`**: the watcher of the public site and of the money in Core ([what it checks](../docs/watch.md)).
  A workspace; `bun run check` typechecks and tests it, `.github/workflows/watch.yml` runs it.
- **`relay`**: the local test relay for stands and tests, never for real users. A workspace;
  `bun run check` typechecks and tests it.
- **`own-relay`**: aHand's own Nostr relay (nostr-rs-relay) beside the Bitsocial node on its server:
  its configuration and the steps. Not a workspace, so `bun run check` has nothing to run there.
- **`bitsocial-node`**: the node of aHand's Bitsocial community, an open list of public Hands: its
  program, image and the steps to put it on a server. Not a workspace (`bun test` in
  the folder), so `bun run check` has nothing to run there.
- **`short-relay`**: aHand's short-link relay: keeps the first record sent to one key and refuses
  every other, so nobody's events can come before a short link's there; its program, image and the
  steps to deploy it on Fly.io. Not deployed. A workspace; `bun run check` typechecks and tests it.
