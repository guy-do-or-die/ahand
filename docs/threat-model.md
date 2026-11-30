# Threat model

What is worth stealing or breaking in aHand as it is built now, where the trust boundaries run, who
can attack across each of them, what stops them, and what is left open. It describes the tree as it
stands: Core (`contracts/src/AHandCore.sol`), the SDK and link format (`packages/sdk`, [links](links.md)),
delivery over Nostr (`packages/deliver`, [delivery](delivery.md)), the view server (`apps/view`,
[view](view.md)), the web app (`apps/web`, [app](app.md)) with Privy, the exits (`contracts/exit`) and
the public test deployment ([public test deployment](public-test-deployment.md)).

[Invariants and threat model](20-protocol/invariants-and-threat-model.md) was written for the earlier
Core (`AHandSignals`, `AHandWitness`, a policy admin, XMTP) and is history; where the two disagree,
this page and the code hold.

It describes `main`. The branch `exp/monday`, which `next` moves to next, adds a `SECURITY.md`, the
helper's words under a fresh salt in `Give.dataHash`, and shaker and Safe giver paths in the SDK;
read this page again when it lands.

No professional audit has been done. Before Core goes to a mainnet, one independent engineer reads
it; tools (Slither, `forge lint`, Halmos, Echidna, mutation testing, the invariant campaigns) and
reviews by AI support that reading and do not replace it, and money of people other than the team is
not invited before a paid audit.

It is the input of a security review: the [last section](#where-to-look-first) lists the questions
a search should start from. A finding counts only once it is reproduced, on a local chain or stand,
never on a live system that is not ours.

## What is worth protecting

| # | Asset | Where it lives | Who may use it |
|---|---|---|---|
| A1 | **Rewards** locked in open Hands | Core's balance of each token; one balance serves every Hand in that token | the raiser, to thank a route before expiry; anyone, to refund the raiser at or after expiry |
| A2 | **Pending payouts** | `pending[token][payee]` in Core, inside the same balance | anyone, to send to the payee; the payee, to send anywhere |
| A3 | **A live link's seed** (16 bytes) | the address's fragment, the tab's memory, the messenger it travelled through, browser history | whoever holds it: it signs the next Shake or the Give's key signature |
| A4 | **The keys signature** | produced by the asker's wallet on request; never stored | its holder derives `master`, and from it every root seed and every inbox secret of that account, chain and Core, in every book |
| A5 | **An inbox secret** (one per Hand) | derived from A4; held in memory | its holder reads every answer sent to that Hand and answers as the asker |
| A6 | **A chat key** (one per Give) | the helper's outbox in IndexedDB, in clear | its holder reads the asker's answers to that helper |
| A7 | **The account key** | the person's wallet, or Privy's embedded wallet for email, social and passkey logins | the person; for Privy's wallet, any page on an allowed origin while the session is live |
| A8 | **Privacy** of who asked, who helped, what was asked | the description, the link, relays' logs, the view server's and Vercel's logs, the chain | according to the mode: public, unlisted, dark ([links](links.md#three-modes-and-who-sees-what)) |
| A9 | **The truth of what a screen shows** | the site's code, the RPC it reads, the description behind `dataHash`, the card | the person deciding to raise, pass, give or thank |
| A10 | **The site's code** | GitHub, the npm dependencies, Vercel's build, the `*.ahand.in` domains | whoever can push, publish a dependency, or deploy |

Not an asset any more: the deployer key. Core has no owner, no admin, no upgrade and no switch; it
is deployed at the same CREATE2 address on every chain (`contracts/deployments/84532.json`), so the
key that sent the deployment holds no power over it. The `VERCEL_TOKEN` secret of the
`branch-domains` workflow is part of A10.

## Trust boundaries

```
 messenger / QR / clipboard          ── bearer links (A3) cross here, unencrypted by us ──
            │
 browser ── site code (Vercel, npm, Privy SDK) ── reads the fragment, holds A3–A7 in memory
   │            │                     │
   │            │ CSP: self, RPC, relays, Privy, WalletConnect
   │            ├── public RPC ─────── chain state (A9): untrusted data, trusted only through Core's own checks
   │            ├── Nostr relays ───── wraps for A5/A6: untrusted transport, sees metadata (A8)
   │            └── Privy (auth.privy.io frame) ── custody of embedded keys (A7)
   │
 preview robot ── view server (Vercel Function) ── path and `d` only; never the fragment
 chain ── Core ── calls untrusted token code; trusts only `msg.sender` and signatures
```

| Boundary | Trusted for | Not trusted for |
|---|---|---|
| Core | escrow and route arithmetic exactly as coded; immutable | the quality of help; what a token is worth; who a payee is |
| A token named by a raiser | nothing: it is arbitrary code Core calls | balances it reports beyond what Core measures; liveness |
| The site's code | everything a person sees and signs in the browser; it reads the fragment | nothing: there is no second line inside the browser. The exits and the CLI are the way around it |
| Privy | login, the embedded wallet's key custody and signing | protocol authority; an origin outside `privy.origins` |
| The RPC (`sepolia.base.org` on the test site) | availability | integrity: a lie can mislead a screen, never make Core accept a bad signature |
| Nostr relays | carrying gift wraps | content (encrypted, signed), keeping messages, privacy of who reads |
| The view server | drawing previews from what Core keeps | secrets: it never sees the fragment and holds no key |
| Vercel | hosting the static site and the preview function, deploying every branch | the fragment, which never reaches it |
| Messengers, clipboard, browser history | carrying and keeping links | secrecy of a live link |

## Who attacks

| Attacker | Can | Cannot, by design |
|---|---|---|
| Anyone on chain, front-runners included | call any function, read every event, reorder pending transactions | thank (raiser only), withdraw a payee's money elsewhere, refund before expiry |
| A raiser | choose the token, `payoutGasK`, `minClaimBps`, the words; thank any valid route or none; extend and fund | take the reward back before expiry except by thanking a route; touch another Hand |
| A token deployer | make the token lie, block, rebase, call back, burn gas | reach the balance of another token |
| An earlier holder of a link | sign another next Shake or a Give from the key it held: route branching | change a Shake already signed after it |
| A shaker | choose its payee and margin within the claim it received | push the giver below `minClaimBps` |
| A giver | sign Gives, be a contract (ERC-1271) or an EIP-7702 account | be the raiser's address |
| A relay operator | drop, delay, replay, forge events; log IPs and `#p` keys | read a wrap; make a forged copy count |
| A look-alike or malicious site | read any link opened on it, write another payee into a pass, ask for the keys signature | anything at Core without a valid signature |
| A compromised dependency, Vercel or GitHub account | serve code that reads fragments and signs with a live Privy session | move money held in Core without the signatures that code obtains |
| A preview robot or anyone requesting the view server | send any path and `d`, many times | make it call another RPC or URL (CCIP-Read off, one `VIEW_RPC`) |
| Someone with the device | read IndexedDB, use a live Privy session in the browser | read the vault key out (non-extractable) |
| A network observer | see who talks to the site, the RPC, the relays, Privy | read TLS; see the fragment in a request |

## Threats and what stops them

Each line says what stops the threat today and where that is tested. **Open** marks what is left by
design or not yet answered.

### Core: money

1. **Paying out more than a Hand holds, from another Hand's money.** One balance per token serves
   every Hand. `_payShakers` uses `mulDiv` and gives the giver `reward − Σ margins`, so a thank pays
   exactly `reward`; `refund` pays exactly `reward`; `withdraw` zeroes before it transfers. Tested
   by the stateful invariants in `Core.invariant.t.sol` and `Core.hostile.invariant.t.sol`, and
   symbolically in `Core.symbolic.t.sol` (Halmos, outside `forge test`).
2. **A token that moves another amount than asked.** `_transferIn` and `_transferOut` measure both
   sides and revert on any difference (`InexactTransfer`), so fee-on-transfer tokens are refused at
   raise and a token taking more on the way out cannot drain other Hands. Mocks: `FeeTokens.sol`,
   `OddTokens.sol`, `ReturnsFalseToken.sol`, `NoReturnToken.sol`.
3. **Reentrancy through token hooks or payees.** Every mutating entry point is `nonReentrant`
   (transient storage); state and events are written before the first transfer; `transferOut`
   answers only Core itself. `HookToken.sol` and the hostile invariant run call back from inside
   payouts.
4. **A payee that refuses, blocks or burns gas.** Each payout runs in its own frame with
   `payoutGasK × 1000` gas and never reverts the thank: it lands in `pending` instead. A payout
   starved of gas on purpose by the caller ends pending, which anyone can withdraw to the payee.
   `BlacklistToken.sol`, `ReturndataBombToken.sol`. **Open:** a token that calls its payees lets a
   payee use all its payout gas on every payout; a route long enough can then need more gas than a
   block allows, and the Hand can only be refunded (Core's own `@notice`). The raiser chose the token
   and chooses the route.
5. **Tokens whose balances change by themselves.** A positive rebase leaves surplus nobody can take;
   a negative rebase, a pause, or a blocklist on Core itself leaves the last payouts in that token
   failing and pending. Only Hands in that token suffer. **Open:** Core takes any ERC-20; the app
   lists the tokens it shows (USDC on the test site), and Circle's USDC is upgradeable, pausable and
   can blocklist Core.
6. **Locking money for ever.** `raise` refuses a zero root key and `minClaimBps > 10000`, either of
   which would make a Hand unthankable; an expiry is at most `MAX_EXPIRY_PERIOD` (180 days) ahead.
   `refund` is open to anyone at expiry. **Open:** the raiser may `extend` again and again, each time
   up to 180 days from then; its own money, but helpers wait. A long-lived Hand whose raiser forgets to
   extend it is refunded at expiry, and every route collected for it is dead.
7. **Thank and refund racing at expiry.** `thank` needs `block.timestamp < expiry`, `refund` needs
   `>=`: exactly one is possible in any block.

### Core: signatures and routes

8. **A signature replayed on another Hand, chain, Core or after a reorg.** Every Shake and Give signs
   the Hand's number with its raiser, token, root key, `payoutGasK`, `minClaimBps` and `dataHash`
   (`HAND_TYPEHASH`), so a Hand that took the same number after a reorg with other terms refuses it.
   The EIP-712 domain carries `chainId` and Core's address, recomputed after a fork by OpenZeppelin's
   `EIP712`. Core has the same address on every chain, so the chain id is what separates them. A
   live link with no Shakes carries a pin of the Hand's terms.
9. **Substituting or reordering part of a route.** `routeHash` chains every Shake's struct hash in
   order; the Give names it and the claim left at its end; both the last key and the giver sign the
   same Give. A margin without a payee is refused (`AnonymousMargin`); claims never grow.
10. **Forged or unreadable signatures.** `_signedBy` counts a signature only if recovery succeeds and
    returns exactly the expected key, so the zero address recovery returns for garbage never matches.
    OpenZeppelin's ECDSA refuses high-s signatures; route identity uses struct hashes, not signature
    bytes.
11. **Giver accounts with code.** A plain key or an EIP-7702 delegated account signs with its key;
    otherwise, or if that fails, ERC-1271 decides. `checkGive` asks a contract again on every call, so
    its answer may change, even after the thank. `KeyAccount.sol` and the hostile invariant switch
    actors between plain keys, delegations and wallets. **Open:** an ERC-6492 wrapper travels in the
    link unchanged, but Core does not unwrap it: an undeployed giver account cannot be thanked until it
    is deployed.
12. **The raiser thanking itself.** `GiverIsRaiser` stops only the same address. A raiser can thank a
    second address of its own, which is the same as taking the reward back early along that route:
    shakers on it are paid their margins, helpers on other routes get nothing. Not a breach; nothing is
    owed before the thank.

### Links and the people who hold them

13. **Route branching by earlier holders.** Every key on a route stays able to sign another next
    Shake: a link is a bearer token, and passing it on does not take it back. The raiser picks which
    Give to thank. **Open by design:** exclusive transfer is not claimed. Personal (`addressed`) links,
    which would close it for a hop, are not built yet.
14. **A live link leaking.** The seed sits in the fragment, which no server receives, and
    `Referrer-Policy: no-referrer` keeps it out of referrers. The app keeps it in memory only, except
    across a social login (`sessionStorage`, at most ten minutes, erased on every load) and the locked
    copy in `escrow` (AES-GCM under a non-extractable key, at most a day). Guards:
    `apps/web/tests/guards/secrets.test.ts`, `tests/e2e/guards/hygiene.spec.ts`. **Open:** browser
    history, the messenger's own storage and backups, screenshots, the clipboard and QR photos keep a
    live link as long as they like.
15. **A look-alike site.** A site that is not ours reads every link opened on it, can write another
    payee into a pass, and can ask for the keys signature. The format is public and readable by
    independent code; the exits work without the site. **Open:** nothing in a link binds it to an
    origin.
16. **Phishing for the keys signature (A4).** One EIP-712 signature under the domain `aHand keys`/`1`,
    bound to the chain, Core and the raiser's address, yields every root seed and inbox secret of that
    account on that chain and Core. Its text is its own warning ("I sign this only on a site I trust").
    An account whose signatures do not repeat (most smart accounts, passkeys) gets no master at all.
    **Open:** any origin can ask a wallet for this signature, and Privy's embedded wallet with the lens
    off signs without a window of its own: an XSS, a malicious dependency or a hostile page on an
    allowed origin gets every link of a logged-in asker. To check before a mainnet: whether Privy's
    policies can limit its wallets to calls to Core and `approve` of the token for Core, and that
    Privy's dashboard holds no authorization keys, server wallets or session signers for this app.
17. **A lost device.** Root links can be rebuilt from a new keys signature and the book
    (`tools/ahand.ts recover`); descriptions cannot, since they are never on chain.

### The web app and its supply chain

18. **Code served by the site turning hostile** (a dependency, the Privy SDK, the build, a Vercel or
    GitHub account). That code reads every fragment, holds every secret of the session and can sign with
    Privy's embedded wallet. Mitigations: `script-src 'self'`, no third-party script at runtime, no
    analytics, `frame-ancestors 'none'`, COOP `same-origin`, a locked `bun.lock` installed with
    `--frozen-lockfile`, `exit.html` and `contracts/exit/ahand.sh` to act without the site. **Open:**
    the GitHub Actions are pinned by tag (`actions/checkout@v4`, `oven-sh/setup-bun@v2`,
    `foundry-rs/foundry-toolchain@v1`), not by commit (pinning by commit wants a bot that brings their
    security fixes); the build runs `npx -y bun@1.4.4` from npm. `main` has no `SECURITY.md` and no
    stated channel for reporting a vulnerability; GitHub's private vulnerability reporting is the
    smallest one.
19. **Every branch on an allowed origin.** Vercel builds every pushed branch and `branch-domains`
    serves it at `<branch>.ahand.in`, inside Privy's allowed `https://*.ahand.in`. A page there can
    log a person in and sign with Privy's wallet without a window. **Open:** whether Vercel builds
    branches from forks without approval, and what `VERCEL_TOKEN` can do beyond adding domains. Before
    a mainnet: separate Privy app ids for the test network and for local work, and exact hosts in the
    dashboard instead of `*.ahand.in`.
20. **Words from the raiser shown as truth.** Titles and details are anyone's words; they are shown
    only after matching `dataHash`, which proves the raiser wrote them, not that they are true. The
    view server and the app write amounts only for listed tokens: anyone can deploy a token whose
    `symbol()` says "USDC". **Open:** Unicode tricks (direction overrides, look-alike letters) in titles.
21. **A lying RPC.** It can show a wrong state or wrong terms. A signature made over wrong terms does
    not pass Core, so a lie costs time, not money. Every "now" comes from the latest block, never from
    the device's clock.
22. **The locked copy and the device.** `escrow` protects a dump of storage and a crash, not the
    site's own code. A chat key sits in IndexedDB in clear. Privy keeps its session in this site's
    localStorage: a browser left open is a logged-in account.

### Delivery over Nostr

23. **Forged, replayed or misdirected messages.** A copy counts only once its id and signature verify
    and it opens; a forged copy from one relay does not hide the genuine one from another; each message
    is passed on once; a reader waiting on one Hand checks the Hand named inside. Tests:
    `packages/deliver/tests/wrap.test.ts`, `tests/relay-answers.test.ts`.
24. **Fake answers.** Anyone who knows an inbox key can send to it: the key stands in `d` of a public
    Hand. A fake give link fails Core's checks; a note's text is anyone's words. **Open:** the app keeps
    and shows an envelope that carries no valid Give (a "Not an answer" card with its words), so anyone
    who can write to the inbox can put text in front of the asker; on a public Hand the inbox key is in
    `d` and branches from the root are free. Spam and social engineering in notes are a product
    question as much as a protocol one: answers without a valid Give apart, grouped by branch, people
    the asker knows first.
25. **Metadata.** A relay sees the inbox key a reader filters on, the reader's IP and times, wrap
    sizes (no padding) and counts per key; NIP-42, where asked, would hand it a signed proof of the key.
    None of the recommended relays asks.
26. **Losing answers.** Relays keep events for an unannounced time. "Delivered" needs two
    acknowledgements, on different operators where there are three or more; the outbox keeps publishing
    to the others for a day. A give link can always be sent by any other means.

### The view server

27. **Injection into the page or the card.** Titles go into HTML through `escapeHtml`
    (`apps/view/src/meta.ts`); the card is drawn by satori and resvg from text.
28. **Making it read elsewhere or leak.** One `VIEW_RPC`, only Cores in `VIEW_CORES` on `VIEW_CHAIN`,
    CCIP-Read off, no token call; it never logs the query, so never `d`.
29. **Cost.** Every robot fetch reaches the function (no `s-maxage`); readings are kept five seconds
    per path and `d`, cards by what they show (2 048 or 32 MiB). **Open:** many distinct Hands, `d`
    values, languages and themes each cost a chain read and, for a new card, a drawing; there is no
    rate limit of our own.

## Signals (planned)

Signals is not in this tree: no branch carries its code, and Core neither knows of it nor needs it.
What follows is the design the whitepaper draft describes (`docs/whitepaper/whitepaper.en.md` on the
branch `exp/whitepaper`, version 0.1: sections 3.3, 4.6, 5.2, 5.3 and appendix A), read as a threat
model, so that the contract is written against it. Its gas figures were measured on code outside
this repository. When the code lands, every line below becomes a claim to test.

### What Signals adds

- **🙏 and 🙌, by proof.** Anyone brings a Hand's number and the five fields of its thanked Give;
  Signals recomputes the Give's hash and compares it with `thanks(handId).giveHash` in Core. On a match
  it mints, once per Hand, a 🙏 to the raiser and a 🙌 to the Give's `signer`. Free apart from gas.
- **👍 from a donation.** After a thank the raiser may donate, once per Hand and only the raiser, at
  least 1% of the reward and not zero, to a listed donee. A donation in any token is swapped by Signals
  itself through Uniswap v3 or v4 into the measure (USDC today); what reached the donee is counted and
  split in half between the raiser and the giver. An address's 👍 is
  `U(a) = floor(sqrt(D_a))`, with `D_a` the whole dollars counted for it, so `Σ U ≤ Σ D`: the network
  never holds more 👍 than dollars that reached donees.
- **👍 and 👎 to another account (the next step).** Paid only from one's own earned 👍; a 👎 weighs what
  its author burned; a 👎 from zero is an opinion without weight. How received 👍 show in `balanceOf` is
  open (option B, earned plus the root of received, is recommended).
- **An owner.** It keeps the list of donees, can change the measure (announced by an event) and the
  picture contract, never touches balances, and can give these rights up for good. Later, a vote.
- Signals cannot be transferred.

### New assets

| # | Asset | Who may use it |
|---|---|---|
| S-A1 | **The $1 floor of a 👍**: every 👍 stands for at least one dollar that reached a listed donee | nobody may mint a 👍 without that dollar |
| S-A2 | **Donations in flight**: the raiser's tokens while Signals pulls, swaps and forwards them | the raiser's chosen donee only |
| S-A3 | **Allowances given to Signals** by raisers who donate | Signals, for the donating raiser's own call only |
| S-A4 | **The owner's key**: the donee list, the measure, the picture contract | the owner, until it gives the rights up |
| S-A5 | **The truth of 🙏 and 🙌**: one each per thanked Hand, to its raiser and its Give's signer | nobody may mint them for another Hand, another Core or twice |

### Threats

30. **Minting 🙏 🙌 for a Hand that was not thanked, or twice, or for another Core.** The proof must
    rebuild the Give's hash with Core's own domain and the Hand's terms read from Core, against one
    immutable Core address; the processed flag must be set before any mint. **Open:** the whitepaper
    leaves who gets the 🙏 when the raiser is a contract (a pledge, milestones) to be decided before
    deployment; whoever brings the proof must not be able to choose the recipient.
31. **Counting more dollars than reached the donee.** Counting the donee's balance of the measure
    before and after is exact only if nothing else can move that balance in between. **Open:** a token
    or a Uniswap v4 hook on the swap path runs code mid-call; a nested donation, or a plain transfer to
    the donee from that code, would be counted twice or credited to the wrong Hand. Signals needs a lock
    across the whole donation and a measurement that a callback cannot widen.
32. **Swap callbacks pulling other people's money.** A Uniswap v3 `swapCallback` that does not check
    that the caller is the pool Signals itself opened, or a v4 `unlockCallback` that does not check the
    `PoolManager`, lets anyone call it and spend whatever allowance raisers gave Signals. The classic
    loss in contracts that swap. Signals should also pull from `msg.sender` only, never from an
    address a call names.
33. **Tokens left in Signals.** Swap dust, a refund from a partial fill, or an unsolicited transfer
    must not be claimable by the next caller nor counted as anyone's donation; each donation should end
    with Signals holding what it held before.
34. **Making a 👍 cheap through the swap.** The raiser picks the token, the pool and the path. Their own
    token with their own pool gives no more 👍 than the dollars that arrived (the whitepaper measured
    this on a copy of Base); a sandwich costs the raiser, not the floor. **Open:** an attacker who
    controls the donee, the pool and the measure's price at once.
35. **The owner (S-A4) as the root of the floor.** A donee that rebates a fraction `ρ` lowers the price
    of a 👍 to `(1−ρ)` dollars; a donee in a farmer's hands makes 👍 free. Changing the measure to a
    token the owner controls would count worthless "dollars". Changing the picture contract changes what
    every wallet and marketplace renders for every Signal (SVG and metadata are a script vector there).
    **Open:** no delay between announcing and applying a change; the vote that should replace the owner
    must not be counted in `balanceOf` (the whitepaper names that the worst rent).
36. **Rounding into extra 👍.** `Σ U ≤ Σ D` holds only if every donation is counted in whole dollars of
    the measure and each half is floored before it is added; a remainder carried or rounded up per
    donation, or a measure whose decimals change with the measure, breaks the floor.
37. **Transfers through the back door.** Non-transferable means no `transfer`, no `transferFrom`, no
    approval that does anything, no batch path, and no receiver hook that a recipient can use to refuse
    a mint (a mint that reverts would let a raiser deny a giver its 🙌).
38. **Spending received 👍.** 👍 and 👎 to another account must come from earned 👍 only, forbid a self
    target, and leave the total of earned 👍 no larger than before; a received 👍 must never be spendable,
    or endorsement chains multiply.
39. **Signals reaching into Core.** Signals only reads Core; Core never calls Signals. A bug in Signals
    must not be able to move a Hand's money or delay a thank. This holds by construction while Core stays
    as it is; the whitepaper's proposal to store the Give's signer in Core (section 5.3) is a change to
    Core and is decided before Core is frozen.
40. **Reading 👍 as trust.** A count of 🙏 🙌 is inflated by thanking one's own second wallet for $0.0034
    on Base; a 👍 says only that a dollar reached a donee. An app that ranks people by them builds the
    global score the whitepaper rejects and creates the rent that makes farming pay. A product rule, not
    a contract one.

### Before Signals ships

1. Swap callbacks: who may call them, and from whom tokens are pulled.
2. Reentrancy across a donation through tokens and v4 hooks; double counting of the donee's balance.
3. `Σ U ≤ Σ D` as a stateful invariant, with donations in odd amounts, odd decimals and many addresses.
4. The proof of a thank against a Core on another chain, a reorged Hand, and a Hand thanked by a
   contract raiser.
5. Every way a Signal could move or be refused.
6. What the owner can do in one transaction, and whether a delay or the renouncement covers each power.

## Out of scope

- The quality of help and whether a thank is fair: Core settles signed facts, not disputes.
- Sybil resistance: one person may hold many addresses on a route.
- Privacy against the chain: raiser, token, reward, dates, root key and `dataHash` are public in
  every mode; dark is not encryption.
- Attacks on Privy, Vercel, WalletConnect, the relays or the RPC themselves; only what reaches them
  through our code counts.
- `packages/subgraph`, `infra/anvil` and `infra/seed`, which were written for the earlier Core and are
  not built ([docs index](README.md)).
- Base mainnet, where Core is not deployed.

## Where to look first

Questions for a search, most money first. Each is a hypothesis until it is reproduced.

1. **Solvency under odd tokens.** Can any sequence of raise, fund, thank, refund and withdraw across
   Hands sharing a token leave Core owing more than it holds, with a token that rebases, pauses,
   blocklists Core, or answers `balanceOf` differently inside and outside a transfer?
2. **Gas at the edge.** The longest route `passesLeft` allows, with each payee burning all its
   payout gas through a hooked token: does `thank` fit in a block? Does the 63/64 rule let a raiser
   starve chosen payees on purpose, and does `withdraw` always recover them?
3. **Route verification.** Any Shake list or Give that `checkRoute`/`checkGive` accept but that does
   not chain from the root key, or a claim arithmetic case (`claimBps`, `nextClaimBps`, `minClaimBps`
   at 0 and 10000) where the giver gets less than the minimum.
4. **Account signers.** EIP-7702 delegated accounts whose delegation changes between `checkGive` and
   `thank`; ERC-1271 wallets that answer differently on the second call; 23-byte code that is not a
   delegation.
5. **The link reader.** `packages/sdk/src/link.ts` against malformed, oversized and non-canonical
   input; differences between the TypeScript, Python and Go readers of `link-vectors.json`.
6. **The keys signature.** Every place the app asks for it; whether any other site's typed data can
   collide with it; whether a page on another `*.ahand.in` branch can obtain it silently through
   Privy.
7. **Where a seed can land.** Every write to `sessionStorage`, IndexedDB, the URL bar and
   `history.replaceState`; the ten-minute carry across a social login; the sweep of `escrow`.
8. **Rendering.** Titles, details, notes and give links in the app: HTML, URLs, Unicode direction
   marks; the card and meta tags in the view server.
9. **The raise receipt.** The app finds its Hand by a `Raised` from this raiser with this root key
   and description (`apps/web/src/wallet/effects.ts`): can another raise, in the same block or
   after a reorg, make it take another Hand's number?
10. **The pass screen.** Whether the payee written into a Shake can differ from the one shown.
11. **Build and deploy.** Fork pull requests and Vercel, the scope of `VERCEL_TOKEN`, actions pinned
    by tag, `npx -y bun@1.4.4` at build time, Privy's allowed origins against `privy.origins`.
12. **`exit.html`.** Its CSP allows any `https:` RPC the reader types: what a hostile RPC can make it
    show or have signed.
