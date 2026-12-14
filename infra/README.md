# `infra`

- **`stand`**: the local stand (`bun run stand`): a whole aHand on this machine, one per slot. A
  workspace; `bun run check` typechecks and tests it.
- **`watch`**: the watcher of the public site and of the money in Core ([what it checks](../docs/watch.md)).
  A workspace; `bun run check` typechecks and tests it, `.github/workflows/watch.yml` runs it.
- **`relay`**: the local test relay for stands and tests, never for real users. A workspace;
  `bun run check` typechecks and tests it.
