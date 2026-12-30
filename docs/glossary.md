# Glossary

One concept, one word. Each row is a word the app shows, in English and in Russian, the catalogue key where it stands, and Core's name for the same thing. Core's names appear on screen only with the lens on (the details), set in mono. The catalogues are `apps/web/src/i18n/common/` and `apps/web/src/screens/*/` (`en.ts`, `ru.ts`), and the kit's `apps/web/src/ui/words.data.ts`. Russian speaks as lowercase «вы». An account, and whoever passed a Hand on, is never called a person on screen: an app or an agent takes part as anyone does, so a sheet is an "Account" and a route counts passes.

The protocol's own terms, as Core defines them, are in [core](core.md) and in Core's comments. `00-project/glossary.md` is the earlier Core's.

| Concept | English | Russian | Key | Core's name |
|---|---|---|---|---|
| Hand | hand | рука | `common.state.closed` | `Hand`, `handId` |
| Raise | Raise a hand | Поднять руку | `common.word.raise` | `raise`, `Raised` |
| Reward | Reward | Награда | `raise.reward.label` | `reward` |
| The question on a Hand | Who could help? | Кто мог бы помочь? | `hand.who` | none |
| Its answer that opens a Shake | Someone I know | Кто-то из знакомых | `common.word.shake` | none |
| Its answer that opens a Give | Me | Я | `common.word.give` | none |
| Shake | Pass it on | Передать дальше | `shake.title` | `Shake` |
| A pass under one's name | Pass it on under your name? | Передать от своего имени? | `shake.name.title` | `shaker` statements (SDK) |
| A pass with no name | Anonymously | Анонимно | `shake.name.none` | none |
| A share kept | keep a share | взять долю | `landing.shake.say` | `claimBps − nextClaimBps`, margin |
| A position on a route | Pass {n} | Передача {n} | `check.ruler.shake` | `position` |
| Route | route | путь | `check.offline.left` | `signedShakes`, `routeHash` |
| Give | I can help | Могу помочь | `give.title` | `Give` |
| Answer | answer | ответ | `give.done.title` | `SignedGive` |
| Signed reply | the raiser's reply | расписка | `down.none.signedReply` | Signals' `Reply`, signed by the key under `reply.a1`; "signed reply" only under the lens |
| Thank | Thank | Поблагодарить | `my.answer.thank` | `thank`, `Thanked` |
| Down | Put a 👎 | Поставить 👎 | `down.title` | `downRaiser`, `downGiver`, `Down`; the Signal 👎 |
| A 👎's words | Why, in one line | Почему, одной строкой | `down.why` | `Down`'s `textHash`, keyed by the Hand's salt where it hides its words; the record on the relays (`why.ts`) |
| Where they stand under a Hand | Why the 👎 | Почему 👎 | `hand.whys.title` | the proven records of the Hand's `Down`s |
| Signals | Signals | Сигналы | `common.person.signals` | ✋, 🤝, 🙌, 🙏, 👍 and 👎 of `AHandSignals`, in a person's sheet and in what is added to them; ✋ (`SIGNAL_RAISE`, for raising a Hand) and 🤝 (`SIGNAL_SHAKE`, for passing a thanked Hand on) are counted in the sheet; ✋, 🤝 and 🙏 are recorded from the viewer's own sheet, by a press on the disc that carries what waits, and 🙏 also in the quiet row under a thank ("Recording the marks") |
| Donee | fund | фонд | `thank.fund.row.any` | `Donee`, `donees`; a fund the configuration names is shown by its name, with who passes the money on to it when that is not the fund itself ("via", «через») |
| Donation | Send money to a fund | Отправить деньги в фонд | `thank.fund.row.any` | `donate`, `Donated` |
| Recording the marks | Record | Записать | `thank.signals.row` | `mintThank`, `mintGive`: 🙏 and 🙌 alone, with no money |
| Refund | Send the reward back | Вернуть награду | `hand.refund.title` | `refund`, `Refunded` |
| Expired | Time's up | Срок вышел | `common.state.expired` | `expiry` |
| Extend | Keep it open longer | Продлить | `care.extend.title` | `extend`, `Extended` |
| Fund | Add to the reward | Добавить к награде | `care.fund.title` | `fund`, `Funded` |
| Payout | every payout | все выплаты | `thank.done` | `Paid`, `Pending` |
| Paid | left the contract | ушло из контракта | `thank.left` | `Paid` |
| Receipt | receipt | квитанция | `print.receipt.title` | the thank's events (`Thanked`, `Shaken`, `Paid`) |
| Waiting money | Waiting for you | Ждёт вас | `common.word.waitingForYou` | `pending` |
| Withdraw | Take it out | Забрать | `waiting.withdraw` | `withdraw` |
| Withdraw to the payee | Deliver | Доставить | `waiting.withdrawToPayee` | `withdraw` to the payee |
| Raiser | raiser | поднявший руку | `check.now.thanked-other` | `raiser` |
| Author | author | автор | `down.none.author` | `author` in a Hand's data (Signals' `mintThankByAuthor`); only this person is «автор» |
| Giver | helper | помощник | `thank.answer.them` | `giver`, `signer` |
| Anyone else | Someone | Кто-то | `common.person.other` | an address |
| An account's own page | Copy the link to this account's page | Скопировать ссылку на страницу этого аккаунта | `common.person.copyLink` | none: `/p/<address>`, the page a person's name leads to; its heading is "Account" («Аккаунт», `person.title`) |
| Public | Public | Открытая | `common.word.public` | `d` with title and details |
| Unlisted | Unlisted | По ссылке | `common.word.unlisted` | `d` with the title |
| Hidden | Hidden | Скрытая | `common.word.hidden` | a bare address |
| A Hand the site does not show | {site} doesn't show this hand | {site} не показывает эту руку | `hand.notShown` | none: the configuration's `notShown`, a list of Hands' paths; never "hidden", which is the mode above |
| A Hand on the other site | Open it on {site} | Открыть на {site} | `common.openThere` | another chain: the configuration's `elsewhere` |
| Cost | cost about | стоило около | `thank.spent` | gas |
| Keys confirmation | Unlock links and replies | Открыть ссылки и ответы | `my.unlock` | the keys text (`keysText`) |
| Going over to new keys | Change keys | Сменить ключи | `common.person.settings.sync.change` | the next turn of the keys text |
| Log in | Log in | Войти | `logIn` | an account |
| Relay | relay | реле | `give.relay.what` | a NIP-17 relay |
| Network address | network address | адрес сети | `common.otherNetwork` | an RPC URL, `chain.rpcUrls`; a kept copy takes one typed on `/without-us` |
| Passport | passport | паспорт | `proof.title` | `verify` |
| The lens | Show details | Показать подробности | `common.lensToggle` | the specialist layer |

## Words the screens never use

The words guard (`apps/web/tests/guards/words.test.ts`) fails on these anywhere on the human layer:

- English: wallet, gas, transaction, sign, escrow, custody, donation, bounty, fee, pot, pocket, hop, recipient, safe.
- Russian: кошелёк, газ, транзакция, подпись, эскроу, кастоди, донат, баунти, комиссия, безопасность.

Not on the human layer: keys with a `lens` segment and the local dev wallet page, where Core's own names stand. Two phrases are allowed by key: "safe" («в безопасности») on `/waiting`, and "Connect a wallet" where `/without-us` quotes a block explorer's own button.
