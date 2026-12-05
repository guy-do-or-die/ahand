# aHand mod: the weekend plan

ETHGlobal Agentic Markets, Continuity track, 5–6 December 2026; submission on Sunday 6 December,
17:00 UTC. This is a cleaned summary of the build's specification: the decisions, the ladder of
steps with their cut lines, and who built what. The full specification and the research behind it
(six scouting reports, a merged design, five red-team reviews) stay in the project owner's private notes;
nothing here quotes them word for word.

The agent is called **the mod**: the raiser's own moderator, which holds answers for moderation,
checks them against the raiser's rule, sorts them, filters spam and, when asked after the deadline,
awards the best passing answer. Its code is `apps/mod`; a Hand's description names it
`mod.ahand.eth`.

## The problem

aHand pays whoever helps only when the raiser says thanks, after reading the answer. A raiser can
read the answer, let the Hand run out and take the reward back. On chain that looks honest. For
the most valuable kind of Hand, finding a person, the answer is the whole value: once read, it
cannot be returned.

## The idea

In an opt-in guarded Hand, answers are sealed not to the raiser but to the raiser's mod, an
agent in a TEE. The mod checks each answer against a rule the raiser fixed at the raise, with hidden
facts (a pet's name, a flat number) compared by code, and shows the raiser only content-free cards.
The raiser picks; one transaction pays the helper and everyone on the route; only then the words
open. If the raiser vanishes, the mod awards the best passing answer after the deadline: in this
build on request (`tools/guard.ts award`), with a timer planned for step C4.

What it closes: reading for free. What it does not: making anyone pay (a refund stays possible),
proving identity ("passed" means "knows the fact"), and spam of answers that can't be checked.

## Decisions taken before the build

1. **A guard clone per person, with payout by the agent at the deadline.** The raiser's guard
   raises in Core; Core is unchanged. The guard thanks on the raiser's EIP-712 Pick or on the mod's
   Award after the deadline, never on anything else.
2. **Hidden facts are separate fields, checked by code.** The model never sees their values; it can
   only veto a pass.
3. **The owner off the critical path.** Sessions push the integration branch and deploy the test
   CVM. The owner's own keystore sends the ENS set-up and the guard factory's deploy (there is no
   separate admin key), and the owner enters the API key. The owner of `ahand.eth` stays the root
   of `mod.ahand.eth`; nothing is renounced.
4. **How much ENS.** A subtree for the agent (`mod.ahand.eth`) and one name per guarded Hand, a
   public role graph, ENSIP-26 records and an ENSIP-25 link to ERC-8004. No custom resolver and
   no names for users: ENSv2 already gives each name its own resolver, and user names do not help
   the problem.

Taken by default and open to change: `minClaimBps ≥ 8000`; the mod's keys only in RAM (a restart
refunds open guarded Hands); the salt revealed to the raiser; only public guarded Hands at first;
cards only for the raiser; the model through Phala's confidential gateway with Venice as a reserve;
operator mode only on the stand; a daily model budget; the test personas' Pick through the CLI.

## The ladder

| Step | What | Done when |
|---|---|---|
| C0 (required) | guard clone and factory with tests; the mod with code only (sieve, fields, cards, counters, `Held`, Pick relay, Award on request, reveal, `ahand.instance`); the guarded give screen; a minimal raiser's page; the CLI; two test Hands; the mod's ENS records read at run time; the J_id revert | one guarded Hand paid through the CLI on the stand |
| C1 | the CVM with the full `/v1/attest` from its first image; OS measurements pinned from that deploy; the quote checked in the browser | line 3 of the helper's check green on the live CVM |
| C2 | the model as a veto; one real call; the printed evaluation | a call with a receipt; the 3×3 matrix and cost per answer |
| C3 (cut, [below](#what-was-cut-and-why)) | the AHandSpawner; a name per Hand (`h11155111-a04fbac5-7.mod.ahand.eth`); status only through the name once it exists | the name resolves live; a removed name is a refusal |
| C4 | the Award timer; Pick over Nostr; the helper's app re-sends the words; restart checks | a scenario on a fork |
| C5 | ERC-8004 and ENSIP-25 both ways; a scenario in the demo engine | the link resolves; the SDK checks it |
| C5a (optional, cut first) | the rule names a person by an ENS name they hold, with a signed consent | two cards live: the named person and an impostor |
| C6 | the raise form; unlisted Hands; prechecks; receipts | — |

**Never cut:** the guard's reverts; words only after `Thanked` with the hash checked; the
`invalid MAC` shot; the live ENS panel with a live refusal; the person search; one real model call;
the printed evaluation (at least in code-only mode); the limits slide.

**Cut lines (UTC, Saturday into Sunday):** guard not passing on a fork of Base Sepolia by 16:30 →
C0 without the clone. C0 not paid end to end by 20:00 → cut C4–C6 and C5a. No CVM with full attestation by 21:00 →
C1 out, operator mode labelled as such, the live link read-only. No model key by 21:00 → the one
real call through the reserve. C3 not live by 01:00 → ENS stays at the agent's subtree, roles,
log and discovery. C5a not live by 04:00 → cut. The freeze (≈06:00) first checks
what it locks (the spawner's key, endpoint, registry, role, Core and label against the ENS name),
then writes the allowed compose hashes to `ahand.compose` and freezes the spawner; after it
nothing new.

## What was cut, and why

- **The ENS names.** The per-Hand names (C3), the mod's records read from `mod.ahand.eth` at run
  time and the freeze that would write the allowed compose hashes there are in the tree and
  off in this build. ENS's prize was out of reach for the Continuity track, and the names added no
  security: a guard on Base cannot read a name on Ethereum, and what an off-chain reader would check
  is already held by the quote and the SDK's pins. The site's build pins the mod's records instead
  (`guard.pinned`: the guard factory, the mod's origin and J_id), line 6 of the helper's check is
  not run, and the guard factory has no name reader. Names would serve discovery, never authority
  ([names](../guard.md#names)).
- **Ethereum Sepolia.** Running everything there served only the names: it let the guard read the
  Hand's name at the Award. Without the names the chain went back to Base Sepolia, where aHand
  lives: the Core this tree builds, its Tip and Signals, and a guard factory over them. The
  configuration for Ethereum Sepolia stays in the tree for a build that reads names.
- **The Award timer (C4).** Not built: anyone asks the mod for the Award after the deadline
  (`tools/guard.ts award`).
- **What stays of ENS:** a rule that names a person by an ENS name (C5a), read on Ethereum mainnet.

## Who built what

Each part was one Claude Code session in its own git worktree, with files that do not overlap.
Each session worked on its own branch; the integrating session replayed their commits one by one
onto `am` as a linear history, so each step is its own commit.

| Session | Files |
|---|---|
| S0 integrator | the rebase onto the window's start, the shared interfaces (`IAHandGuard.sol`, `apps/mod/src/api.ts`, `packages/sdk/src/guard-names.ts`), dependencies, replaying each branch onto `am` |
| S1 guard contracts | `contracts/src/guard/**`, the guard's tests (with EIP-7702), `DeployGuard.s.sol`, the guard's ABIs |
| S2 the mod's core | the sieve, fields, rule, observation, verdict, cards, ranking, leak check, phrases, model client; the evaluation |
| S3 the mod's service | start, HTTP, Nostr, chain, keys, TEE, ENS, spawn, award, logging; Dockerfile and compose; the stand's stub |
| S4 SDK and delivery | the helper's check before sealing, the quote, ENS reads; the envelope's fields and salt; the give screen; `tools/guard.ts` |
| S5 the raiser's page | `/g/`: status, counters, cards, Pick, reveal |
| S6 ENS | the AHandSpawner and its tests, the ENS scripts, the fork rehearsal |
| S7 demo and docs | `tools/mod/**`, `docs/guard.md`, these pages, the README's section |
| S8 configuration and CSP | the app's configuration, CSP, Vercel headers |
| S9 ENS names for people (C5a, optional) | the consent screen and the name checks |

## Hygiene for the Continuity track

- Small commits, one line `type: sentence`, no attribution lines.
- The submission is `0f4129e3...am`; site work inside the window before it is listed and
  not claimed (the README's section names it).
- AI use is in [AI.md](AI.md); the prompts in [PROMPTS.md](PROMPTS.md).
- Public repository: no private notes copied, no personal paths, no quotes.
