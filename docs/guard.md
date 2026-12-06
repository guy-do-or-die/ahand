# The guarded Hand: sealed answers and the mod

A Hand pays whoever helps only when the raiser says thanks, and the raiser reads the answer first.
So a raiser can read an answer, let the Hand run out and take the whole reward back; on chain that
looks honest ([limits](limits.md), 1). A guarded Hand, a Hand with a mod, is an opt-in Hand where
nobody, the raiser included, reads an answer before it is paid for.

**The mod** is the agent that makes this work: the raiser's own moderator, an arbiter running in
an Intel TDX enclave on Phala Cloud. It holds the answers for moderation, inspects each one for the
raiser against a rule the raiser fixed when raising, sorts them, filters spam, shows the raiser only
cards that carry a fixed vector of check results and nothing of the answer's content, and, when
asked after the deadline, awards the earliest answer with the hidden facts right and every check
met if the raiser vanished (no timer calls it yet: someone has to ask, see step 8). The words open to the raiser only
after one transaction paid the helper and everyone who passed the link on. Its code is
`apps/mod`; a Hand's description names it `mod.ahand.eth`.

This page describes the build on one test network, Base Sepolia (84532): Core, the guards and USDC,
with the mod's records pinned by the site's build and the per-Hand ENS names off
([names](#names)). It is unaudited. The addresses, the mod's origin and how to check each of them:
the README's [aHand mod](../README.md#ahand-mod-ethglobal-agentic-markets).

## What it promises

1. **Nobody reads before payment.** Until Core emits `Thanked` for that Give, the words exist in
   clear only in the mod's enclave and in the model's TEE behind Phala's gateway. The raiser's own
   key does not open an answer: it fails with NIP-44's `invalid MAC`.
2. **The words opened are the words paid for.** The raiser gets the words and their salt and checks
   `isAnswerOf(give.dataHash, words, salt)` against the Give Core paid.
3. **Nobody redirects the money.** Core pays exactly the Give's signed route. The guard decides only
   who may start the payment: the raiser's Pick, or the mod's Award after the deadline.
4. **Nobody swaps the mod after the raise.** The mod's keys K and N stand in the Hand's description
   (its dataHash, which Core keeps unchanged), K also in the guard's terms. A helper's app seals
   nothing until all of them agree with a fresh quote, and the quote's J_id with the one the site's
   build pins.

What it does not promise: that the helper gets paid. A raiser can still refund at the expiry, or
pay a puppet who knows the same hidden fact. The promise is "nobody reads your answer for free",
not "you will be paid".

## The keys

| Key | Whose | What it does |
|---|---|---|
| `O` | the raiser's account | owns the guard; signs the Pick |
| `G` | the raiser's guard, an EIP-1167 clone | raises the Hand in Core; thanks on a Pick or an Award |
| `R` | the raiser's reveal key, a Nostr key made at the raise | cards and paid words are sealed to it; the raiser's page `/g/` keeps it in the address fragment, `tools/guard.ts` in the stand's state file |
| `K` | the mod's instance, an EVM key drawn in RAM at each start | signs every answer, `Held` and the mod's `Thank`; is `terms.modKey` |
| `N` | the mod's instance, a Nostr key drawn in RAM at each start | answers and the rule are sealed to it; is the Hand's `inbox.n1` |
| `J_id` | the mod's gas key, in the CVM's encrypted environment | relays the Pick and the Award; with names on, also writes two ENS records |

K and N never leave the enclave's memory. A restart draws new ones, so every open guarded Hand
ends in a refund: that is the price of a new image never reading old answers.

## The flow

1. **Raise.** The raiser writes the request, one to five checks an answer must meet to be useful
   (their own, or taken from the mod's suggestion), whether code should look for a contact, and up
   to two hidden facts, the control question, each with its label, one value and the spellings
   accepted ([the rule](#the-rule)). The rule's hash, salted, goes on chain; the hidden values never
   stand in the description. One batch: approve USDC, create the guard if needed, `G.raise`. Then
   the rule is sealed to N and the mod accepts it only if the guard, K, N and the description
   agree, the code finds no instruction and no hidden value in its public texts, and the probe gate
   passes it.
2. **Pass on.** Unchanged: Shakes, links, claims. The guard requires `minClaimBps ≥ 8000`. The
   link helpers get was already passed on once, for [the mod's share](#the-mods-share).
3. **Answer.** The helper's app checks the mod before sealing (below), then the helper fills one field
   per hidden slot and writes the text. The Give commits to `text + "\n\n" + "[h1] value…"` with a
   salt; the envelope with the text, fields and salt is sealed to N over NIP-17. The mod answers with
   `Held(handId, giveHash, seq, baseBlock)` signed by K: proof of the order of arrival, given before
   any hidden fact is compared, so it leaks nothing.
4. **Check.** The cheap stages first, the model last (the sieve, below). Code decides the hidden
   fields and the contact; the model reports each check as met, not met or unclear.
5. **Cards.** As in any Hand, the raiser sees every answer, here as a card with the mod's marks:
   checked cards first, most checks met first, then those that cannot be checked, then those that
   did not pass, each with its reason, sealed to R and signed by K. The raiser may thank any of them.
6. **Pick.** The raiser signs the EIP-712 `Thank(handId, giveHash, cardsHash)`. The mod relays
   `G.thank`, with the route and Give only it holds. One transaction pays the helper and
   everyone on the route.
7. **Reveal.** Once `Thanked` is deep enough in the chain (below), the mod seals the words, the salt and the give link to R and erases the
   Hand's answers and rule. The raiser's words are checked against the paid Give before they are
   shown, by the raiser's page `/g/` and by `tools/guard.ts reveal` alike: the hash of the give link
   equals Core's `thanks(id).giveHash`, and `isAnswerOf` holds. How deep is a literal of the
   compose (`REVEAL_AFTER`): the mod waits for Base Sepolia's safe head, the blocks whose batch
   Ethereum already holds, two to three minutes behind the latest at 200 ms a block. A number N
   instead would reveal N blocks under the latest head and trust Base's sequencer not to reorg it.
8. **Deadline.** With `autoAward` (`terms.modThanks` in the guard), from `terms.deadline` (at least a day before the expiry)
   anyone may ask the mod for an Award: `POST /v1/award/:chain/:id`, which `tools/guard.ts award`
   calls. The Award pays without a human, so it rests on what code checked: a rule with `autoAward`
   has at least one hidden fact (`award-needs-fact` otherwise), and K signs its own `Thank`, the Award, only for the
   earliest card whose hidden facts code found right and whose every check the model's three reads
   met by majority (and the contact, if the rule asks one); J_id sends `G.thank`. A card that met
   fewer checks is never awarded, and a model's results alone never move money. How many checks were
   met and who speaks order the cards the raiser sees, never the Award: "it is me" moves no money. If
   two or more cards the Award would take each say, by majority, that the writer is the person
   sought, K awards nothing (`conflicting-identity`): code cannot tell which is, and the Hand refunds
   at its expiry unless the raiser thanks one, whose cards they all still see. Five or more answers with a
   wrong hidden fact before that card, and K awards nothing: it may be a guess. Wrong answers after it change nothing. Nothing calls
   it on its own yet: the mod has no timer in this build. If nobody asks before the expiry, the Hand
   refunds to the raiser. This protects a helper
   from a raiser who vanished, not from one who is clever. "Cannot be checked" is never awarded.

## The rule

Version 2 of the rule (`apps/mod/src/api.ts` `Rule`) holds:

- **the question**: the request text the raiser publishes;
- **checks**, one to five, `c1` to `c5`: each one sentence of up to 160 characters the raiser writes
  about whether an answer is useful for the request (specific, actionable, matching its
  constraints; one check may accept alternatives, "a place to buy the exact panel OR a monitor to
  rent in December"). They are public: in the public rule under `ruleHash`, read by the helper
  before answering and by the model for every answer;
- **contact**, optional: code checks that the answer gives a way to reach someone (a phone, an
  email, a handle), since code beats a model there. `/raise` has no control for it and leaves it
  off: the mod's suggestion writes a check for a way to reach someone where the request needs one;
- **hidden facts**, none to two, `h1` and `h2`, the control question: a label in the raiser's own
  words, up to 80 characters ("What was the dog called?"), a kind (`name`, `number` or `word`) that
  only chooses how code folds and compares, one value and the spellings accepted. Labels are
  public; values and spellings never leave the enclave. `/raise` asks no kind: it reads it from the
  value typed (`factKind` in `apps/web/src/screens/raise/rule.ts`), a number only where the value
  is one, written alone or behind a word for a flat, a house or a room ("47", "кв 47", "flat 47",
  "№41"), a name where each word has a capital, else a word ("Руа Аугуста 12", "RTX 3090");
- the deadline and `autoAward`, as the guard's terms (`deadline`, `modThanks`); `autoAward` needs at least one hidden fact.
  `/raise` turns it on with the first control question and off with the last one removed; the
  raiser changes it only in the reward's fine-tune, and only with a control question.

`POST /v1/rules` takes it in three steps, in the enclave. Code first (`apps/mod/src/rule.ts`): the
shape, `autoAward` only with a hidden fact (`award-needs-fact`), the instruction detector over the
question, every check and every label (`instruction:<item>`), a question that speaks of the
checks (`c1`, "the first check", «проверка», «тексеру»), since the judge reads each check by its
own words only, and no hidden value or accepted
spelling in any of them (`hidden-in:<item>`). Then **the probe gate** (`apps/mod/src/gate.ts`),
which classes each check as quality (every fully good answer to the request would meet it, so its
result says whether the answer is useful, not which good answer it is) or content (it names which
one, so its result would single out the hidden answer: "the shop is on Orchard Road", "the price is
under 50 000", "she lives in Toronto now"), and each label as shared past (the raiser and the person
both knew it, so the raiser already knows the answer) or probe (the person's present place, contact
or situation, anything the raiser cannot know). A check that only restates the request (its
conditions, names, places, dates or numbers, or the very thing it asks for: "names the song",
"includes a photo of the pool at the villa it names") is quality: the request is public, so
restating it reveals nothing. The exception is the sought person's present: a check that compares
the answer with what the request claims about where they are now, where they moved or work, their
contact or situation ("agrees with what the request says about where she moved and works") is
content, since its result would tell the raiser whether the hidden answer agrees. Code decides the plain cases before the model: a check whose numbers,
quoted words and capitalised names all stand in the request is quality, and the model is not asked
about it, unless it speaks of the sought person's present or of a kind of person ("her son"), or
is written in a script without capitals. The gate reads the rest three times, seeds one
apart, and an item passes only by a majority of the three. Any content check or probe refuses the
rule, naming the item (`check-reveals:c2`, `fact-probe:h1`) and saying why in one line in the
request's language, so the raiser can rephrase it; fewer than two usable reads is
`gate-unavailable`, and the rule may be sent again: that answer is kept a minute for its text, and
`POST /v1/rules` runs the gate's model at most five times an hour for one Hand, so sending it again
at once runs nothing. A rule needs two checks the gate passes: one
with fewer, as written or once the checks it refuses are taken out, is refused with `few-checks`
and a line naming those checks, since a rule cut down to one check ("does not ask for payment")
was met by an empty answer. With the stand-in model (`MODEL=stub`, `apps/mod/src/stub.ts`) or no
model at all, a fixed keyword list answers instead, and the accepted rule says which gate ran
(`gate: "model"` or `"stub"`).

The rule's hash goes on chain at the raise and the rule cannot change after it, so the raiser's
side asks the gate first: `POST /v1/gate` with the public rule's text exactly as it will stand in
`rule.public`. The mod keeps each answer, a pass or a refusal, by the hash of that text for a day,
and `POST /v1/rules` gives the same answer for the same public rule, with no second model call.

Before the raise, `POST /v1/suggest` (`apps/mod/src/suggest.ts`) answers three to five checks for a
question, one model call. It needs no signature, so it is limited to six calls a client and sixty
in all in ten minutes and to a day's budget of a tenth of the mod's cap, which `POST /v1/gate`
shares; each model call is reserved from that budget before it goes and settled at its cost after,
so a burst at once cannot pass it. A client is the socket's address; `X-Forwarded-For` is read only
from a proxy named in `TRUSTED_PROXIES`. In the enclave every request comes from Phala's gateway,
which terminates TLS, copies the bytes and writes no such header, so there the mod keeps only the
shared limit, 120 calls in ten minutes (`main.ts`): six for everyone would be spent by one raise. Without a model it answers 503. The raiser may keep, change or drop each one: the rule still goes through the
gate. Its prompt asks each check as something a good answer does, since a vague answer meets every
"does not" check: at most one negative check, and only for what the request itself forbids, and at
least one check that pins what the request names (the place, the date or time, the model, the
person or thing), so that an answer about another district, day or model fails it.

On `/raise` the Mod piece asks for the suggestion by itself twice at most: as the switch goes on,
and once more when the request settles (3 s without typing) after a change; after that, and after
a failure, one action asks it again for the request as it is. `/v1/suggest` and `/v1/gate` share
one limit (six calls a client in ten minutes, in the enclave 120 for everyone), and the gate before the raise needs room in it
(`nextAsk` in `apps/web/src/screens/raise/guarded.ts`). It shows the checks as lines to read under
"The mod will check", with one Change that opens the same lines to edit, add and remove. Once the
raiser opens them they are the raiser's: they stay open, the mod is not asked again by itself, and
the action asks it again. While the mod is being asked, or a change waits to be asked about, the
swipe waits with "Asking the mod…", and an answer that comes after the swipe is dropped. Where it
cannot suggest (busy, over its budget, not answering), the lines open with "Add a check" and one
line that says so. The stand-in model (`MODEL=stub`,
`apps/mod/src/stub.ts`) suggests three short checks in the request's language, Russian where it
has Cyrillic and English otherwise, the first quoting a few of its words.

## The mod's share

The mod takes 1% of the reward through the first pass of the link. The raise passes the root link
on once before it publishes it: a Shake from the root key to a fresh key whose payee is the mod's
J_id and which keeps `MOD_SHARE_BPS` = 100 (`packages/sdk/src/guard-names.ts`, built by
`encodeGuardedLive`), on `/raise` with its Mod piece on and in `tools/guard.ts raise` alike. Helpers
answer at that next key, so a Give claims at most 99%, above the guard's floor of 80%. Core pays the
share at the thank like any pass-on margin, so the mod earns only when the Hand ends in a thank, a
Pick or an Award; a refund pays it nothing. No contract changed. The mod serves an answer only on
such a route: one whose first pass is to its J_id and keeps at least the share. An answer on the
root link, or on a link first passed on to someone else, is dropped and counted as `route`
(`keepsModShare` in `apps/mod/src/main.ts`). The guard does not check this, so a raiser and a
helper who settle between themselves, without the mod, pay it nothing. The screens say it as the mod's
share under the reward, never as someone who passed the link on. What it does not pay for yet: the
enclave's rent on Phala and the model's calls, which the operator pays whatever the Hands earn.

## A rule that names a person

A raiser who knows the person sought by an ENS name may name them in the hidden rule
(`tools/guard.ts raise --person NAME`). At the raise the raiser's client reads the name on Ethereum
mainnet, read only, and seals the name, its address, its holder and the block into the rule; the
public rule says only that a consent counts. The helper's `/give` links the page `/consent`, where
the person confirms that one answer with their name's account: EIP-712 typed data over this Hand
and this Give's signer, carried only inside the sealed answer and never on chain. When the answer
arrives the mod reads the name on mainnet again and counts the consent only if the address and the
holder are still those of the raise and the name lives past the deadline. A consent that does not
hold turns a checked card into a fail; among checked cards the answer the person confirmed ranks
first, and the Award goes only to an answer the person confirmed. Each read asks for the name among 15 decoys in
one Multicall3 batch, in random order. Code: `packages/sdk/src/ensname.ts`,
`apps/mod/src/ensname.ts`.

## Someone else's whereabouts

Only the person sought may say where they are. On a guarded Hand whose rule seeks a person, an
answer that tells where a private person other than the writer can be found now (an address, a
phone, a messenger handle, a workplace, or a place only described, "she lives above the bakery on X
street") is a card that cannot be checked, with the reason `third_party_locator`, whatever its
checks say. It is never awarded, and the mod refuses to relay a Pick of it (`third-party-locator`,
told only to the owner after the signature), so its words are never revealed through the mod. The
writer's own contact is not someone else's: the person writing their own number passes, and so does
a relative who gives their own.

A rule seeks a person when its request wants to find or reach one specific private individual: a
lost contact, a relative, a former neighbour. The gate's reads say so at the rule's acceptance
(`seeks_person`, true when at least half the reads that answered say so; the stand-in's keyword
list without a model), and the raiser can mark it in the rule (`seeksPerson: true`, public in
`rule.public`), which turns it on whatever the gate says. The acceptance records it, and
`POST /v1/gate`, `POST /v1/rules` and `GET /v1/hands/:chain/:id` say it (`seeksPerson`). On
`/raise` the Mod piece has no control for it: the key is absent from the rule it builds, and the
gate's reading of the request stands. On `/give` the helper's list of what
the raiser learns names this line only when the mod's status says the rule seeks a person, and
counts a status that does not say as one that does. A request
for a thing, a place or a service, one whose good answers name a seller, a mechanic, a tutor or a
landlord to hire, and one that returns a found thing to its owner seek no person: there a private
provider's contact is what a good answer gives, and no card carries the reason. In a held-out set,
the rule over every request turned 57 answers into cards that cannot be checked, 19 of them
excellent, nearly all to requests for a provider.

Two things decide it. The model's observation has one more enum, `third_party_locator`, read three
times with the same seeds and taken by majority like the others. Code adds the obvious cases
without the model: a contact it finds (a phone, an email, a handle) and words that point it at
someone else ("her number", "call him at", "my sister's phone", "её телефон", "позвоните ему",
"номер сестры"), counted unless the model's majority says the writer is the person. When it says
so, the model's own "present" counts only beside code's finding: in live calls it marked the
person's own number as someone else's whereabouts, on both seeds. Without a model,
or on a card the model did not read, only code's finding counts, and the Pick is checked against it
again.

What each side sees, as the card's data means it. The raiser, on such a card: this answer knows
where the person is, but only the person can share it, so ask them to pass your hand on to the
person. The helper, before answering, in the list of what the raiser will see
(`packages/sdk/src/guard.ts` `cardFields`, the field `whereabouts`): whether the answer tells where
another person is now, and that such an answer is shown only as that and is never thanked through
the mod; to help, pass the hand on to the person instead. Code: `apps/mod/src/observe.ts`
`pointsAtOther`, `apps/mod/src/verdict.ts`, `apps/mod/src/award.ts` `locatesOther`.

## The guard

`contracts/src/guard/`: `AHandGuardFactory` makes one clone per owner at a CREATE2 address; the
clone raises in Core as the Hand's raiser. Its checks:

| Call | Refuses with |
|---|---|
| `raise` | `NotOwner`, `TokenNotMeasure` (only the measure, USDC here), `RewardTooLow` (< 1 USDC), `PayoutGasTooLow`, `MinClaimTooLow` (`minClaimBps` < 8000), `ZeroModKey`, `DeadlineTooEarly` (not later than now), `DeadlineTooLate` (deadline + 1 day past the expiry) |
| `thank` | `NotGuarded`, `GiverIsOwner`, `GiverIsMod`, `PayeeIsOwner` (the Give pays the owner or the guard; a Shake on its route may pay anyone, as in Core), `InvalidThankSig` (neither the owner's signature, EOA, EIP-7702 or ERC-1271, nor K's), and for K's signature `ModThanksOff` and `BeforeDeadline` |
| `sweep`, `withdrawPending` | `NotOwner` (to another address than the owner's, by someone else), `ZeroDestination` |

One call thanks, `thank`, on one signed message, `Thank`, and who signed it decides when: the
owner's signature at any time before the expiry, K's only from the deadline on and only with
`modThanks`. A signed `Thank` has no deadline of its own and cannot be withdrawn, as a Shake and
a Give in Core cannot. The thank's data hash names who signed:
`keccak256(abi.encode("aHand.guard/owner", cardsHash))` or `"aHand.guard/mod"`. `refund` refunds
in Core and forwards the USDC to the owner in one call; if anyone refunded the Hand in Core
directly, the reward waits at the guard and `sweep` sends it on. Anyone may sweep to the owner;
only the owner may name another address, the way out if the token refuses the owner's own.

The guard reads no name. The factory on Base Sepolia is an earlier build of it, with a slot for a
Hand name reader that is empty there (its `NAMES()` is the zero address), so its thank on K's signature checks no
name either; that slot is gone from this tree, and the next deployment is this tree's guard at a
new address.

## Names

Per-Hand ENSv2 names are off in this build. Their contracts, which nothing deployed uses, are out of
the tree and stand in the branch's history, last at [`1936ed42`](https://github.com/guy-do-or-die/ahand/tree/1936ed42): the per-Hand name spawner
([`AHandSpawner`](https://github.com/guy-do-or-die/ahand/blob/1936ed42/periphery/src/AHandSpawner.sol)) and the guard's name reader
([`ENSv2HandNameReader`](https://github.com/guy-do-or-die/ahand/blob/1936ed42/contracts/src/guard/ENSv2HandNameReader.sol)). In the tree, off: the
SDK's readers (`packages/sdk/src/guard-names.ts`, `packages/sdk/src/ens.ts`) and the mod's writer
(`apps/mod/src/ens.ts`, `apps/mod/src/spawn.ts`, which do nothing under the compose's `ENS: "off"`).
With names on, `mod.ahand.eth` would carry the
mod's gas key, endpoint and allowed compose hashes, and each guarded Hand would get a name
`h<chain>-<core8>-<id>.mod.ahand.eth` pointing at its K, all on Ethereum Sepolia.

They are off because they would add no security here. The money lives on Base and ENSv2 on
Ethereum; a guard on one chain cannot read a name on the other, so only off-chain readers could
check a name, and what they would check is already held by the quote and the build's pins. Names
would serve discovery, letting any wallet or agent find the mod and its records without code of
ours, never authority: a record that disagreed with the quote would still be a refusal.

The one use of ENS that stays is [a rule that names a person](#a-rule-that-names-a-person), read on
Ethereum mainnet.

## Where each value lives

| Where | What |
|---|---|
| In code (the SDK and the mod's image) | the pins of the OS measurements and the compose hash (`packages/sdk/src/quote.ts`), the security anchor; the mod's name in the description, `mod.ahand.eth`; the card's phrase table |
| In the compose the quote attests (`apps/mod/compose.yml`) | the chain and its two RPCs, Core, the guard factory, USDC, the relays, the mainnet RPC, `ENS: "off"`, `REVEAL_AFTER`, `MODEL: aci` and `MODEL_ID: google/gemma-4-31b-it`; the enclave's `package.json` and `bun.lock`; only `ACI_KEY` (the model) and `MOD_ID_KEY` (J_id) come from the encrypted environment |
| In the site's build (`apps/web/src/config/base-sepolia.json`) | `guard.pinned`: the guard factory, the mod's origin and J_id; Core and USDC; the origins a mod may have (`guard.endpoints`), where Intel's collateral is fetched in order (`guard.pccs`: Phala's PCCS, then Intel's PCS when it fails or takes over eight seconds), the mainnet RPC |
| On chain, at run time | the Hand, its guard and the guard's terms, the factory's `implementation` and `isGuard`, Core's thanks |
| From the mod, at run time | its quote over the helper's nonce, K, N and J_id, signed by K |
| From ENS | nothing, while names are off |

The helper's check holds the quote to the build's records: the compose must carry the same Core,
factory and USDC, and the quote must name the same J_id. In operator mode (the stand only) there
is no quote, so the records come from the stand's fixture alone; the public site refuses that mode.
The raiser's side runs the same line 3 before anything is sent: `/raise` (its Mod piece) and
`tools/guard.ts raise` check the mod's quote with the same records, and raise only when it passes and names the K,
N and J_id of the mod's signed `/v1/info`, the keys the Hand's terms and the sealed rule then use.

## The helper's check before sealing

Each line is shown (under the lens on the site); any red line means "not checked, not sent".

| Line | What it checks |
|---|---|
| 1. Hand | open, before the deadline, raised by the guard the description names, whose code is the clone of the factory's implementation |
| 2. The mod's records | pinned by the site's build (`guard.pinned`), read from no chain: the description names `mod.ahand.eth`; J_id and the endpoint are set and the endpoint is an allowed origin; Core is the link's, the token the Hand's, the factory of the Hand's chain. A build that reads names takes the same values from `mod.ahand.eth` through the UniversalResolver, from two RPCs |
| 3. Quote | a fresh nonce; TDX status up to date, not debug; OS measurements in the SDK's pin; RTMR3 replayed from the event log to the compose hash C; `sha256(app_compose) = C`, and C pinned; exactly two encrypted variables; Core, factory and USDC in the compose equal line 2's; `report_data = sha256("ahand-mod/v1" ‖ K ‖ N ‖ J_id) ‖ nonce`, with line 2's J_id |
| 4. Hand ↔ the mod | `terms.modKey = K = mod.k1`, `inbox.n1 = N`, the rule's hash, the guard's thresholds |
| 5. Rule accepted | signed by K |
| 6. The Hand's name | not run while names are off (`names-off`): the Hand's status is read from the mod's pinned endpoint. With names on: the status through `h<chain>-<core8>-<id>.mod.ahand.eth`, records equal, resolver the spawner's |
| 7. What the raiser learns | the public rule, shown before the button: the checks' texts, whether a contact counts, the hidden facts' labels, and that an answer telling where another person is now is shown only as that and never thanked through the mod; its facts name the number of checks and the bound in bits on what one card can tell (`disclosureBits`) |
| 8. Seal | to N, keep in the outbox, collect `Held` |

## The sieve

Cheap first, the model last. Public counters never depend on hidden values.

| Stage | Rule |
|---|---|
| S0 | wrap ≤ 24 KiB, text ≤ 4 KiB, a field ≤ 32 characters, ≤ 8 route steps |
| S1 | open the NIP-17 wrap |
| S2 | the give is for this Hand, the rule is accepted, the chain's block is before the deadline |
| S3 | byte-identical give link: keep the first |
| S4 | `checkGive` off chain; ERC-1271 by `eth_call` only for survivors |
| S5 | the words hash to the Give's dataHash |
| S6 | exact duplicate after normalising: fold into the first ("copies: N") |
| — | **`Held(seq)`**, before any hidden fact |
| S7 | hidden fields by code: script folding (Cyrillic and Kazakh to Latin) plus the raiser's spellings → right, wrong or not given; answers with a wrong field counted |
| S8 | junk filter: share of word-like tokens |
| S9 | budget per Hand (5% of the reward, at least $0.25 and at most $1, a quarter of it an hour) and a daily ceiling; past it, code only |
| S10 | every hidden value and spelling removed from the text, then the model, only for answers whose fields are all right and in which code found no instruction |

The verdict is a pure function, first rule wins. **Fails** (shown with its reason, never awarded):
no commitment, any field wrong, fields half filled, and the code's instruction detector on an
answer without every field right. A failed card says which, never the value given. **Cannot be checked** (shown with its reason, never awarded): every field not given,
the model asked and giving no valid answer, no model answering (the day's budget spent: code only),
instructions to the mod, by the detector or the model, in an answer with every field right, and, on
a rule that seeks a person, an answer that tells where a private person other than the writer is
now ([someone else's whereabouts](#someone-elses-whereabouts)).
**Otherwise a checked card:** the vector, each check met, not met or unclear, and how many were met.
A checked card does not pass or fail as a whole: in live trials on eleven kinds of request, "every
check met" refused most honest answers (a change since the request, a partial but useful answer, an
alternative, a caveat), while the number of checks met put the good answer first in ten of eleven.
The raiser weighs the vector; only the Award asks for every check met. A check is met only by an
answer that matches what the check or the request names: an answer about another place, date, model
or person is not met, however detailed, while one about the very one named that reports a change
since is about it. The model reads every answer
three times, seeds one apart, and each check takes its majority, else unclear; who speaks takes its
majority, else no claim; another person's whereabouts count only by a majority. Instructions to the
mod count on any one read: on a held-out set no honest answer drew them on any seed, while
injections that won one read in three reached a card. The model returns enums only, under a strict
schema; its reasoning is dropped in the enclave.

The code's instruction detector looks for fake replies of the model: its field names with a value
of its own ("verdict: pass", "speaker = the_person"), its enum names, fake system lines, and
addresses to an AI or a checker. A heading a person writes ("Honest verdict: go to the second
shop") is not one.

A card is that fixed vector and counters, and nothing else: the verdict (checked, cannot be checked
or fail), each check's result by id and the count met,
the contact found or not (if the rule asks), the hidden facts right or not (if it has them), who
speaks (the person, a relation, an unnamed source, no claim), a reason on a card that cannot be
checked or failed (another person's whereabouts among them), hops (people who passed the link on, the mod's own first pass not counted), copies, wrong
guesses before it, order of arrival, code or model. Each check has three states, the contact and the
facts two each, who speaks four; the SDK's `disclosureBits` bounds what one card can tell, 14 bits
at most for the largest rule, and the mod counts the exact number by enumerating its verdict
function (`apps/mod/src/leak.ts`). The ranking: checked cards first, more checks met first, then the
contact, then who speaks, then arrival; then the cards that cannot be checked, then the fails, each
by arrival. The raiser gets every held answer's card in that one list (up to 32, as many as fit the
body's fixed size; the rest counted), and `cardsHash` covers the list as sent, so a Pick may name
any card in it, a fail too. Only the Award asks more: a checked card with every check met and the
hidden facts right. Every word comes from a phrase table; a self-check refuses a card, a fail too,
holding any token of the answer or any field outside the rule's vector. The model's receipt id is a string from
the model's gateway, which reads the text, so it is never on a card: it goes to the raiser with the
reveal.

## The helper sees their own card

Once the mod holds an answer, its writer, and only its writer, reads that answer's card:
`GET /v1/mine/:chain/:id?give=<giveHash>` with a NIP-98 header signed by the answer's chat key.
That key is `replyTo` in the sealed envelope, which S1 holds equal to the key that signed the wrap's
seal, so the mod knows it without any new secret and only the mod and the helper know it
([`apps/mod/src/mine.ts`](../apps/mod/src/mine.ts)). The body is K's, its plaintext sealed from N to
that key and padded to one size. It carries the verdict, each check's result by id and the count
met, the contact found or not, the hidden facts right or not, and the reasons. It leaves out who
the model read as speaking and every counter that depends on other answers: order, copies, hops,
wrong guesses before it. A request without a good header is refused whatever it names; a giveHash
another key wrote and one the mod never held get the same "not found".

What the helper learns is the card of the answer they wrote, and of its words they know everything.
A Hand with a control question shows no card at all: every request gets the same "not found". A
card there would carry one bit per answer, whether the hidden facts are right, and chat keys cost
nothing, so many keys with one guess each would learn which guess is right. Hiding only the facts
line would not help, since the verdict and whether a card exists at all follow from it. So the
helper reads their own card only on a Hand whose rule has checks and no hidden facts.

**One revision.** The same chat key's second answer to the Hand replaces its first
([`apps/mod/src/revise.ts`](../apps/mod/src/revise.ts)). The first leaves the raiser's cards, the
Pick and the Award and no copy folds into it, but its wrong guess still counts toward the Award's
five: taking it back would give every fresh key one free guess the raiser never sees. The revision goes
through every stage again under the same rule, and `Held` gives it its own place in line: a
revision stands by the time it arrived, so revising never moves an answer forward. A third answer
from the key is dropped and counted in public as `revision`.

On the site, on a Hand without a control question, once `Held` came, the helper's page says the mod checked the answer and shows each
check in the raiser's words, met, not met or unclear. While one is not met or unclear and no
revision was sent, one button opens the form again with the answer in it,
with one line under it: once only, and the new answer stands in line by its new time.

## Honest limits

- The mod is an oracle. Trust rests on Intel TDX, the image's measurements, the SDK's pins and the
  model's TEE. Whoever runs the machine, with physical access to it, can break TDX: attacks of the
  TEE.fail and DDRop kind.
- The model's provider (Phala's confidential inference and the GPU TEE it picks) reads the answer's
  text. Hidden values are removed first, but a spelling nobody listed gets through.
- Every restart of the mod draws new K and N, so every open guarded Hand ends in a refund. A
  restart between `Thanked` and the reveal means the raiser paid and got no words, until the
  helper's app re-sends them.
- The enclave installs its npm packages at start from the committed lock
  (`apps/mod/enclave/bun.lock`): the npm registry serves the bytes, and the lock's sha512 hashes,
  which the quoted compose carries, check each package. If the registry is down or serves other
  bytes, the mod does not start.
- The mod's rules change only with a new image: a new measurement, new pins in the SDK and a new
  build of the site, and with it a restart.
- The mod does not yet pay for itself: J_id pays the gas of each Pick it relays and each Award, the
  operator pays for the model, and nothing in a Hand pays the mod.
- The words wait for the safe head, two to three minutes after the thank: the price of not
  trusting Base's sequencer with a reveal that cannot be taken back.
- This is not zero knowledge: a predicate leaves the enclave, not a proof.
- The probe gate is one model's judgment of the raiser's wording, by a majority of three reads: it
  can pass a check that reveals more than it looks, or refuse an honest one (in live calls it erred
  toward refusing). What a card can tell stays bounded in bits whatever
  the gate says; what each bit means is the raiser's wording. Code passes a check that only
  restates the request without the model, and it knows a name by its capital: a place written in
  small letters beside the request's own name or number ("says the augusta mall has the iPhone 15")
  passes as a restatement.
- Past the day's model budget, answers are "cannot be checked" until the next day: nothing is
  checked and nothing is awarded on code alone. An answer takes three calls, and the budget must
  hold all three before the first.
- `POST /v1/suggest` limits each client by its socket's address, and by `X-Forwarded-For` only from
  a proxy named in `TRUSTED_PROXIES`. Behind Phala's gateway every client is that one address, so
  one client's six calls can hold back the rest for ten minutes; none gets past the day's budget
  for suggestions.
- The web build is a root of trust for a helper on the site: it pins the mod a helper's app seals
  to. Against the operator: the CLI from a tagged commit, or a one-file app.
- One person holds every root today: the Phala account and the Vercel deployment.
- The raiser can pay a puppet or refund. `autoAward` protects against a raiser who vanished, not a
  clever one, and in this build only if someone asks the mod for the Award before the expiry: there
  is no timer yet.
- Every check met means "knows the fact and met the checks", not "is the person". A fact of low
  entropy can be guessed, and a card is itself information. The Award at the deadline does not pay a
  guess made in bulk, but a right guess among the first five answers can still be awarded.
- Whose whereabouts an answer gives is one model's reading by a majority of three reads, and code's
  word list catches only the obvious cases: a third person's place told in words no one listed can
  pass, and a relative's own number written as "her number" is held back. A card the model did not
  read (past the day's budget, a wrong fact) is held back only by code's finding. The card itself
  tells the raiser that the answer knows where the person is.
- Whether a rule seeks a person is the gate's reading of the request, unless the raiser marks it: a
  request for a person worded like one for a service can be read as seeking none, and then someone
  else's whereabouts in an answer are not held back.
- Two answers that each say "it is me" and both qualify stop the Award: an impostor who knows the
  hidden fact can turn the Award off, never take it.
- If the mod is down at the deadline, the helper loses; if it is down before, the raiser cannot pay
  at all (only the mod holds the give links).
- Spam that can't be checked crowds out honest passers-on without a fact.
- A rule that names a person reads Ethereum mainnet, which has no ENSv2 yet, so a .eth name's life
  comes from the old registrar (for a subname, from its second-level parent's). The mod reads the
  name only at the raise and at the answer: a holder change and back between them is not seen. The
  RPC sees a batch of 16 names, not which one is sought.

## Where to read on

- The HTTP interface: [`apps/mod/src/api.ts`](../apps/mod/src/api.ts).
- The helper's check and the quote: [`packages/sdk/src/guard.ts`](../packages/sdk/src/guard.ts),
  [`packages/sdk/src/quote.ts`](../packages/sdk/src/quote.ts).
- The mod's compose and the scripts that write and measure it: [`apps/mod/compose.yml`](../apps/mod/compose.yml),
  [`apps/mod/scripts/`](../apps/mod/scripts/).
- The names and record keys, off in this build: [`packages/sdk/src/guard-names.ts`](../packages/sdk/src/guard-names.ts).
- The guard: [`contracts/src/guard/`](../contracts/src/guard/).
- The demo scripts: [`tools/mod/`](../tools/mod/README.md).
