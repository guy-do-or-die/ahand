# Core: the contract

`contracts/src/AHandCore.sol`, Solidity 0.8.35, OpenZeppelin 5.6.1. It has no owner, no fee, no pause and no upgrade. Nothing but the functions below moves money. `bun run check:core` holds its source byte for byte. Unaudited ([limits](limits.md)).

A Hand locks a reward in one ERC-20 until its expiry. Before the expiry its raiser can pay the reward along a signed route to a giver. From the expiry on anyone can send it back to the raiser.

```sh
cast call $CORE "hands(uint256)(address,uint40,uint40,uint40,address,uint16,uint16,uint256,address,bytes32)" <handId> --rpc-url $RPC
# raiser, expiry, openedAt, closedAt (0 while open), token, payoutGasK, minClaimBps, reward, rootKey, dataHash
```

## Functions

| Function | Who, when | What it does |
|---|---|---|
| `raise(token, reward, expiry, rootKey, payoutGasK, minClaimBps, dataHash) → handId` | anyone | Locks `reward` from the caller. Hands are numbered from 1. A reward of 0 touches no token |
| `extend(handId, newExpiry)` | raiser, before expiry | Moves the expiry later, at most 180 days from now. Every route collected so far stays valid |
| `fund(handId, amount)` | raiser, before expiry | Adds to the reward. Signatures name shares, not amounts, so they stay valid |
| `thank(handId, signedShakes, signedGive, dataHash)` | raiser, before expiry | Checks the route and the Give, closes the Hand, pays each Shake's margin and the giver the rest |
| `refund(handId)` | anyone, from the expiry second | Closes the Hand and pays the whole reward to the raiser |
| `withdraw(token, payee, to, amount)` | anyone all of it to the payee, only the payee elsewhere or a part | Sends `amount` of what waits for `payee` in `token` |
| `checkRoute(handId, signedShakes) → (lastKey, claimBps, routeHash)` | anyone, a view | The route check of `thank` |
| `checkGive(handId, signedShakes, signedGive) → giveHash` | anyone, a view | The route and Give check of `thank`. It does not look at the expiry, the caller or whether the Hand is closed |
| `hands(id)`, `thanks(id)`, `pending(token, payee)` | views | The Hand's ten fields; of a thank the `giveHash` and `dataHash`, the Give's signer `giver`, its `claimBps` and the route's `shakesCount` (Shake entries, not signatures or people); waiting money |
| `handsCount`, `thanksCount`, `refundsCount` | views | Counters. Not a reputation: anyone can raise them |
| `MAX_EXPIRY_PERIOD`, `eip712Domain()` | views | 180 days; the signing domain `aHand`, `core` |
| `handTypeHash()`, `shakeTypeHash()`, `giveTypeHash()` | anyone, pure | The EIP-712 type hashes of a Hand, a Shake and a Give. A type string written out elsewhere is Core's if it hashes to these. Solidity code can import `HAND_TYPEHASH`, `SHAKE_TYPEHASH` and `GIVE_TYPEHASH` from `AHandCore.sol` instead |
| `transferOut` | Core itself only | Each payout runs in a frame of its own, so a failing one undoes only itself |

Each payout gets `payoutGasK × 1000` gas. A payout that fails for any reason (a blocked payee, a broken token, too little gas) is not lost: it waits in `pending[token][payee]`.

## Events

| Event | Says |
|---|---|
| `Raised(handId*, raiser*, token*, reward, expiry, rootKey, payoutGasK, minClaimBps, dataHash)` | every term of the Hand |
| `Extended(handId*, expiry)` | the new expiry |
| `Funded(handId*, amount, reward)` | what was added, and the new reward |
| `Thanked(handId*, token*, reward, dataHash)` | closed by a thank |
| `Shaken(handId*, payee*, position, margin, nextKey, claimBps, nextClaimBps, dataHash)` | each Shake of the thanked route, zero margins included |
| `Given(handId*, signer*, payee*, amount, claimBps, routeHash, dataHash)` | the accepted Give and the giver's amount |
| `Refunded(handId*, token*, reward)` | closed by a refund |
| `Paid(handId*, token*, payee*, amount)` | that amount left Core. Not necessarily what the payee received |
| `Pending(handId*, token*, payee*, amount)` | that amount now waits for the payee |
| `Withdrawn(token*, payee*, amount, to)` | waiting money delivered |
| `EIP712DomainChanged()` | OpenZeppelin's. Core never emits it |

`*` marks an indexed field. In a thank: `Thanked`, then for each Shake `Shaken` and its `Paid` or `Pending`, then `Given` and the giver's payout. An amount of zero has no payout event. In a refund: `Refunded`, then one payout. `invariant_stateRebuildsFromEvents` (`contracts/test/Core.invariant.t.sol`) shows that every state rebuilds from the events.

## Errors in plain words

| Error | Where | Meaning |
|---|---|---|
| `ExpiryTooEarly` | raise, extend | the end date is not in the future, or not later than the current one |
| `ExpiryTooLate` | raise, extend | more than 180 days from now |
| `ZeroRootKey` | raise | no link key: nobody could ever pass this Hand on |
| `MinClaimTooHigh` | raise | the giver's minimum is above the whole reward |
| `NotOpen` | extend, fund, thank, refund | no such Hand, or already closed |
| `NotRaised` | checkRoute, checkGive | no Hand has this number |
| `NotRaiser` | extend, fund, thank | only the raiser may do this |
| `Expired` | extend, fund, thank | time is up, only a refund now |
| `GiverIsRaiser` | thank, checkGive | the giver signed with the raiser's address |
| `ZeroPayee` | thank, checkGive | the Give names nowhere to send the money |
| `InvalidClaim(i)` | route, Give | shares don't add up at Shake `i`. At `i` equal to the number of Shakes, the Give's share is not what the route left |
| `AnonymousMargin(i)` | route | Shake `i` keeps a share and names no one to pay |
| `InvalidKeySig(i)` | route, Give | the link key's signature at `i` is unreadable or another key's. At `i` equal to the number of Shakes, the last key did not sign the Give |
| `InvalidRouteHash` | Give | the Give was signed for another route |
| `BelowMinClaim` | Give | the route leaves the giver less than the raiser's minimum |
| `InvalidGiverSig` | Give | the giver's signature does not check out: a wrong key, or an account that refused or has no code yet |
| `NotExpired` | refund | too early |
| `NotPayee` | withdraw | only the payee may send its waiting money elsewhere, or less than all of it |
| `ZeroDestination` | withdraw | not to the zero address |
| `NothingPending` | withdraw | nothing waits for this payee in this token |
| `ZeroAmount` | withdraw | the amount is zero |
| `AmountTooHigh` | withdraw | the amount is more than waits for this payee in this token |
| `InexactTransfer` | raise, fund, payouts, withdraw | the token moved another amount than asked. Inside a payout this becomes `Pending` |
| `NotCore` | transferOut | only Core may call it |
| `Reentered` | raise, extend, fund, thank, refund, withdraw | a token or an account called back in while one of them ran |
| `SafeERC20FailedOperation(token)` | raise, fund, withdraw | OpenZeppelin's: the token answered a transfer with `false`. `withdraw` is not wrapped in `try`, so it reaches the caller |
| `InvalidShortString`, `StringTooLong` | never | OpenZeppelin's, from the signing domain's name |

The SDK decodes every one of them (`CORE_ERRORS_ABI` in `packages/sdk/src/errors.ts`). The words the app shows for each are in `apps/web/src/i18n/common/en.ts` and `ru.ts`, under `core.<Name>`.

## The check order

`thank` checks in this order and stops at the first wrong thing:

```
NotOpen → NotRaiser → Expired → GiverIsRaiser → ZeroPayee
→ each Shake i: InvalidClaim(i) → AnonymousMargin(i) → InvalidKeySig(i)
→ the Give: InvalidClaim(n) → InvalidRouteHash → BelowMinClaim → InvalidKeySig(n) → InvalidGiverSig
```

`checkGive` checks `NotRaised`, then the same from `GiverIsRaiser` on. Core's tests `test_thank_firstWrongThingIsNamed`, `test_checkGive_firstWrongThingIsNamed` and `test_route_firstWrongThingInTheGiveIsNamed` hold the order (`contracts/test/Core.t.sol`). The SDK has it as data (`checkOrder` and `runSteps` in `packages/sdk/src/steps.ts`), and `/check` shows it step by step.

## The giver's signature

A giver with no code, or with an EIP-7702 delegation, is checked by its key. Otherwise, or if the key did not sign, the address's code decides (ERC-1271). Core has no ERC-6492: an account that has no code yet must be set up before the thank ([sdk](sdk.md#an-account-that-is-not-set-up-yet)).
