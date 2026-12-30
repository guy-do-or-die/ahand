# Signals

`contracts/src/AHandSignals.sol` is a contract beside Core. It reads Core, and Core does not know of it: a Hand is raised, thanked and refunded the same whether Signals is there or not. It holds six Signals of an account, with the ERC-1155 interface so that wallets and explorers can show them. A Signal cannot be moved or approved.

| Signal | Number | Whose | How it comes |
|---|---|---|---|
| ✋ | 1, `SIGNAL_RAISE` | the raiser of a Hand, whatever became of it | `mintRaise`, by anyone |
| 🤝 | 2, `SIGNAL_SHAKE` | the payee of a Shake on a thanked route, once a Hand, never the raiser | `mintShake`, by the account or with its signed consent |
| 🙌 | 3, `SIGNAL_GIVE` | the signer of the Give the raiser thanked | `mintGive`, by anyone |
| 🙏 | 4, `SIGNAL_THANK` | who asked through a thanked Hand: the raiser, or the author its data names | `mintThank`, or `mintThankByAuthor` with the author's consent |
| 👍 | 5, `SIGNAL_UP` | whoever a donation counted for | the square root of the whole dollars counted |
| 👎 | 6, `SIGNAL_DOWN` | the raiser or the thanked giver of a Hand that ended | the square root of the whole dollars downed |

The first four cost gas alone and count Hands, not people or merit ([limits](limits.md#28--and--count-hands-not-people-or-merit)).

## A donation

Each side of a thanked Hand can send 1 % of its reward, once, to a donee the owner lists: the giver, and on the asking side the account Signals records as having asked. While it records nobody, that is the raiser of a Hand without data, and nobody on a Hand with data ([limits](limits.md#23-only-the-one-recorded-as-having-asked-speaks-for-the-asking-side)). `donate` takes a Hand in the measure, the token Signals counts in (USDC). `donateV3` and `donateV4` swap another token into it on Uniswap. The money goes straight to the donee. Of the asking side's, half is counted to the one who asked and half to the giver. Of the giver's, half is counted to the giver and the rest to nobody.

## A Down

Within 30 days of a Hand's end (`DOWN_WINDOW`), a giver whom the raiser replied to and did not thank can put a 👎 on the raiser (`downRaiser`), and the one who asked can put one on the thanked giver (`downGiver`). The one who asked pays 1 % of the reward. A giver pays 1 % of the reward the raiser's reply names or, by choice, of the whole reward. Either is paid to a donee or out of what was counted for them. All the 👎 of one Hand on its raiser take at most 1 % of its reward together. The marked account gets nothing. That the raiser replied is shown by a [signed reply](sdk.md#the-signed-reply).

Tests: `testFuzz_donate_onlyTheRaiserOrTheGiver` and `test_donate_handWithData_nobodyOnTheAskingSideBeforeAnAsker` in `contracts/test/Signals.t.sol`, `test_downRaiser_costsOnePercentOfTheRewardTheReplyNames` and `testFuzz_downRaiser_oneOfTwoRewards` in `contracts/test/Word.t.sol`.

A Down carries `textHash`, which Signals keeps in its `Down` event and never reads: what its words commit to. The words themselves are not on the chain. The app seals them into one record a 👎 and keeps it on the delivery relays under the Hand's own tag (`packages/sdk/src/why.ts`, [delivery](delivery.md#the-words-of-a-)). Who can read them goes by what the Hand hides:

| | public | unlisted | hidden |
|---|---|---|---|
| `textHash` | `keccak256` of the words | keyed by the Hand's salt: `keccak256(abi.encode(keccak256("aHand.down.text/1"), commitKey, keccak256(words)))` | the same as unlisted |
| who reads the words | everyone: the key comes from the dataHash | whoever holds a link of the Hand, the raiser too: the key comes from the salt inside the link | the same as unlisted |
| what is hidden | nothing | the words, from anyone without the link; that a record is this Hand's, except by the time it reaches the relays ([limits](limits.md#29-a-s-words-are-as-safe-as-the-relays-and-as-private-as-the-hands-link)) | the same |

The words are trimmed, NFC, with line ends as LF, and zero stands for none. A record names its 👎's transaction and the place of its `Down` in it, so a reader proves it with one receipt (`verifyWhy`): Signals' own event, of this Hand, whose `textHash` these words make. A 👎's words are never anonymous: they commit to the account that put it.

## What the owner can do

Name the measure, name the contract that answers how the Signals look (`contracts/src/AHandSignalsMeta.sol`), list donees and take them off, and hand Signals over or give it up. Each acts at once, except handing over: Signals passes to the new owner only when they accept it. On Base the owner is aHand's Safe, two keys of three. The owner cannot mint, take away or move a Signal, and has no say in any Hand. What a donee's word is worth: [limits](limits.md#24-the-donees-are-the-owners-word).

## Where it is, and who reads it

The deployments page says on which network Signals is and from which build ([deployments](../contracts/deployments/README.md#chainid-signalsjson-ahandsignals)). The SDK reads and calls it ([SDK](sdk.md#the-signed-reply)). The app does so where its configuration names it (`signals`): signed replies, `/down`, money to a fund after a thank, and a person's Signals in their sheet ([app](app.md)). A configuration that names none gives the app as it is without Signals.
