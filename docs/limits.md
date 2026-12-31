# What it can't promise

Core is the contract `contracts/src/AHandCore.sol`. It has no owner, no fee and no switch, so every limit below holds for every Hand, and nobody can lift one for a single Hand. The first twelve are Core's own, the twelve that `/core` lists. Then two risks of the token, eight of this site, and six of Signals (`contracts/src/AHandSignals.sol`), the contract beside Core that keeps ✋, 🤝, 🙏, 🙌, 👍 and 👎.

## Core

### 1. Thanking is voluntary

Only the raiser can call `thank`. A raiser can get help and let the Hand run out, and from the expiry on anyone can `refund` the whole reward to the raiser. Nothing in Core makes anyone pay.

### 2. Whoever passes it on relies on the raiser and the giver

A Give is signed by the last key of a route and by the giver. Anyone who held an earlier key, the raiser included (the raiser holds the root key), can sign a shorter route that leaves later people out, and the giver can accept it. Core only makes this visible: the thanked route is in the `Shaken` and `Given` events.

### 3. A second address is invisible

`thank` refuses a Give whose signer is the raiser's own address (`GiverIsRaiser`). It compares addresses and nothing more: a raiser who answers from a second address looks like any other giver.

### 4. A very long route can't be thanked

Core bounds neither the length of a route nor the gas a payee spends. One transaction carries at most 131 072 bytes and 16 777 216 gas (EIP-7825), so:

- by size, a route of more than 369 Shakes can't be thanked when each Shake stands in the calldata by itself, as this site and the SDK write it. The calldata may also point many places of the route at the same bytes, so one Shake that passes the Hand to its own key and keeps nothing can stand at every place: a thousand of them are thanked, and 2 500 still fit by size and are stopped by gas alone (`test_route_repeatedShakeIsBoundByGasNotSize` in `contracts/test/Core.t.sol`).
- by gas, with a token that runs the payee's code on every payment, each paid Shake may burn the Hand's whole payout gas. At 200 thousand gas per payout that is at most 66 paid Shakes, at this site's default of 250 thousand at most 55.

Only that branch is stuck: anyone holding the link can pad a branch with empty Shakes, and a giver reached by a shorter branch can still be thanked. The SDK counts this before a thank is sent (`worstThankGas`, `LONGEST_ROUTE` and `shakesLeft` in `packages/sdk/src/gas.ts`, from figures Core's own test measures).

### 5. Tokens that change balances by themselves don't fit

Core takes in exactly the reward or refuses the raise (`InexactTransfer`), and a payout counts as `Paid` only when Core's balance dropped by exactly that amount. With a token that grows, shrinks or takes a cut on its own, the last payees can be left `Pending` until transfers come out exact again, and a payee can receive less than `Paid` says. Any surplus, and any token sent to Core directly, stays in Core forever.

### 6. Money for a blocked address waits

A payout that fails for any reason stays in `pending` for that payee, and the rest of the route is paid. Anyone may `withdraw` it to the payee, all of it or a part, and only the payee may send it to another address. So a sum a token will not move in one transfer leaves in parts, even for a payee that cannot call Core itself, such as a split or a charity's contract (`test_oda1279_L3_strangerDeliversInPartsToAPayeeThatCannotCallCore` in `contracts/test/Core.oda.t.sol`). A stranger may deliver it a unit at a time. Every unit still reaches the payee and the stranger pays the gas. An amount above what waits takes all that waits, so the payee's own call naming the sum it read takes all that is left when such a unit lands first, and never fails for it (`test_withdraw_aStrangersDustOnlyCostsTheStrangerGas` in `contracts/test/Core.t.sol`).

### 7. A Shake or an answer can't be taken back

Shakes and Gives have no deadline of their own and cannot be revoked. They count for as long as the Hand is open, after `extend` and `fund` too. The one exception is a helper whose address is a contract account: Core asks it again at the thank, so once its keys or code no longer confirm the signature, the answer stops counting until it signs again (`InvalidGiverSig`).

### 8. At most 180 days at a time

`raise` and `extend` reach at most `MAX_EXPIRY_PERIOD`, 180 days, ahead. If the raiser misses an extension, the reward goes back and every route collected so far is dead: a closed Hand can't be thanked.

### 9. Lose the root key and only the way back remains

Every route starts with a signature of the Hand's root key. Without it nobody can be thanked, and after the expiry the reward goes back.

### 10. Nobody can fix it or rescue anything

Core has no owner, no admin, no fee and no rescue function. A mistake in it is permanent. Naming Core itself (or any contract that cannot withdraw or sweep ERC-20 tokens, such as Tip or Signals) as a payee permanently locks that share; the app refuses known protocol contracts as payees.

### 11. A refund can be pushed into waiting

Anyone can `refund` after the expiry. Someone who sends it with too little gas can leave the reward `Pending` instead of delivered. Then one `withdraw`, which anyone may send to the raiser, delivers it.

### 12. Unaudited

No professional audit of Core has been done. What was checked instead, by whom and on which commit: [reviews](reviews.md).

## The token

### 13. A token can stop moving

If a token stops moving or changes its rules after a reward is locked, everything Core holds in it is stuck: rewards, waiting money and the way back to the raiser. Nobody can rescue it.

### 14. USDC has an issuer

USDC's issuer can freeze any address, Core's own included, or the whole token. A frozen payee's money waits in `pending`. If Core itself is frozen, every Hand in USDC is stuck, the way back included. With the lens on, `/raise` says so under the reward.

## This site

### 15. This site's code reads your link

A server never receives what follows `#` in an address, but the code this site serves reads it in your browser: that is how a link opens. A dishonest or look-alike site could keep a copy of a link, or write another payee into a Shake. Check the address bar. Money moves with no site at all: `/without-us` lists the three ways, and [`contracts/exit/README.md`](../contracts/exit/README.md) the one with `cast`.

### 16. Another site can ask for the same keys confirmation

A raiser's link keys and inbox key come from one signature of a fixed text (`keysText` in `packages/sdk/src/keys.ts`). The text names this site, and a wallet may warn when another one asks for it, but not every wallet does. A site that gets the signature can rebuild that raiser's links and read the answers sent to them. It can never take a reward: only the raiser's account thanks or gets it back.

Hands raised before the text was have keys from an earlier message that names no site (`keysTypedData`), so for them no wallet can warn.

What a person's devices keep for each other on the relays opens with the same signature ([delivery](delivery.md#what-a-persons-devices-keep-on-the-relays)). Whoever gets it, or the mailbox of an account that logs in by email, reads the person's hands, answers and conversations, and can write as them. "Change keys" in the person sheet puts what comes later under new keys. It takes back nothing that was read, the Hands already raised keep the keys they have, and it does not help against someone who still has the wallet or the mailbox. A device keeps the unlock by default ([app](app.md)), so whoever has the browser profile has what the confirmation gives. The other devices learn of the change from the relays: one that reaches too few of them in four seconds may still raise a hand under the earlier keys.

### 17. A login account depends on Privy

Someone who logs in with email, a social account or a passkey gets a wallet that Privy keeps ([app](app.md#logging-in-through-privy)). Using it needs Privy's service. While it does not answer, that person cannot log in, raise a Hand, thank, open the answers that came or send money out. Money already in Core waits for that account as for any other, and a reward whose time is up can still be sent back by anyone, but it goes to the same address. If Privy closed for good, nobody could use that address or what lies on it, except someone who holds its key outside Privy, and this app has no way to take the key out.

### 18. Answers travel through relays, five public ones and aHand's own

An answer goes sealed to six Nostr relays: five public ones of different operators and aHand's own. They can't read it, but they see which inbox it is for, when it was sent and fetched, and the IP addresses of the devices that send and fetch it ([delivery](delivery.md#what-a-relay-sees)). When none of them can be reached, the answer travels as a link instead.

### 19. The preview server sees what stands before `#`

For a link preview the view server reads the address before `#`: the chain, the Hand's number and `d`, which for an unlisted Hand is its title and for a public Hand its title and details. Its host sees that too, with the robot's or visitor's IP address ([view server](view.md#what-it-keeps-and-logs)). A hidden Hand's address carries nothing before `#`.

### 20. Inside Farcaster the page around the app is trusted too

Farcaster's web client shows the app in a frame on farcaster.xyz. Code running on that page (its operator's, or a script planted there) can cover the frame, make it transparent or move it under a press meant for something else. An account logged in by email confirms on the app's own screen with no window of its own while the lens is off, so such a press could send from it. A browser extension's or a phone app's own window can't be covered that way. No other site can do this: only farcaster.xyz may frame the app.

The address bar there names farcaster.xyz and not aHand, so it doesn't tell a look-alike mini app from this one ([15](#15-this-sites-code-reads-your-link)). A look-alike can ask for an email, have the real code sent to it and ask for that too. aHand there asks for Farcaster's own account first, and offers the email only when none came or Farcaster is slow to answer. For more than small sums open the site itself.

### 21. A notification can be false, and tells the site's server who waits for what

You can be told that something came to your Hand, or to your answer, inside a Farcaster client and in a browser where you turned notifications on. The server can't read what came, so anyone who knows a public Hand's address can send it noise and make it ring. In a Farcaster client noise rings once a day, not more, until you have read something genuine. But noise that rang first can keep a real answer from ringing that day, and a flood of it may use up the notifications the client allows you for all your Hands and for thanks. A browser drops no repeats, so there noise may ring again as soon as you have closed the one before. The answer is in the app all the same, so look there too.

A browser's notification goes through the push service of that browser: Google's for Chrome, Edge and Brave, Mozilla's for Firefox, Apple's for Safari, Microsoft's for Edge on Windows. The words are encrypted to the browser, so the service can't read them. It sees that this site sent something to your browser, when, and how long it was, and it can tie together all that reaches that browser. Notifications belong to the browser and not to the account: logging out does not turn them off, and what comes to the Hands and answers opened there may still ring in it. On a device others use, turn them off in the person sheet.

The wish to be told is kept on the public relays, for this site's notify server alone to read. A relay may lose it, and then nothing rings until you open the app there again. Anyone who reads the relays may see which keys are waited on. A public Hand's key is known, so they can see that its raiser wants to be told. The server reads, when something comes, the client's token or the browser's push address for you together with the key, and for a giver also the Hand and the address that signed the answer, and forgets them. The node of an open list tells it of each comment under a public Hand, which is public already. Every page tells it which sealed answer or message it sent and to which key, and which transaction thanked whose answer. So its host sees the sender's IP address with them, and can tell which chat key belongs to the address that was thanked. Whoever steals the server's key can read those tokens and addresses from the relays and send you notifications in aHand's name until you switch them off ([notifications](notify.md#limits)).

### 22. This site counts what is done on it

The app tells this site's own server which screen was opened, which step was taken, which error came and how fast the page was, as words of closed lists. The server adds one to a counter of the day and keeps nothing else: not who, not which Hand, not what was typed ([counts](count.md)). Yet a day with few people can tell of one of them: put beside the chain, where raises and thanks stand with their accounts, a count of one login or one refusal is most likely the one person's who raised that day. The host that runs it still sees each such request with its IP address and its moment, as it sees every page you open. A browser set not to be tracked (Global Privacy Control, Do Not Track) sends none, and neither does the copy of the app you keep. Anybody can send false numbers, so they prove nothing. The details of a crash leave only when you have read the text and pressed Send.

aHand pays the gas of a Hand with no reward on this site, for a wallet Privy keeps and inside a Farcaster phone app, and such a raise or thanks goes through this site's server too ([gas paid by aHand](sponsor.md)). From a wallet Privy keeps, the host sees the IP address, the account and its Privy login in one request. Inside a Farcaster phone app the page asks for the cost to be sent to your address, and the host sees the IP address, that address and the number of your Farcaster account (its fid) in one request. The server keeps none of them, and the chain shows that aHand paid.

## Signals

### 23. Only the one recorded as having asked speaks for the asking side

Signals records one account as the one who asked through a thanked Hand, and only that account donates on the Hand's asking side and puts a 👎 on its giver. On a Hand without data it is the raiser. On a Hand with data nobody is recorded until someone shows the Hand's whole root list: `mintThank` records the raiser of a list that names no author, `mintThankByAuthor` the author a list names, with that author's consent. Until then nobody donates on that side and nobody puts a 👎 on the giver (`AskerNotRecorded`), so the raiser sends the mint first. A Hand whose root list is lost, or whose list names an author that is not an account or is the giver, has nobody on its asking side, for good. Showing the list puts it on the chain for good. The words of a hidden Hand, and an unlisted Hand's details, stand there behind a salt ([links](links.md#the-description)), so no guess can be checked against them. An unlisted title stands there as a bare hash: until then only those who had the link, and the servers that draw its preview, saw it in `d`, and from then on anyone who reads the chain can check a guess of it. The app says so under the lens before the raiser sends the list.

### 24. The donees are the owner's word

Signals' owner keeps the list of donees, and a 👍 is worth what reaches them. Signals refuses only addresses a payment can never reach or that keep it for good: 0, 1, 2, Signals itself and Core. A donee that can hand a donation back, such as a Uniswap pool or the PoolManager, a router or any contract a donor can draw from, makes 👍 cheap or free (`test_oda1280_L6_aPoolManagerDoneeGivesFreeUps_pinned` in `contracts/test/Oda1280Swap.t.sol`). The owner lists only plain accounts of known recipients, or a recipient's own wallet that many people have confirmed, never a pool or a router, nor the measure: a payment to it reaches nobody. Signals keeps a donee's address alone. The name the app shows for it is this site's word: its configuration names the address (`funds`), and an address it does not name is shown as it is. A donee may also be an account somebody else holds for the fund. Then that one gets the money, takes its fee and passes the rest on, and neither Signals nor this site can see that it did. The app names both wherever it names the fund.

What the owner changes acts in the same block, with nothing said before it. On Base the owner is aHand's Safe, two keys of three. A donee listed or a measure named by mistake, or by someone who took two of those keys, counts from that block on, and putting it right takes nothing back: what was counted stays counted. The [watcher](watch.md) tells of a change once it is made, not before.

### 25. A reader names one Signals, and a new one starts from nothing

Anyone can deploy another Signals over the same Core, and it records the same Hands with the same events. A reader that counts ✋, 🤝, 🙏, 🙌, 👍 or 👎 names the one Signals it trusts by its address and reads only that one's events, as this site does with the address its configuration names (`signals`). One that reads every contract's events may count a Hand twice, or take a stranger's event for its own. A signed reply, an author's consent and a consent to a 🤝 are signed for one Signals at its address, so a new deployment takes none of those given before: a giver's 👎 needs a reply signed for it (`NotReplied`), an author's 🙏 and a 🤝 brought by someone else a consent given to it (`NoConsent`), and what each account has `counted` and has been `downed` starts at nothing. A new Signals takes away the 👎 of every giver whose Hand is still within its window, so it is deployed only once those windows have closed. The token Signals counts in is the owner's to change (`setMeasure`): from then on a Hand in the old one takes no 👎 and no plain donation, and the app promises a 👎 only by the one it reads from the chain, never by its build's.

### 26. A reply names a Hand by its number and its data, not by its raiser

A reply signed for a giver names the Hand's number, the giver, the reward and the hash of the Hand's data. If the chain is reorganised and another Hand with the same data, and a reward not below the one the reply names, comes to stand under that number, the reply passes there too, and a 👎 put with it marks that Hand's raiser (`test_oda1280_L4_aReplyOnATwinMarksOnlyTheCopier` in `contracts/test/Oda1280.t.sol`). The data names the key that signs the replies, so the raiser marked is one whose data names that key: the same raiser with the Hand raised again, someone who copied another's data, or someone who raised data another prepared. No raiser is marked by a reply from a key their data does not name. The contract cannot tell the two Hands apart. This app signs a reply only once the Hand stands in a block the network calls safe.

### 27. A helper you replied to chooses which of your rewards its 👎 is 1 % of

When you reply in the chat, the app signs that you replied to this helper while the reward stood at what it was then. If you then thank someone else, or let the Hand run out, the helper may put a 👎 on you and choose its price: 1 % of the reward your reply named, or 1 % of the Hand's whole reward in Core, which is what it ended with. So adding to the reward after replying raises the 👎 a helper you passed over can put, even on a Hand raised with no reward. All the 👎 from helpers on one Hand together still take at most 1 % of its reward. Who comes first takes the room: anyone you replied to, at any reward, may take all of it by paying all of it, and nothing of it reaches you or the helpers. The app prices a 👎 by the reply's reward.

A 👎 on the raiser shows Signals the whole list of the Hand's data, and nothing in the contracts bounds that list. Past about 2 030 statements the 👎 no longer fits a plain transaction, only one of an account with code of its own, though `checkReply` still accepts the reply. This SDK reads no reply key from a list of more than 256, so the app says before the first word that such a hand leaves no 👎. Another application has to look at the length itself.

### 28. ✋ and 🤝 count Hands, not people or merit

Both cost gas alone, so their numbers are cheap to raise. A ✋ goes to the raiser of any Hand, also one nobody answered, so anyone can fill a row of ✋ for the gas of raising Hands with no reward. A 🤝 is one for an account on a Hand, however many of its Shakes name it, but a route can pass through several addresses of one person, and each of them can take one.

A 🤝 goes only to an address a Shake of the thanked route names. A pass that names nobody can never bring one (`NoShaker`): the Shake is signed, and no address can be added to it later. In this app a pass that keeps nothing names the account that is in unless the one who passes the Hand on chooses "No one"; with no account in, on a hidden Hand and for a pass made anonymously it names nobody unless asked, and such a pass brings no 🤝. Nor does the raiser get one on its own Hand.

A 🤝 ties an address to the Hand in public, for good. Core's `Shaken` event already did that at the thank, for every address the route names and whether a margin was kept or not, so whoever does not want to be seen on a route names nobody, or an address not known as theirs.

A 🤝 is taken by showing Signals the whole route, 160 bytes a Shake, so a route of more than about 815 Shakes does not fit one ordinary transaction. This SDK never thanks one longer than 369. One thanked by other means brings a 🤝 only through a contract that writes the route out itself, with the shaker's signed consent.

### 29. A 👎's words are as safe as the relays and as private as the Hand's link

The words of a 👎 are not on the chain: the relays keep them, promise nothing, and keep them 180 days, while the 👎 stays for good. Whoever holds a link of an unlisted or hidden Hand reads every 👎's words on it, and a link passed on passes them on. A record reaches the relays seconds after its `Down`, and its end says only its back-dated time. Whoever watches a relay as records arrive, with no link and no part in running it, can tie a record to its `Down` by that time, as Downs are few, and so its tag to the Hand's number, unlisted or hidden. A later reader of the relay can do the same by the back-dated time alone, which lies at most two days before the sealing, wherever fewer than one 👎 a day or two was put: then how many records the Hand has, and who later reads that tag, which is who holds its link (the relay that serves them sees their network addresses). The relay that takes the record also sees the network address it came from beside the `Down`'s account, as for answers. A random wait before the first send would weaken the tie only if it were longer than the time between two Downs, which the device cannot promise while its tab may close. A person's sheet asks for the public tag of every Hand where a 👎 was put on them, the ones that hide something too, so a relay learns that the network address reading them looked at that person. A Hand's own page asks for its tag only where Signals says the Hand has a 👎 or could not be read, or a list names one. On a public Hand anyone may put records under its tag, and on another Hand anyone who holds its link: a reader finds the Hand's own Downs on the chain, by Signals' state at past blocks, and takes only the records of those, so a flood that names other transactions hides nothing. Where no RPC of the build keeps that past state, a reader proves records by their receipts instead, of 32 transactions at most, a list's proven ones first, and then a flood can hide words that only the relays carry. A 👎 put before the words were keyed had its words stored nowhere.
