# The SDK

How the parts of `@ahand/sdk` work, and why. To use it, start with the package's own [README](../packages/sdk/README.md): a whole round in one program, the errors, and what the SDK leaves to you. Every name with its type is in the [reference](../packages/sdk/REFERENCE.md), written from the code's comments (`bun run --cwd packages/sdk reference`) and held equal to them by `packages/sdk/tests/reference.test.ts`.

```ts
import { chainNow, readHand, openAddress, getHandFor, shakesLeft } from "@ahand/sdk";

const now = await chainNow(client);                                   // the latest block: the only clock
const opened = await openAddress(address, getHandFor({ 31337: client }, [{ chainId: 31337, core }]));
const { coreHand, stateAt } = await readHand(client, core, opened.head.handId);
stateAt(now.timestamp);                                               // "open" | "expired" | "thanked" | "refunded" | "missing"
```

`packages/sdk` (`@ahand/sdk`, TypeScript, viem 2.58.4). Everything protocol lives here, and applications call it. `@ahand/sdk/app` holds the choices of one application, which another may make otherwise: the dated price snapshot `PRICES`, the limit on a public address's `d`, in base64url characters (`PUBLIC_PART_MAX_CHARS`) and the message ids a screen shows (`messageIdOf`). Tests: `bun run test:sdk` (part of `bun run check`); several start their own anvil through `tests/helpers/anvil.ts`, from the contracts' build, so `forge build` in `contracts/` comes first. Core's ABI is not written by hand: `CORE_ABI` is `aHandCoreAbi` of `@ahand/abi` (`packages/abi`), which [@wagmi/cli](https://wagmi.sh/cli) generates from forge's build with its foundry plugin (`bun run --cwd packages/abi generate`, after the contracts' build) and `bun run check:abi` keeps equal to it; that package also holds the deployment records of `contracts/deployments` (`DEPLOYMENTS`, written into the same generated file by the package's own wagmi plugin, which checks each record against the Core this tree builds) and each network's USDC (`NETWORKS`, `usdcOf`, `coreOf`; a chain has a Core here once its record is in). React hooks are not generated there; see `packages/abi/README.md`.

## Calls per role

**Raiser**

| Step | Calls |
|---|---|
| words | `normalizeText`, `describeHand({mode, title, content, inbox}, { publicPartMaxChars })` → `dataHash`, shape, the link part (`linkPart`, after `#`) and the public part (`publicPart`, in `d`); past the limit it throws `DescriptionTooLarge` with `chars` and `max` (`describe.ts`) |
| keys | `keysText(host, { chainId, core, raiser }, turn)` (sign once), `masterOfText(signature, host, { chainId, core, raiser }, turn)`, `rootSeedOf`, `inboxSecretOf`, `storeKeyOf`, `earlierStoreKeyOf`, `movedText`, `saidMoved`, `movedKeysOf`, `movedSignerOf` (an account that changed its keys), `keysTypedData` and `masterOf` (the form before the text), `keysMarkOf`, `newBook`, `matchRoot` (`keys.ts`); only the raiser's own key's signature is taken, since a smart account's may be stored or predictable; any other is refused with `NotAKeySignatureError` |
| time | `chainNow`, `expiryAfter(now, seconds, MAX_EXPIRY_PERIOD)`, `readLimits` (`chain.ts`) |
| send | `approveCall`, `raiseCall`, `fundCall`, `extendCall`, `simulate` first (`tx.ts`); an action's whole list, which goes as one user operation when gas is paid in USDC: `raiseCalls` and `fundCalls` (the approve only when Core's allowance falls short), `extendCalls` (`usdcgas.ts`) |
| link | `encodeLive`, `toAddress` (`link.ts`, `address.ts`) |
| thank | open the give link, `checkGiveOnChain`, `judgeGive` against Gives already seen (`resign.ts`: `"first"`, `"same"`, `"branch"` or `"re-signed"`), `payeeProblem` (`payee.ts`), `worstThankGas` (`gas.ts`; for a giver that is a contract, with what its code's check adds, `giverCodeGasOf` in `chain.ts`), `thankCall`, then `receiptOf(handLogsAt(…))` |
| newer Hand | `await findLaterHands(client, core, handId, raiser, { forwarder })`: reads `handsCount` once and announces how many Hands it will read and in how many requests; `run()` reads `hands(id)` for the numbers after this one, newest first (each with its `rootKey`; without a raiser, everyone's), 200 per `eth_call` through the forwarder, at most 20 000; no logs |

**Shaker**: `openAddress`/`openLink` (proves the route against the Hand), `readHand`, `readDescription` (and `readDescriptionOf(hand, matched)` where only a described address's `d` was matched), `shakesLeft`, `carryFor` (the `linkPart` and `publicPart` to pass on in a given shape), `shake` (signs a Shake with the link key: no wallet), `canReshape`, `toAddress`. `shakeAs` is `shake` with the shaker's account standing behind the Shake: the account signs that very Shake as typed data under a domain of its own ([below](#a-shakers-own-signature-on-a-shake)), and the proof rides on the Shake's own list of statements, with no change to Core or to the link's format. `readShaker` and `readShakers` (`shaker.ts`) judge it: `"none"`, `"proved"`, `"unchecked"` (a contract account's signature, until `askSigner` asks the chain) or `"refused"` with the reason. The payee a Shake names is written by whoever makes it and proves nothing about who held the link. Only a proof that holds puts an account on a Shake.

**Giver**: `answerData(words)` → the Give's `dataHash` and the salt that stays with the giver ([below](#the-answer-under-the-gives-datahash)), `signGive` (a key's answer brought to Core's 65-byte form by `toCoreSignature`; a contract's or a wrapped one returned as it came), offline `checkGive` with `askSigner` (`wallet.ts`; ERC-1271 for a deployed account, ERC-6492 for one not deployed yet), then `checkGiveOnChain`, then `encodeGive`. Delivering the give link to the raiser is not the SDK's: the Hand's description names the key answers are wrapped to (`inbox.n1`), and `@ahand/deliver` carries them ([delivery](delivery.md)).

**Payee**: `readPending`, `withdrawCall` with an amount, all that `readPending` reads or a part: anyone may withdraw it to the payee; only the payee sends it elsewhere. The sum read is the way to ask for all of it: when less waits by the time the call runs, Core takes all that is left, and `Withdrawn` says how much.

**Anyone**: `refundCall` from the expiry; `costOf` and `l1FeeOf` (`money.ts`, with a dated price snapshot such as `PRICES` from `@ahand/sdk/app`); `decodeCoreError` (`errors.ts`), `messageIdOf` (`@ahand/sdk/app`).

**Attribution** (`attribution.ts`): `AHAND_BUILDER_CODE`, aHand's Builder Code on base.dev, and `attributionSuffix(attribution?)`, its ERC-8021 suffix: 29 bytes that go after a transaction's data, read only by Base's indexers. Every transaction to Core is aHand's, whoever builds it, so the default is aHand's code; `{ codes }` puts an application's own codes before it (both count), `false` gives none. `dataSuffix(codes)` writes any schema-0 suffix, `codesOf(input)` reads one back. The call builders never add it: the bytes a simulation, a `cast send` line or `exit.html` use stay Core's own. A sender adds it once, at the end of what is sent: viem's `dataSuffix` on the wallet client appends it to a transaction and asks a batch for it as EIP-5792's optional `dataSuffix` capability (an inner call of a batch is read by nobody); a user operation carries it at the end of its call data (viem's `dataSuffix` on `prepareUserOperation`). Core ignores the bytes after its arguments; the passport finds the thank in a tagged input and compares the input byte for byte as before. Test: "passes the passport, and the record keeps the input with its codes as the chain has it" (`packages/sdk/tests/proof.test.ts`).

**Verifier**: `collectRecord`, `passportOf`, `exportBundle`, `verifyBundle` (no network: signatures, hashes and sums keep their verdict; rows built on the file's events and views read `"recorded"`, never `true`), `verifyBundleOnChain` and `rereadRecord` (the file re-read from the chain by block hash; it stops after `MAX_DIFFERENCES`), `thankInputOf` (`proof.ts`; it decodes only places that name the Hand, at most `THANK_TRIES`, in an input no longer than a transaction). Each row is a `Check`: its `verdict` is `true`, `false`, `"not-checkable"` or `"recorded"` (`CheckVerdict`), and its `messageId` is the i18n key of its sentence (`proof.route`, …). A record is public: `collectRecord` and `exportBundle` refuse a live link, whose seed is the route's key. `readBundle` takes exactly Core's arguments for each event and bounds a file by `BUNDLE_MAX_LOGS` and `BUNDLE_MAX_PENDING`; it also reads a file of the same format from an earlier writer that named `hands(id)`'s record `view` or the public part `outside`, and refuses a file that carries both an earlier key and the key it became; `exportBundle` writes only `coreHand` and `publicPart`. The giver row of an account with code rests on the chain's code and reads `"recorded"` offline; `handLogsInBlock` (`chain.ts`); `checkOrder`, `runSteps` (`steps.ts`; each step's `check` is a `RefusalName`, Core's error it guards against); `linkLayout` (`link.ts`: where a link's parts lie, offsets and lengths only, for a page that shows them).

## A shaker's own signature on a Shake

`shakeAs` (`shaker.ts`) adds an account's EIP-712 signature over the Shake it makes. The format follows Core's words:

- domain: name `aHand`, version `shaker/1`, Core's chain and address. Core's own domain has version `core`, so a wallet's signature here is never a Shake or a Give for Core.
- type: `ShakenBy(Hand hand,address account,address lastKey,address nextKey,address payee,uint16 claimBps,uint16 nextClaimBps,bytes32 dataHash)` with Core's `Hand` type. `lastKey` is the link key the Shake comes from: the root key at position 0, then the Shake before's `nextKey` (`lastKeyOf`). `dataHash` is the hash of the Shake's statements without the proof's own, zero for none.
- statements on the Shake's list: `shaker` (the account, a 32-byte word), then either `shaker.r` and `shaker.vs` (a key's signature, ERC-2098) or `shaker.sig` (any other signature, carried as an attached text in base64url).

## The answer under the Give's dataHash

An app writes every Give with the giver's words sealed in it (`packages/sdk/src/answer.ts`):

```text
answer   = keccak256(salt ‖ utf8(words))      salt: 32 random bytes, fresh for every Give; words as normalizeText leaves them
dataHash = dataHashOf([{ name: "answer", value: answer }])      (aHand.data/1, data.ts)
```

- Both signatures cover the Give, so the words are fixed when the giver confirms; at the thanks the `dataHash` reaches the chain in `Given`.
- The salt is inside the hashed bytes, not a statement beside the hash: a reader shown the list sees one 32-byte value and cannot test guesses, so a short answer (a phone number, a street) does not come back from the chain, and the same words on two Hands are two unrelated hashes.
- Empty words are an answer too (`answerData("")`): a `dataHash` of zero would tell the chain the giver wrote nothing.
- **Who holds the salt.** Only the giver. The web app keeps it beside the words in the giver's own record and never sends it: the outbox entry of a delivered answer (`answerSalt`, [delivery](delivery.md)), or, where no outbox entry holds the answer (the Hand names no inbox, the build has no relay, the outbox could not write it), a `given` record of its own (`screens/give/given.ts`). Only with storage refused (some private windows) is it in the tab alone, and the lens says so; the raiser gets the words, not the salt. So the giver alone can prove later what they answered, and chooses to whom; the raiser cannot prove the giver's words to anyone, which matters when an answer names a third person. Under the lens the giver sees the salt on the answer's page (`/my/given/<key>`) and can copy it off the device.
- **Checking.** `isAnswerOf(dataHash, words, salt)`: whoever is shown the words and the salt checks them against the Give's `dataHash`, read from the give link or from `Given`. A wrong or missing salt only fails; opening the signed hash to other words would take a keccak256 preimage.
- **What it does not give.** A Give with a `dataHash` of zero (written before this, or by another app) says nothing about words, and nothing can be added to it later. If the giver's device loses the entry, the salt goes with the words it was kept beside. A later version may also hand the salt to the raiser (in the envelope, or inside the give link): the formula stays, so Gives written now lose nothing.

Core never reads any of this. Tests: `packages/sdk/tests/answer.test.ts`, `apps/web/src/screens/give/flow.test.ts`, `packages/deliver/tests/outbox.test.ts` ("an answer's salt…"), and the give smoke (`tests/e2e/smoke/give.spec.ts`: the salt on the answer's page opens the Give's `dataHash` and is not in what the raiser's inbox received).

## The signed reply

A raiser's reply to a giver can be signed: the Hand's reply key's signature that it replied to that giver on that Hand while the reward stood at one amount (`packages/sdk/src/reply.ts`). The giver keeps it; Signals takes it when the giver downs a Hand that was closed past them. The form is not frozen: it lives in this one file and its tests.

```text
domain   { name: "aHand", version: "signals", chainId, verifyingContract: Signals }
type     Reply(uint256 handId,address giver,uint256 reward,bytes32 dataHash)
key      the Hand's reply key: replySecretOf(master, book, n), HKDF info "aHand.reply/1"
named    its address, as a 32-byte word, under `reply.a1` in the root list of the Hand's description
check    the signature recovers to that address
```

- `signReply(replySecret, fields)` signs it, `checkReply(reply, fields, signature)` checks it as Signals does (65 bytes, a low `s`, `v` 27 or 28) and never throws. `replyTypedData` is what is signed.
- **Its own key.** The reply key is not the inbox key: the inbox key reads the conversation and signs its Nostr events, the reply key signs replies and nothing else, so a leak of one is not a leak of the other. An account whose keys confirmation gives no master gets a random one, kept on the device beside the inbox secret.
- **In the root list.** `reply.a1` stands in the list `dataHash` is the hash of, in every mode, so checking a signed reply never needs the hidden list of an unlisted Hand or the words of a hidden one. A Hand raised before reply keys names none, and its replies carry no signature.
- **Keep the root list.** On a Hand with data, Signals records nobody as the one who asked until someone shows the Hand's whole root list: `mintThank` records the raiser of a list that names no author, `mintThankByAuthor` the author one names. Until then nobody donates on the asking side or downs the giver, so on such a Hand that step needs two transactions, the mint with the list and then the donation or the Down. A Hand whose description `readDescription` reports `lost`, or whose data is not a list in this format, gives up that side for good.
- **Who asked** (`down.ts`). `readAsker` reads the account Signals records, `askingSideOf(hand, asker)` says who donates on the asking side and downs the giver now (the one recorded, else the raiser of a Hand without data, else nobody until a mint), `signalsListOf(statements)` gives the list as Signals is shown it, `namesAuthor` whether it names an author, and `mintThankCall(signals, handId, give, list)` records the raiser of a list that does not, minting its 🙏 and the giver's 🙌. `mintGiveCall(signals, handId, give)` mints the giver's 🙌 alone and needs no list. Both cost only gas, so the app offers them by themselves on a thanked Hand where no donation can be made. The author's consent, which lets anyone bring `mintThankByAuthor` for it, is `authorTypedData({ chainId, signals }, hand)`: `Author(Hand hand)` under Signals' domain, the Hand by Core's own type, so a consent for one Hand does not pass on a twin raised under its number and data by another raiser. Nothing in the SDK or the app asks an author to sign it yet.
- **✋ and 🤝.** `mintRaise(handId)` mints a Hand's ✋ (id 1) once, to its raiser in Core: anyone may send it, for any Hand that was raised, open, thanked or refunded (`raiseMinted(handId)` says it was, `NotRaised` that there is no such Hand). `mintShake(handId, give, shakes, position, consent)` mints a 🤝 (id 2) to the payee of the Shake at `position`, counted from 0 at the root key. `give` is the thanked Give and `shakes` the whole thanked route, else `InvalidRoute`. An account gets at most one on a Hand (`shakeMinted(handId, account)`), a Shake with no margin counts, and one that names nobody or the raiser does not (`NoShaker`). The payee consents: it sends the call itself, with an empty `consent`, or anyone brings its signature of `Shaker(Hand hand,address account,uint256 position,address nextKey)` under Signals' domain. The calls are `mintRaiseCall` and `mintShakeCall`, and what the payee signs is `shakerTypedData`. The app sends both calls from the viewer's own sheet, for the account itself, so no consent is signed there ([app](app.md)).
- **A donation** (`donation.ts`). `readDonation(client, signals, handId, side)` reads who is recorded as having asked, whether the 🙌 was minted and what the side (`asking` or `giving`) donated already. `donationOf(reward)` is what Signals takes, 1 % of the reward rounded up, `donationCounts(amount, decimals, side)` what is counted to each side, `rootOf(sum)` the 👍 a counted sum gives, and `donationCalls` the steps in order, each only when it is needed: the mint on a Hand with data while nobody is recorded, the approval of exactly that sum, `donate`, which names none. The app sends them from `screens/thank/Donate.tsx`. The swaps (`donateV3`, `donateV4`) have no call here.
- **The fields.** `giver` is the signer of the Give the conversation began with. `reward` is the Hand's reward in Core at the moment of the reply: before the gist goes, a giver's app takes a signed reply only when it is the reward in Core when it checks, since a raiser that named a smaller one would make the Down cheaper; for the Down itself it takes a reply whose own price is something and not above Core's, so one added after the reply takes no Down away, and of several signed replies it shows the one that names most. Signals takes any reward not above Core's, zero too, and prices the Down at 1 % of the reward the reply names or, as the giver chooses (`byWhole` in `downRaiserCall`, `raiserDownBase`), of the Hand's whole reward in Core, so a reward added after the reply can also raise what the giver's Down weighs, never without the giver's choice. The app sends the reply's price. `dataHash` is the Hand's dataHash in Core, so a signed reply cannot be carried to another Hand with other data that took the same number after a reorg; for the same reason the raiser's app signs only once Core's `hands(handId)` at the chain's `safe` block holds the Hand.
- **No wallet.** The page that shows the reply field holds the reply secret, so the reply is signed there and no window opens. Its nonce is RFC 6979's: the same secret and fields always give the same signature.

Tests: `packages/sdk/tests/reply.test.ts` (another Hand, giver, reward, dataHash, Signals or chain, another Hand's reply key or the inbox key, a high `s`, a 64-byte form; `reply.a1` in the root list in every mode).

## Gas in USDC

`usdcgas.ts` holds what an app needs to let a person pay gas in USDC with no ETH, through an EIP-7702 account on their own address (Simple7702Account, ERC-4337 EntryPoint 0.8) and Circle Paymaster v0.8, whose addresses are `@ahand/abi`'s `usdcGasOf(chainId)`. Nothing here signs or sends.

- Each action's calls go as one user operation and never beside another action's: `raiseCalls`, `fundCalls`, `extendCalls`, `thankCalls` (the giver's account setup first when there is one), `refundCalls`, `withdrawCalls`, each an `ActionCalls` of its `action` and its `calls`.
- The paymaster: `circlePermit` (the EIP-2612 permit in the network's own USDC domain, no deadline, for at most `PERMIT_CAP`, 0.05 USDC), `circlePaymasterData` (mode 0, then the token, the value and the permit's signature; mode 0 alone uses the allowance left), `CIRCLE_VERIFICATION_GAS` and `CIRCLE_POST_OP_GAS`.
- Its price: `readCirclePrice` (its oracle, its spread, its extra gas), `circleCharge` (its `FeeLib` exactly), `circlePrefund` (what it takes before the calls run, so the balance must cover it and the reward together), and `usdcGasEstimate` for the screen's "about" before anything is signed (the calls' gas plus `OP_OVERHEAD_GAS`, and `DELEGATION_GAS` for an address's first operation, both measured on Base Sepolia).

## Trust: the canonical Core

Core is one contract at one address on every chain, `0x313469E9EC48AaEAE9470496841c50446E28dB49` (`CANONICAL_CORE`): CREATE2 from the deterministic deployer `0x4e59…956C`, the salt `keccak256("aHand.core/1")` and the hash of Core's initcode (`CANONICAL_CORE_BUILD`, the same facts as `contracts/deployments/84532.json`; `coreAddressOf` derives the address). Core cannot be changed at its address; a new version would be another address.

- A link or an address that leaves Core's address out names the canonical Core, and a reader knows it with no options. `LinkOptions.canonicalCore` names another (tests do), and `null` says the reader knows none: such a link is then `no-canonical-core`. The key given as `undefined` (an unset configuration value) is refused with a TypeError rather than read as either. Writers leave the canonical Core's address out; a link that writes it is `non-canonical` (`tests/canonical.test.ts`).
- The passport trusts the canonical Core: its `core` row derives the address from `CANONICAL_CORE_BUILD` and fails for a record of any other address, however well that record agrees with itself. A contract that copies Core's code at another address emits the same events, so nothing else would tell it apart. `passportOf`, `verifyBundle` and `verifyBundleOnChain` take `{ coreBuild }` for another Core (a test chain's, or a later version's): a `CoreBuild`, the factory, salt and initcode hash its address derives from, such as `{ ...CANONICAL_CORE_BUILD, initcodeHash }`, never the address itself, which is refused with a TypeError; a saved bundle's own facts about Core are never read. Test: "a Hand on a twin of Core" (`packages/sdk/tests/proof.test.ts`).

## Trust: fail closed

`getHandFor(clients, trusted)` reads only the Cores in its list. Any other chain or Core throws `UntrustedCore`, which `messageIdOf` maps to `link.untrusted`. There is no "open with a warning". Test: "answers for a trusted Core, refuses an untrusted Core, an unknown chain and a Hand never raised" (`packages/sdk/tests/chain.test.ts`).

## The clock rule

Every "now" is the latest block's timestamp (`chainNow`), never `Date.now()`:

- `stateAt(now)` is "expired" when `closedAt = 0` and `now ≥ expiry`, as Core judges (`refund` passes from the same second; `extend`, `fund`, `thank` refuse from it). Test: "is open one second before the expiry and expired at it; refunded after the refund".
- `expiryAfter` keeps 600 seconds (`EXPIRY_MARGIN`) below Core's 180-day cap, because `eth_call` judges by the latest block and the transaction lands later. Test: "raises at expiryAfter(chainNow, 180 days, cap) without a revert; cap + 1 and a past time are refused".
- `grep -rn "Date.now" packages/sdk/src` finds nothing. The tests' chains run 40 days ahead of the machine (`tests/helpers/anvil.ts`), so a slip shows at once.
- `checkGiveOnChain` succeeding means "this Give is well formed for this Hand", not "it can still be thanked": `checkGive` ignores the expiry and the caller. Ask `simulate(thankCall, raiser)` for that.

## Logs, bounded

No indexer. `findBlockAt(openedAt)` bounds every read; a Hand's events sit at `openedAt` and `closedAt` (`handLogsAt`), and only `Funded`/`Extended` lie between. `findBlockAt` guesses from the chain's real pace (viem's `blockTime`: 200 ms on Base, so five reads find a block on Base Sepolia where a 2 s guess took 35).

Logs are read window by window (`readLogWindows`): never more than 2 000 blocks per call (`LOG_WINDOW`; test "never asks for more than 2 000 blocks in one call"), and less where a node takes less. `logRangeRefusal` tells two refusals apart. A limit of the range (code -32614, Base's own, which Base Sepolia's public RPC sends in an HTTP 413 over 200 blocks and viem hands on as an `RpcRequestError`; an HTTP 413 with no JSON-RPC body; or an error whose message says "block range", "limited to", "max range"…) makes the read ask the same blocks again at the size the node named, else at half the size, down to one block, and no window of that read is larger again. Once a window of that size is taken, the size is kept per client, so its later reads start there; a size is never kept from a refusal alone, nor from a read that never got a window through. Too many results ("more than 10000 results", "too many logs", "response size") is a fact about those blocks only: the window halves there and doubles back after two windows taken, and nothing is kept. A node that lacks the blocks asked ("block range extends beyond current head block", "header not found") and a rate limit are not refusals of the size. `setLogWindow(client, n)` starts a client at a known size (an application can set it from its chain configuration). Any other error is thrown unchanged (tests in `log-windows.test.ts`, against an HTTP node that answers as sepolia.base.org does, and as a lagging node, a node with one dense block and a node that refuses everything do). viem retries a -32005 answer and any HTTP 413 three times (150, 300 and 600 ms apart) before the SDK sees it, Base's -32614 included since viem 2.57.12 (it reads the 413 under the JSON-RPC error), so on such a node each halving costs four requests and about a second. A client started at the node's size (`setLogWindow`; the app's `chain.logWindow`, 200 on Base Sepolia) is not refused at all. `handLogs`, `handLogsAt` and the passport's `readBetween` read this way.

`findLaterHands` reads no log: Core numbers its Hands, so the Hands raised after one have larger numbers, and `hands(id).raiser` says whose each is. From Hand 0 it finds every Hand an account raised (`/my/raised`). Each found Hand carries its number, `openedAt` and `rootKey`. It makes exactly the requests it announced, one per 200 Hands (test "finds the raiser's later Hands by number, newest first, in exactly the requests it announced").

## An account that is not set up yet

Core has no ERC-6492. A giver whose smart account has no code yet signs with a 6492 wrapper; the SDK keeps it as it is until the thank:

```ts
const inner = unwrapErc6492(giverSig)!;                 // { factory, factoryData, signature } via viem's parser; undefined if not wrapped
const setup = { forwarder, factory: inner.factory, factoryData: inner.factoryData };
await checkGiveOnChain(client, core, handId, shakes, give, setup); // one eth_call: forwarder.aggregate3([setup, checkGive with the inner signature])
const calls = [setupCall(setup), thankCall(core, handId, shakes, give)]; // thankCall always writes the inner signature
```

- `setupCall` is `forwarder.aggregate3([{ factory, factoryData }])`, **never a call in the sender's own name**: a wrapper can name any contract and any calldata (for example "the token: transfer to me"), and sent from the raiser's account it would act for the raiser. The forwarder holds nothing and has no allowances (Multicall3 on real networks; `contracts/test/mocks/Forwarder.sol` on a local chain). Tests: "wraps the setup call in the forwarder's aggregate3, never in the sender's own name", "is refused bare, accepted with the setup, and closes the Hand as thanked by [setupCall, thankCall]" and "a wrapper whose "factory" is the token" (`packages/sdk/tests/tx.test.ts`).
- An application can send both as one EIP-5792 batch where the wallet reports atomic support, or in two steps with Core asked again between them.
- Status: only the two-step path (set up, then thank) has run end to end, in the browser with the dev wallet against the stand's forwarder (`tests/e2e/smoke/thank.spec.ts`, "the undeployed account"). The one-batch path is covered by unit tests with a wallet double (`apps/web/src/wallet/send.test.ts`), not in a real wallet, and Multicall3 as the forwarder on a real network has not been run.

## Errors

Which class each function throws, and what to read in it, is in the [README](../packages/sdk/README.md#errors). `decodeCoreError` reads Core's 24 errors and OpenZeppelin's three from any viem error or raw bytes; `simulate` returns only Core's refusals and rethrows anything else. A `LinkError` whose content Core itself would refuse keeps Core's error in `refusal` (`{ name, position }`). `messageIdOf` (`@ahand/sdk/app`) gives the id a screen shows (`core.InvalidClaim`, `link.malformed`, …).
