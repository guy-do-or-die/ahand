# Reviews

What has been checked of aHand's contracts and app, by whom, on which commit, and what came of it.

**No professional audit has been done.** No audit firm has read aHand's code. Every review below
was made by an AI model or a tool, and none of them is an audit, whatever the service is called.
A review by an independent engineer, a person, is pending; its findings and our answers will be
added here.

How to check a line: each review names the commit it read, and a public report where there is one.
A report without a link is not published; its findings are told here, and the tests named answer
them in this tree. A test named `…_pinned` or `test_accepted_…` fixes a behaviour that is meant;
[limits](limits.md) says why.

## The code reviewed

`contracts/src` as this tree has it. A docs test holds these hashes to the files.

| File | SHA-256 | Same bytes since |
|---|---|---|
| `contracts/src/AHandCore.sol` | `395ef0877acfa8f74785d467249ade81fb3a438cff78e3963bbbdaab5898ef99` | [`908dee06`](https://github.com/guy-do-or-die/ahand/commit/908dee06), 2026-12-05, but for the compiler's version |
| `contracts/src/AHandTip.sol` | `3802ee44c2dcbeb5cbf4823155f1d5ce6207525d90f15793a13eb3c879609b75` | [`908dee06`](https://github.com/guy-do-or-die/ahand/commit/908dee06), 2026-12-05, but for the compiler's version |
| `contracts/src/AHandSignals.sol` | `37a5a72ba6bc1ba75eb6f2ddffc00230adeea25dc10836222d02b861db258806` | 2026-12-20: declarations in the order of a Hand's life, shorter comments; since then only the compiler's version |

On 2026-12-22 the one line that names the compiler changed in every contract, from 0.8.35 to 0.8.39,
the version with fewer known bugs. The two versions make the same code of these contracts, byte for
byte, except the metadata at its end, which names the version and the sources: so the addresses
changed and the behaviour did not. Before it the hashes were `d8de67d9…` for Core, `6e887f49…` for Tip
and `d27bc89b…` for Signals, and those are the files the reviews below read.

The last change of 2026-12-20 to Signals moved its declarations and shortened its comments, and
nothing else: with the comments stripped, its 153 declarations are the same ones as in
[`b464bede`](https://github.com/guy-do-or-die/ahand/commit/b464bedee), where the file's hash was
`69ba1389…`, and its ABI is the same. The checks of that day below read the file before this change,
unless they say otherwise.

So every review from 2026-12-05 on read the Core and the Tip this tree builds, but for that line. No
outside review has read the Signals this tree has: the scan of 2026-12-17 read the code before both
changes of 2026-12-20, the one to `downRaiser` and the one that added `mintRaise` and `mintShake`,
and the older ones read the version before
[`c4343504`](https://github.com/guy-do-or-die/ahand/commit/c4343504), where `addDonee` began to
refuse Core.

## Outside reviews

Most recent first. "Found" counts what the report itself called critical, high, medium and low.

| Date | Commit | Who | What it read | Found | What came of it | Report |
|---|---|---|---|---|---|---|
| 2026-12-17 to 19 | [`07aa7c7a`](https://github.com/guy-do-or-die/ahand/commit/07aa7c7a) | TestMachine (Azimuth), an AI scan | Signals | 2 low, 3 informational. Its own second pass had lowered three of them, from critical, high and medium | Low: the comment on `Donated` did not say in what unit `reached` is; the comment was corrected. Low, first medium: a reply passes on another Hand with the same number and data after a reorganisation; meant ([limits](limits.md#26-a-reply-names-a-hand-by-its-number-and-its-data-not-by-its-raiser), `test_oda1280_L4_aReplyOnATwinMarksOnlyTheCopier`). Informational, first critical: a stranger spending a donor's allowance through `unlockCallback`; false, and withdrawn by the scan itself in another entry (`testFuzz_unlockCallback_refusesAnyoneElse`). Informational, first high: the 1 % room of Downs counted in mixed units; false (`testFuzz_down_weightIsWhatWasPaid_18decimals`). The code did not change | not published |
| 2026-12-15 | [`f2cf2a14`](https://github.com/guy-do-or-die/ahand/commit/f2cf2a14) | DeepSeek, an AI model (deepseek-v4.1-flash in OpenCode) | all contracts, Signals most | 0 critical, 0 high, 1 medium, 1 low | Medium: the Signals on Base Sepolia is an earlier build; the deployment record already said so, and one page that said otherwise was corrected. Low: `addDonee` took Core's address, where a donation would stay for good; refused since `c4343504` (`test_addDonee_neverCore`) | not published |
| 2026-12-15 | [`f2cf2a14`](https://github.com/guy-do-or-die/ahand/commit/f2cf2a14) | TestMachine (Azimuth), an AI scan | Core and Tip | 1 low, 1 informational. The scan stopped when its credits ran out, so it is partial | Low: a token that calls its payees, with the largest gas per payout, can starve a refused payout; meant, the raiser chooses both (`test_oda1278_L5_hugePayoutGasLetsOnePayeeTakeTheThank_pinned`). Informational: a precompile passing as a wallet's signature; false (`testFuzz_signer_nobodyElseSigns`). Nothing changed | not published |
| 2026-12-14 to 15 | [`60a234af`](https://github.com/guy-do-or-die/ahand/commit/60a234af), [`3e7f84c8`](https://github.com/guy-do-or-die/ahand/commit/3e7f84c8); rechecked on [`03062393`](https://github.com/guy-do-or-die/ahand/commit/03062393) and [`e389f35e`](https://github.com/guy-do-or-die/ahand/commit/e389f35e) | an agent on an OpenAI GPT model, in Codex | all contracts, the app, the deploy scripts; it ran the code | In Core and Tip, none. On `3e7f84c8`, in the app, the scripts and Signals: 1 high, 5 medium, 2 low | High: the page for taking money out without the site could send to the address before an edit; fixed. Medium and low: a tip told as failed when it went through, a tip in an unknown token shown in dollars, a deploy script leaving a half-written record, Signals' reply and Down screens; fixed and rechecked, the last small ones fixed in [`a3b14e4b`](https://github.com/guy-do-or-die/ahand/commit/a3b14e4b) after the recheck. One stays as trust in Signals' owner: a change of the measure (the comment above `AHandSignals`) | not published |
| 2026-12-05 | [`908dee06`](https://github.com/guy-do-or-die/ahand/commit/908dee06) | AuditAgent (Nethermind), an AI scan | all contracts | 1 low, 1 low it set aside itself | Low: a giver's donation and an author recorded later; the rule changed so the order of recording no longer matters (`test_donate_theGiverMayDonateToTheOneWhoAsked`). Set aside: Core or Tip named as a payee keeps that share for good; meant in the contracts (`test_auditagent1_E01_tipAsGivePayeeKeepsTheShare_pinned`), and the SDK and the app refuse Core, Tip and Signals as payees (`packages/sdk/src/payee.ts`). Its report says it is not a Nethermind audit | not published |
| 2026-12-03 | [`bdd6de08`](https://github.com/guy-do-or-die/ahand/commit/bdd6de08), an earlier Core, Tip and Signals | One Dollar Audit, AI agents that read the code without running it: job 1279 Core, 1281 Tip, 1280 Signals, 1278 how they rely on each other | all contracts | 0 critical, 0 high, 1 medium (in two reports), lows in each | Fixed: Core 1279 L3, `withdraw` was all or nothing and now pays in parts; Tip 1281 L3, a route that could be thanked could be too heavy to tip; Signals 1280 M1, L4 for an author's consent, L8. Every other finding is meant and pinned by a test named after it, `test_oda1279_…`, `test_oda1281_…`, `test_oda1280_…`, `test_oda1278_…` | [1279](https://onedollaraudit.com/audit/1279), [1281](https://onedollaraudit.com/audit/1281), [1280](https://onedollaraudit.com/audit/1280), [1278](https://onedollaraudit.com/audit/1278) |
| 2026-11-19 | [`098bd75`](https://github.com/guy-do-or-die/ahand/commit/098bd75), an earlier Core | AuditAgent (Nethermind), an AI scan | Core | nothing | Nothing changed | not published |
| 2026-11-19 | [`a4ef165`](https://github.com/guy-do-or-die/ahand/commit/a4ef165), an earlier Core | One Dollar Audit, job 1262 | Core | 0 critical, 0 high, 3 medium, 8 low | No defect: each medium and low was a limit already chosen ([limits](limits.md)) | [1262](https://onedollaraudit.com/audit/1262) |

## Our own checks

Not independent: written and run by the project, most of them with AI agents. Each can be run from a
clone; [evidence](evidence.md) says what each shows and what it does not.

| Check | Where | How to run it |
|---|---|---|
| Unit, fuzz and invariant tests, with hostile tokens | `contracts/test` | `bun run test:contracts`, in the gate |
| Attacks written by agents hunting for flaws in Core and Tip, as tests | `contracts/test/Checks.core.attack.t.sol`, `contracts/test/Checks.tip.attack.t.sol`, `contracts/test/Tip.attack.t.sol`, `contracts/test/Core.hostile.invariant.t.sol` | the same |
| Symbolic checks: some rules for every value of their arguments | `contracts/test/Core.symbolic.t.sol`, `contracts/test/Tip.symbolic.t.sol`, `contracts/test/Signals.symbolic.t.sol` | by hand with [Halmos](https://github.com/a16z/halmos) ([evidence](evidence.md)) |
| A second fuzzer on `withdraw` | `contracts/test/echidna/CoreWithdraw.echidna.sol` | by hand with [Echidna](https://github.com/crytic/echidna) ([evidence](evidence.md)) |
| Static analysis | the contracts | by hand with [Slither](https://github.com/crytic/slither), in `contracts`: `slither . --filter-paths 'lib\|test\|script'` |

Slither 0.11.6 on 2026-12-18, and again on 2026-12-20 on the sources in the table above, with the same results and one more: no result is a defect. The high and
medium ones were read one by one. The new one, a medium, says that `mintRaise` leaves out part of what Core's
`hands` returns: it needs the raiser alone. Its three "high" results, in Signals' swaps, flag that the fund's balance is read
before and after a call out: that is how Signals counts what reached the fund, every entry of
Signals takes its lock, and the count is the less of what the swap paid and what the balance grew by.

On 2026-12-20 two AI agents (Claude Fable 5.2) read Signals, with `mintRaise`
and `mintShake`, on [`bc32e479`](https://github.com/guy-do-or-die/ahand/commit/bc32e4792): one the
Signals it mints, the signatures and the owner's rights, the other donations, swaps, Downs and the
deploy script. The project ran them, so this is not an outside review. They found nothing critical,
high, medium or low, and the contract did not change. Of what they noted, two are worth knowing. A
Down on a giver may be paid to the Hand's own raiser, if Signals' owner listed that raiser as a
donee. A signed consent to a 🤝 names the Shake's place, so it stops serving if a Shake is put
before it; the one who passed the Hand on can still take the 🤝 by their own call. Core, Tip, the SDK
and the app were not part of it, and neither Halmos, Echidna nor Slither was run again for it.

On 2026-12-21 and 22 the contracts as they go to Base, [`589f49b9`](https://github.com/guy-do-or-die/ahand/commit/589f49b9f), were read three times
more. The project ran all three, so none is an outside review, and no contract changed.

- Gemini, on 21 December, wrote tests of its own and found no defect.
- DeepSeek (deepseek-v4.1-flash), on 22 December, read them, ran the tests that need no network and
  found nothing. It wrote no test of its own, so this one weighs little.
- Eight AI agents (Claude Opus 5.6), on 22 December, each took a part and tried to break it with
  tests of its own, some on a fork of Base with real USDC, the two funds, a Coinbase Smart Wallet, a
  Safe and Aave's aUSDC. Two more tried to refute what they reported. No defect in the contracts.
  Five remarks stand. Three are now in [limits](limits.md): a helper that is a contract account can
  stop confirming its answer (7), a list of data too long for a 👎 to show (27) and a route too long
  for a plain call to take its 🤝 (28). The app no longer promises a 👎 on a Hand with such a list.
  Two were about the deploy scripts, which now refuse an owner's address with a wrong checksum, and
  say what is left to run after a stop at Signals.

The compiler's [list of known bugs](https://github.com/ethereum/solidity/blob/develop/docs/bugs.json)
names three for 0.8.39. Two need a way of building that is not used here: the pipeline through the
intermediate representation (`NestedSubassemblyOffsetTruncation`) and the old ABI coder
(`ABIDecodeStaticArrayMemoryAliasing`). The third sits in one step of the optimizer
(`UnusedStoreEliminatorStaleOverlap`): built without that step, all four contracts come out as the same
bytes, so the bug did not touch them.

## Not done

- A professional audit.
- The independent engineer's review: pending.
- Signatures from real wallet apps tried against Core, beyond Coinbase Smart Wallet and Safe 1.4.1.
- A review of the app and the SDK by anyone but AI agents.

## Report a vulnerability

[SECURITY.md](../SECURITY.md).
