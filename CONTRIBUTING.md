# Contributing

## Build and check

What to install, and how to fetch `contracts/lib`, is in the [README](README.md#what-you-need).
Then:

```sh
bun install --frozen-lockfile
bun run check
```

`bun run check` is the whole gate. CI adds what needs a network or a browser. Each step is also a script of its own in
`package.json` (`test:sdk`, `test:web`, `test:docs` and the rest). The browser suites in `tests/e2e`
are not in the gate: they run against a local stand ([browser suites](README.md#browser-suites)).

## Core is frozen

`contracts/src/AHandCore.sol` is held byte for byte by `bun run check:core`. Core's address follows
from its code ([deploy](docs/deploy.md)), so changing a byte of it makes a new Core: a new hash in
`check:core`, new SDK vectors and gas fixtures, a new deployment and new pages. Propose such a change
in an issue first.

## Text

- Code, comments, docs and commit messages are in English. Russian stands only in the word
  catalogues (`ru.ts`), in tests and in `docs/glossary.md`.
- One concept, one word: the words are those of [the glossary](docs/glossary.md).
- No path into anyone's home folder and no ids of documents a reader cannot open
  (`apps/web/tests/guards/tracked.test.ts` checks every tracked file).
- The pages name paths and quote test titles, and `bun run test:docs` checks that each still exists.
  Renaming a file or a test means changing the pages that name it in the same commit.
- Headings take no full stop.

## Commits

One change per commit, one line, no body: the part it touches, a colon and a sentence in lower case,
for example `docs: app duties quote the route test by its new name`. The parts are
`contracts`, `sdk`, `abi`, `deliver`, `web`, `view`, `notify`, `count`, `watch`, `relay`, `card`,
`config`, `docs`, `test`, `demo`, `gate`, `ci`, `chore`, several joined by a comma (`web, sdk: …`).
`fix` and `feat` stand in the part's place when that says more.

## Security

Vulnerabilities go privately, never into a public issue: [SECURITY.md](SECURITY.md).

## Licences

A contribution is under the licence of the part it touches: MIT or AGPL-3.0-only, as the
[README](README.md#licences) lists them.
