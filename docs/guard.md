# The guarded Hand: sealed answers and the mod

A Hand pays whoever helps only when the raiser says thanks, and the raiser reads the answer first.
So a raiser can read an answer, let the Hand run out and take the whole reward back; on chain that
looks honest ([limits](limits.md), 1). A guarded Hand, a Hand with a mod, is an opt-in Hand where
nobody, the raiser included, reads an answer before it is paid for.

**The mod** is the agent that makes this work: the raiser's own moderator, running in
an Intel TDX enclave on Phala Cloud. It holds the answers for moderation, checks each one against
a rule the raiser fixed when raising, sorts them, filters spam, shows the raiser only cards that
say nothing of the answer's content, and, when asked after the deadline, awards the best passing
answer if the raiser vanished (no timer calls it yet: someone has to ask, see step 8). The words open to the raiser only
after one transaction paid the helper and everyone who passed the link on. The mod's ENS
name is `mod.ahand.eth` and its code is `packages/mod`.

This page describes the build of 5–6 December 2026 on one test network, Ethereum Sepolia: Core,
the guards, USDC and the names live side by side ([why one chain](#why-one-chain)). It is unaudited.

## What it promises

1. **Nobody reads before payment.** Until Core emits `Thanked` for that Give, the words exist in
   clear only in the mod's enclave and in the model's TEE behind Phala's gateway. The raiser's own
   key does not open an answer: it fails with NIP-44's `invalid MAC`.
2. **The words opened are the words paid for.** The raiser gets the words and their salt and checks
   `isAnswerOf(give.dataHash, words, salt)` against the Give Core paid.
3. **Nobody redirects the money.** Core pays exactly the Give's signed route. The guard decides only
   who may start the payment: the raiser's Pick, or the mod's Award after the deadline.
4. **Nobody swaps the mod after the raise.** The mod's keys K and N stand in the Hand's description
   (its dataHash, which Core keeps unchanged), K also in the guard's terms, and both in the Hand's
   ENS name. A helper's app seals nothing until all of them agree with a fresh quote.

What it does not promise: that the helper gets paid. A raiser can still refund at the expiry, or
pay a puppet who knows the same hidden fact. The promise is "nobody reads your answer for free",
not "you will be paid".

## The keys

| Key | Whose | What it does |
|---|---|---|
| `O` | the raiser's account | owns the guard; signs the Pick |
| `G` | the raiser's guard, an EIP-1167 clone | raises the Hand in Core; thanks on a Pick or an Award |
| `R` | the raiser's reveal key, a Nostr key made at the raise | cards and paid words are sealed to it; the raiser's page `/g/` keeps it in the address fragment, `tools/guard.ts` in the stand's state file |
| `K` | the mod's instance, an EVM key drawn in RAM at each start | signs every answer, `Held`, `Award`; is `terms.mod` |
| `N` | the mod's instance, a Nostr key drawn in RAM at each start | answers and the rule are sealed to it; is the Hand's `inbox.n1` |
| `J_id` | the mod's gas key, in the CVM's encrypted environment | relays the Pick and the Award; writes two ENS records |

K and N never leave the enclave's memory. A restart draws new ones, so every open guarded Hand
ends in a refund: that is the price of a new image never reading old answers.

## The flow

1. **Raise.** The raiser writes a question, up to five public items about the answer's form
   (`has_contact`, `first_person`, `no_contradiction`) and one or two hidden slots (a pet's name, a
   flat number, a shared name), each with one value and the spellings accepted. The rule's hash,
   salted, goes on chain; the hidden values never stand in the description. One batch: approve
   USDC, create the guard if needed, `G.raise`. Then the rule is sealed to N and the mod accepts it
   only if the guard, K, N and the description agree.
2. **Pass on.** Unchanged: Shakes, links, claims. The guard requires `minClaimBps ≥ 8000`.
3. **Answer.** The helper's app checks the mod before sealing (below), then the helper fills one field
   per hidden slot and writes the text. The Give commits to `text + "\n\n" + "[h1] value…"` with a
   salt; the envelope with the text, fields and salt is sealed to N over NIP-17. The mod answers with
   `Held(handId, giveHash, seq, baseBlock)` signed by K: proof of the order of arrival, given before
   any hidden fact is compared, so it leaks nothing.
4. **Check.** The cheap stages first, the model last (the sieve, below). Code decides the hidden
   fields; the model can only veto.
5. **Cards.** The raiser reads the top three cards, "N more did not pass" and "M cannot be checked",
   sealed to R and signed by K.
6. **Pick.** The raiser signs the EIP-712 `Pick(handId, giveHash, cardsHash)`. The mod relays
   `G.thankPicked`, with the route and Give only it holds. One transaction pays the helper and
   everyone on the route.
7. **Reveal.** On `Thanked`, the mod seals the words, the salt and the give link to R and erases the
   Hand's answers and rule. The raiser's words are checked against the paid Give before they are
   shown, by the raiser's page `/g/` and by `tools/guard.ts reveal` alike: the hash of the give link
   equals Core's `thanks(id).giveHash`, and `isAnswerOf` holds.
8. **Deadline.** With `autoAward`, from `terms.deadline` (at least six hours before the expiry)
   anyone may ask the mod for an Award: `POST /v1/award/:chain/:id`, which `tools/guard.ts award`
   calls. K then signs `Award` for the best passing answer and J_id sends `G.award`; the guard pays
   only while the Hand's ENS name still points at K. Nothing calls
   it on its own yet: the mod has no timer in this build. If nobody asks before the expiry, the Hand
   refunds to the raiser. This protects a helper
   from a raiser who vanished, not from one who is clever. "Cannot be checked" is never awarded.

## A rule that names a person

A raiser who knows the person sought by an ENS name may name them in the hidden rule
(`tools/guard.ts raise --person NAME`). At the raise the raiser's client reads the name on Ethereum
mainnet, read only, and seals the name, its address, its holder and the block into the rule; the
public rule says only that a consent counts. The helper's `/give` links the page `/consent`, where
the person confirms that one answer with their name's account: EIP-712 typed data over this Hand
and this Give's signer, carried only inside the sealed answer and never on chain. When the answer
arrives the mod reads the name on mainnet again and counts the consent only if the address and the
holder are still those of the raise and the name lives past the deadline. A consent that does not
hold turns a pass into a fail; among passes the answer the person confirmed ranks first, and the
Award goes only to an answer the person confirmed. Each read asks for the name among 15 decoys in
one Multicall3 batch, in random order. Code: `packages/sdk/src/ensname.ts`,
`packages/mod/src/ensname.ts`.

## The guard

`contracts/src/guard/`: `AHandGuardFactory` makes one clone per owner at a CREATE2 address; the
clone raises in Core as the Hand's raiser. Its checks:

| Call | Refuses with |
|---|---|
| `raise` | `NotOwner`, `NotToken` (only USDC), `BelowReward` (< 1 USDC), `BelowGas`, `BelowFloor` (`minClaimBps` < 8000), `DeadlineOutOfRange` (deadline + 6 h past the expiry), `NoMod` |
| `thankPicked` | `NotGuarded`, `OwnerGive` (the Give is the owner's or the mod's, or pays the owner), `BadPick` (not the owner's signature, EOA, EIP-7702 or ERC-1271) |
| `award` | `NoAutoAward`, `TooEarly` (before the deadline), `OwnerGive`, `BadAward` (not K's signature), `NameGone` (the Hand's ENS name no longer points at K, or cannot be read) |

The thank's data hash names its cause: `keccak256(abi.encode("ahand.guard/pick", cardsHash))` or
`"ahand.guard/award"`. `refund` refunds in Core and forwards the USDC to the owner in one call.

`award` asks a name reader, fixed in the guard's implementation, which key the Hand's name points at
now (`IHandNameReader.keyOf`). On Ethereum Sepolia it is `ENSv2HandNameReader`: the spawner gives
the name, the UniversalResolver its `addr(60)`. Anything but a plain on-chain answer (a name that
expired or was removed, an offchain lookup, a resolver that is down or answers garbage) reads as no
key, so the award fails closed with `NameGone`. `thankPicked` and `refund` never read a name: ENS
can stop the mod's Award, never the raiser's Pick or the refund.

## Why one chain

On 5 December the build moved from two chains (Base Sepolia for the money, Ethereum Sepolia for the
names) to one. With Core and the names on the same chain, the guard itself can read the Hand's name
in the same transaction as the payout: remove the name, or point it elsewhere, and the mod's Award
reverts. Across two chains only off-chain readers (the helper's app, the mod) could check the name,
so the name would have been a signpost, not a condition of payment.

Core on Ethereum Sepolia is the build after the audit fixes, at its CREATE2 address
`0xA04fBac5B6e3DB6f4a2e077A79452C8C460eb9A7`, the same Core that replaced the earlier one on Base
Sepolia. The guard's `withdrawPending` needs this build: the earlier Core
(`0x62B211dF8Cee1B1b30E2bC0E265dd22238C78251`, replaced) has a `withdraw` that takes no amount.
USDC on Ethereum Sepolia is Circle's `0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238`. Base stays one
configuration switch away: the reader is swappable, and on Base it would be another reader (Durin's
L2 names, for example), not another guard.

On a main network this trade does not hold as it is. Core on Ethereum costs much more per thank
than on Base: a thank over three Shakes is 287 thousand gas, about $0.003 on Base, $0.09 on
Ethereum on a quiet day and $13 at 30 gwei ([the whitepaper's table](whitepaper/whitepaper.en.md),
prices of 3 December 2026). Production would keep the money on Base and the names on Ethereum, and
then the name is checked by the helper's app and the mod again, not by the guard, until names live
on the same chain as Core. The on-chain name check is a property of this one-chain demo.

## Names on Ethereum Sepolia

ENSv2 gives every name its own registry and resolver, with roles per record (EAC).

```
ahand.eth                       addr(Ethereum Sepolia) = Core, ahand.token = USDC
└─ mod.ahand.eth              addr(60) = J_id, agent-endpoint[web], agent-context,
   │                            ahand.instance (written by J_id at each start, a hint),
   │                            ahand.demo, ahand.guards, ahand.spawner, ahand.compose,
   │                            agent-registration[ERC-8004 registry][id] (ENSIP-25)
   └─ h11155111-a04fbac5-<id>.mod.ahand.eth   one per guarded Hand, made by the AHandSpawner:
                                    addr(60) = K, ahand.hand, ahand.guard, ahand.inbox,
                                    ahand.rule, ahand.compose, agent-endpoint[web];
                                    records frozen, the name lives until the Hand's expiry
```

A Hand's label is `h<chain>-<core8>-<id>`: Core's chain, the first 4 bytes of Core's address in
lowercase hex, and the Hand's id, for example `h11155111-a04fbac5-7.mod.ahand.eth`. A Core deployed
later restarts its Hand ids; its own spawner then names them under other labels, so they never meet
a live name of the old Core. Readers take the label from the spawner's `labelOf(id)` and never
build it themselves.

What ENS gives here is discovery and a public, checkable map of who may write what. `roles()`
shows the owner of `ahand.eth` as the root of `mod.ahand.eth`'s registry and resolver; J_id is the
only writer below the root, and only of `ahand.instance` and `ahand.demo`; the raiser can write
nothing anywhere. The owner's own key sends the ENS set-up and the guard factory's deploy; there is
no separate admin key. The freeze writes the allowed compose hashes to `ahand.compose` and freezes
the spawner; the root is not renounced. Freezing is irreversible for the spawner, so the freeze
script first checks what it locks and stops on any mismatch: the spawner's mod key is
`addr(60)` of `mod.ahand.eth`, its endpoint is `agent-endpoint[web]`, it registers in the mod's
registry holding exactly the registrar role, and it serves this Core under this label.

So the owner of `ahand.eth` can still change `mod.ahand.eth`'s records, or swap or remove a Hand's
name. The helper's check turns any such change into a refusal, never into an answer sealed to
someone else: once a Hand's name exists, its status is read only through that name, and a removed
or changed name, or records that disagree, stop the send (line 6); the mod's own records must
agree with the quote (lines 2 and 3). On chain, a removed or changed name stops the mod's Award
(`NameGone`). ENS is not what makes the mod trustworthy; the quote is. Without ENS this would have needed a
registry and a JSON file of our own, read by our own code; with ENS any wallet or agent reads it.

## Where each value lives

| In code (SDK and image) | In the quoted compose (ENS must agree) | From ENS at run time |
|---|---|---|
| the root `ahand.eth`; the mod's name `mod.ahand.eth`; the UniversalResolver; the pin of compose hashes and OS measurements (the security anchor, because the name's owner can rewrite records); the card's phrase table | Core, `AHandGuardFactory`, USDC, the guard's implementation (and with it the name reader it was built with) | `addr(60)` = J_id, `ahand.instance` (a hint), `agent-endpoint[web]`, `ahand.spawner`, `ahand.compose`, `ahand.demo`, `ahand.token`, the Hand's name, the ENSIP-25 link |

In operator mode (the stand only) there is no quote, so the middle column comes from ENS alone; the
public site refuses that mode.

## The helper's check before sealing

Each line is shown; any red line means "not checked, not sent".

1. **Hand:** open, before the deadline, raised by the guard the description names, whose code is
   the clone of the implementation in the quoted compose.
2. **ENS:** the description names `mod.ahand.eth` (pinned); its `addr(60)`, endpoint and records,
   read through the UniversalResolver from two RPCs.
3. **Quote:** a fresh nonce; TDX status up to date, not debug; OS measurements in the SDK's pin;
   RTMR3 replayed from the event log to the compose hash C; `sha256(app_compose) = C`; exactly two
   encrypted variables; Core, factory and USDC in the compose equal ENS;
   `report_data = sha256("ahand-mod/v1" ‖ K ‖ N ‖ J_id) ‖ nonce`.
4. **Hand ↔ the mod:** `terms.mod = K = mod.k1`, `inbox.n1 = N`, the rule's hash.
5. **Rule accepted,** signed by K.
6. **The Hand's name:** status through `h<chain>-<core8>-<id>.mod.ahand.eth`, records equal,
   resolver the spawner's.
7. **What the raiser learns:** the public rule, shown before the button.
8. **Seal** to N, keep in the outbox, collect `Held`.

## The sieve

Cheap first, the model last. Public counters never depend on hidden values.

| Stage | Rule |
|---|---|
| S0 | wrap ≤ 8 KB, text ≤ 4 KB, a field ≤ 32 characters, ≤ 8 route steps |
| S1 | open the NIP-17 wrap |
| S2 | the give is for this Hand, the rule is accepted, the chain's block is before the deadline |
| S3 | byte-identical give link: keep the first |
| S4 | `checkGive` off chain; ERC-1271 by `eth_call` only for survivors |
| S5 | the words hash to the Give's dataHash |
| S6 | exact duplicate after normalising: fold into the first ("copies: N") |
| — | **`Held(seq)`**, before any hidden fact |
| S7 | hidden fields by code: script folding (Cyrillic and Kazakh to Latin) plus the raiser's spellings → right, wrong or not given; distinct wrong guesses counted |
| S8 | junk filter: share of word-like tokens |
| S9 | budget per Hand and a daily ceiling; past it, code only |
| S10 | every hidden value and spelling removed from the text, then the model, only for answers whose fields are all right |

The verdict is a pure function, first rule wins. **Fails:** no commitment, any field wrong, fields
half filled, instructions to the mod, a contradiction, a public item not met. **Cannot be checked:**
every field not given, a public item unclear, the model's repeats disagreeing. **Passes:** every
field right by code and no veto from the model. The model returns enums only, under a strict
schema; its reasoning is dropped in the enclave.

A card is a function of those enums, the code's field results and counters: verdict and reasons,
contact kind (phone, email, handle, none), hops, copies, wrong guesses before it, order of arrival,
code or model, and the model's receipt id. Every word comes from a phrase table; a self-check
refuses a card holding any token of the answer.

## Honest limits

- The mod is an oracle. Trust rests on Intel TDX, the image's measurements, the SDK's pin and the
  model's TEE. Attacks of the TEE.fail class exist.
- Phala's model gateway and the TEE it picks see the answer's text. Hidden values are removed
  first, but a spelling nobody listed gets through.
- This is not zero knowledge: a predicate leaves the enclave, not a proof.
- The web build is a root of trust for a helper on the site. Against the operator: the CLI from a
  tagged commit, or a one-file app.
- One person holds every root today: the ENS name, the Phala account, the Vercel deployment.
- A restart of the mod refunds every open guarded Hand.
- The raiser can pay a puppet or refund. `autoAward` protects against a raiser who vanished, not a
  clever one, and in this build only if someone asks the mod for the Award before the expiry: there
  is no timer yet.
- "Passed" means "knows the fact", not "is the person". A fact of low entropy can be guessed, and a
  pass is itself information.
- If the mod is down at the deadline, the helper loses; if it is down before, the raiser cannot pay
  at all (only the mod holds the give links).
- A restart between `Thanked` and the reveal means the raiser paid and got no words, until the
  helper's app re-sends them.
- The restart log in ENS is a hint; the quote decides.
- Spam that can't be checked crowds out honest passers-on without a fact.
- ENSv2 on Sepolia is a pre-release; ENSIP-25 and 26 are drafts.
- The guard's name reader is fixed at deploy and pins ENSv2's UniversalResolver (the address
  `UNIVERSAL_RESOLVER` in `contracts/script/DeployHandNames.s.sol`), an upgradeable EIP-1967 proxy
  on ENS's side. An upgrade there that changes its answers, or the pre-release ENSv2 on Sepolia
  being deployed anew, would make every live guarded Hand's name read as gone, and the mod's Award
  would revert with `NameGone`. The raiser's Pick and refunds keep working. A new reader means a new
  guard factory, and so new guard clones.
- The guard's `withdrawPending` calls Core's `withdraw` with an amount, which only the Core after the
  audit fixes has (the one on Ethereum Sepolia). The Core live on Base Sepolia predates it, so a
  guard deployed against that Core cannot take out waiting money through `withdrawPending`; its
  raises, thanks and refunds are unaffected.
- A rule that names a person reads Ethereum mainnet, which has no ENSv2 yet, so a .eth name's life
  comes from the old registrar (for a subname, from its second-level parent's). The mod reads the
  name only at the raise and at the answer: a holder change and back between them is not seen. The
  RPC sees a batch of 16 names, not which one is sought.
- J_id spawns the names, so whoever holds it can name a Hand the Core has not reached yet, with
  records of its choosing, for at most 180 days. A checking helper refuses such a name (its K, guard
  or expiry differ from the Hand's): the worst case is a refusal, never a leak. The owner of
  `ahand.eth` clears a squatted name with `unregister()`, and the spawner names the Hand again on
  its next spawn.
- The owner of `ahand.eth` stays the root of `mod.ahand.eth` and can still change its records and
  any Hand's name. The helper's check turns such a change into a refusal (line 6), so the owner can
  stop answers from being sent but cannot redirect them.

## Where to read on

- The HTTP interface: [`packages/mod/src/api.ts`](../packages/mod/src/api.ts).
- The names and record keys: [`packages/sdk/src/guard-names.ts`](../packages/sdk/src/guard-names.ts).
- The guard: [`contracts/src/guard/`](../contracts/src/guard/).
- The demo scripts: [`tools/mod/`](../tools/mod/README.md).
