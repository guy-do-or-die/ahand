# `infra`

- **`stand`**: the local stand (`bun run stand`): a whole aHand on this machine, one per slot. A
  workspace; `bun run check` typechecks and tests it.
- **`watch`**: the watcher of the public site and of the money in Core ([what it checks](../docs/watch.md)).
  A workspace; `bun run check` typechecks and tests it, `.github/workflows/watch.yml` runs it.
- **`relay`**: the local test relay for stands and tests, never for real users. A workspace;
  `bun run check` typechecks and tests it.
- **`own-relay`**: aHand's own Nostr relay (nostr-rs-relay on Fly.io): its configuration and the steps
  to deploy it. Not deployed; not a workspace, so `bun run check` has nothing to run there.
