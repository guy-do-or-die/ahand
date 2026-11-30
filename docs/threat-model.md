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

## Signals (in progress)

Signals is not in this tree. It is being written on a branch that is not pushed yet
(`contracts/src/AHandSignals.sol` and `AHandSignalsMeta.sol`, with unit, symbolic and Base-fork swap
tests), as the first contract on Core's seams: it reads `hands()`, `thanks()`, `checkRoute`,
`checkGive` and `pending`, and Core never calls it. The whitepaper draft (branch `exp/whitepaper`,
section 3.3) describes it for readers. This section records the design as decided on 30 November
2026 and the attacks already tried against it; when the branch lands, each line is a claim to test
against the code.

Core is not frozen either: a change not yet deployed keeps the Give's signer, its claim and the
number of Shakes in `thanks()`, so Signals and readers need not trust the five Give fields a caller
brings. Core and Signals would then be deployed together.

### What Signals does

- **Receipts by proof, free.** `mintThank(handId, give)`, by anyone: Signals rebuilds the Give's hash
  and compares it with `thanks(handId).giveHash`; on a match it mints, once per Hand, 🙏 to the
  raiser and 🙌 to the Give's `signer` (not its payee). A 🙌 alone (`mintGive`) is being added. ✋ for
  raising and 🤝 for a shaker are decided as free receipts too and not built; 🤝 needs the shaker's
  consent, never a default.
- **👍 from a donation.** `donate` (a Hand in the measure), `donateV3` and `donateV4` (any other
  token, swapped through Uniswap into the measure, Circle's USDC at first): only the raiser, only on a
  thanked Hand, once per Hand, at least 1% of the reward and not zero, counted in the Hand's token
  before the swap, to a listed donee that is not the raiser. What reached the donee is counted in
  millionths of a measure token; the raiser gets `c − ⌊c/2⌋`, the Give's signer `⌊c/2⌋`. An account's
  👍 is `floor(sqrt(whole measure tokens credited to it))`, whole units only, so no account set holds
  more 👍 than whole tokens that reached donees. A donation also mints 🙏 and 🙌.
- **Swaps.** v3: Signals builds the path itself (Hand token, an optional middle token, the measure;
  recipient the donee) and approves exactly `amount`; it reverts if any allowance is left or if the
  router's balance of the middle token changed. v4: `PoolManager.unlock` and `unlockCallback`,
  accepted only from the PoolManager; exactly `amount` in per pool; the credit is exactly what `take`
  paid. The credit in v3 is the smaller of the router's output and the donee's balance growth. The
  caller sets `minOut`; there is no deadline. Any v4 hook is allowed, and its `hookData` comes from the
  caller.
- **The owner.** OpenZeppelin `Ownable2Step` (a multisig is intended): add or disable donees (a
  record never changes its address and a disabled id never returns), set the measure, set the
  metadata contract (which answers `uri` and `name` by static call). It cannot touch balances, pause or
  upgrade. `renounceOwnership` freezes all three powers for good. No delay on any of them.
- **Non-transferable.** Transfers and approvals revert `Soulbound()`; no ERC-1155 receiver callback on
  mint, on purpose, so a raiser's contract cannot refuse the helper's 🙌.
- **Not built:** 👍 and 👎 to another account, paid only from one's own earned 👍 (a 👎 from zero is a
  record of opinion); how received 👍 show (`balanceOf` as a sum, with `earnedOf` and `receivedOf`
  beside it, or the root of what was received) is open.

### New assets

| # | Asset | Who may use it |
|---|---|---|
| S-A1 | **The floor of a 👍**: each 👍 stands for at least one whole measure token that reached a listed donee | nobody may mint a 👍 without it |
| S-A2 | **Donations in flight**: the raiser's tokens between the pull and the donee | the chosen donee only |
| S-A3 | **Allowances** raisers give Signals, and tokens a router or Signals happens to hold | nobody but the donating raiser's own call |
| S-A4 | **The owner's key**: donees, measure, metadata | the owner, until it renounces |
| S-A5 | **The truth of receipts**: one 🙏 and one 🙌 per thanked Hand, to its raiser and its Give's signer | nobody may mint them for another Hand, another Core or twice |

### Threats

Closed in the code on the branch, to be shown by its tests:

30. **Pushing someone else's money to the donee mid-swap** (a token's code calling
    `Core.withdraw(USDC, donee, donee)` during the swap, so the donee's balance grows by more than the
    donation): the credit is the smaller of output and growth in v3, exactly `take` in v4.
31. **A path that ends somewhere else** (raw path bytes that look like "ends in USDC" while the router
    pays another token): Signals builds the path.
32. **Partial fills.** On one pool, tokens and allowance stuck in Signals; on the second pool, the
    middle token left in the router for anyone to `sweepToken` while the donation still counted:
    `InexactSwap` on any allowance left or any change of the router's middle balance; `forceApprove`.
33. **`exactInput(0)` swaps the router's whole balance:** zero donations are refused on every path.
34. **Donees the router rewrites** (`address(1)`, `address(2)`): refused at listing.
35. **The raiser as donee**, which through a swap would pay the raiser and earn 👍: refused.
36. **Fee-on-transfer, late or receive-only fees:** both sides of every pull are measured.
37. **A foreign `unlockCallback` or a nested `unlock`:** refused.
38. **Reentering a donation from a token's hook:** a transient lock.
39. **Repointing a donee while a donation is in flight:** donee records are immutable.
40. **Fractional 👍** (one dollar over 100 wallets giving 10): whole units only.
41. **A raiser's contract refusing the helper's 🙌:** no receiver callback.

Accepted, with the reason:

42. **The owner lists a donee it controls, or a donee rebates.** A 👍 then costs `(1−ρ)` dollars, or
    only gas. The donee list is the whole of the floor; trust in the owner (a multisig, a public list)
    is the boundary. Custodial donees (a fund behind a 2-of-2 Safe with a fee) are shown as such.
43. **The owner changes the measure** to any token, with no check and no delay: no power beyond listing
    its own donee. A delay is left for when a vote replaces the owner. That vote must not be counted in
    `balanceOf`: capturing it would cost as much as all honest accounts hold.
44. **The metadata pointer.** A stolen owner key repaints every holder's picture and name; metadata is
    a script vector in wallets and marketplaces. It cannot affect minting or balances.
45. **Hostile v4 hooks and pools of the raiser's own choice.** Any fee within `minOut`, gas burned at
    the donor's cost, dust to the donee while the threshold passes in the Hand's token: the threshold
    binds only the honest; the credit stays what arrived.
46. **Sandwiches** cost the raiser, not the accounting; `minOut` protects, no deadline.
47. **USDC's own powers.** A blocklisted donee makes every path revert; a blocklisted Signals means no
    Hand in USDC earns 👍 again; USDC is an upgradeable proxy.
48. **Splitting and second wallets.** The square root favours splitting (K 👍 across fresh addresses
    cost about K dollars, on one address about K²); thanking one's own second wallet gives √2 more 👍
    by the half split, and on record looks exactly like an honest choice. Nothing in Signals separates
    them; whole units keep a dollar per 👍.
49. **A WETH Hand while the router holds ETH** reverts `InexactSwap`, and anyone can cause it;
    `refundETH` clears it.

Open:

50. **Reentering `mintThank` or `mintGive` during a donation.** They are outside the lock; the reading so
    far is that only the event's operator changes. Not tested.
51. **The giver as donee** gets the money and half the credit. A listing rule, not yet written.
52. **A throwaway signer.** When the Give was signed by a one-time key, 🙌 and half the 👍 land on a key
    nobody keeps. Minting from the helper's main wallet links it to that key.
53. **Contract raisers and authors.** Today a plugin contract gets the 🙏 and half the 👍. Letting any
    raiser name an author lets a passer-by mint first; the proposed fix (the author named in `dataHash`
    consents by call or by signature) had replay across twin Hands and two askers in its first form.
54. **Received 👍.** Counted linearly, 100 fresh addresses with a dollar each give 100 visible 👍; the
    root of received makes K visible 👍 cost about `K²/2`, but leaves raw counts beside the root for
    readers to add wrongly, and 👎 linear against 👍 by root is asymmetric.
55. **The giver's own donation.** Every variant kept the dollar floor except paying into the donee;
    none helps against a dishonest raiser.
56. **A failing `mintThank` inside a batch** reverts the thank with it: keep minting out of the thank's
    batch.
57. **Reading receipts as trust.** A count of 🙏 🙌 is inflated by thanking one's own second wallet for
    $0.0034 on Base; a 👍 says only that money reached a donee. An app that ranks people by them builds
    the global score aHand rejects. A product rule.

### Before Signals ships

1. Push the branch, and run its fork tests and the invariant `Σ 👍 ≤ Σ whole tokens to donees` in CI
   with odd amounts, odd decimals and many accounts.
2. A test for item 50, and decisions on 51 to 55.
3. Core's `thanks()` change and Signals' proof against it, against a reorged Hand and against a Core on
   another chain.
4. What the owner can do in one transaction, and whether the multisig, a delay or the renouncement
   covers each power.
5. The metadata contract's output, as untrusted markup, in every place that renders it.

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
