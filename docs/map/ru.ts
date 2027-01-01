// The people's part of the map in Russian: each sentence of its pictures and pages under the English
// one it says, blanks collapsed. Change the English, and its line here changes too: the check names a
// sentence with no Russian and a line that nothing says any more. The words are the site's own (docs/glossary.md).
const ru: Record<string, string> = {
  // The page around them
  "For people": "Для людей",
  "What aHand is and how one hand goes from raise to thanks, in plain words.": "Что такое aHand и как рука проходит путь от просьбы до спасибо, простыми словами.",
  "From raise to thanks": "От просьбы до спасибо",
  "What you can count on": "На что можно рассчитывать",
  "How it works, with numbers": "Как это работает, с числами",
  "What aHand can’t promise": "Чего aHand не может обещать",
  "The words aHand uses": "Слова aHand, есть и русские",
  "The whitepaper": "Белая книга, есть и по-русски",
  "In this picture": "На картинке",
  "Step by step": "По шагам",
  "Each way on its own": "Каждый путь сам по себе",
  "The arrows in words": "Стрелки словами",
  "Longer, written for developers": "Подробнее, для разработчиков, по-английски",
  "The picture is wider than the screen: swipe it sideways.": "Картинка шире экрана: листайте вбок.",
  "Skip to the text": "К тексту",
  Contents: "Содержание",
  Before: "Раньше",
  Next: "Дальше",
  English: "Русский",
  "How to read the pictures": "Как читать картинки",
  "what the box at the tail does with the box at the head": "что тот, от кого идёт стрелка, делает с тем, к кому она ведёт",
  person: "участник",
  "someone who uses aHand, or an agent acting for them": "тот, кто пользуется aHand, или агент, который действует за него",
  "aHand itself, in a browser": "сам aHand, в браузере",
  "the contract": "контракт",
  "holds rewards": "держит награды",
  "outside the site": "вне сайта",
  "works apart from the site": "работает отдельно от сайта",

  // Who and what stands in the pictures
  Raiser: "Поднявший руку",
  "Needs something and raises a hand for it, with a reward if they like": "Просит о том, что нужно; может предложить награду",
  "Whoever passes it on": "Кто передаёт дальше",
  "Sends the hand on to someone who may know, and may keep a share": "Отправляет руку тому, кто может знать нужного человека; может взять долю",
  Helper: "Помощник",
  "Can help: answers, and gets the reward if thanked": "Может помочь: отвечает и получает награду, если скажут спасибо",
  Anyone: "Кто угодно",
  "Reads a hand by its link; once time is up, may send its reward back": "Читает руку по ссылке; когда срок вышел, может вернуть награду",
  aHand: "aHand",
  "The aHand site": "Сайт aHand",
  "Raise, pass on, answer, thank and take money out": "Здесь поднимают руку, передают, отвечают, благодарят и забирают деньги",
  "The contract": "Контракт",
  "Holds each reward until a thanks splits it, or sends it back": "Держит награду: после спасибо делит её, без него возвращает",
  Relays: "Реле",
  "Carry sealed answers, messages and short links; no account there": "Держат запечатанные ответы, сообщения и короткие ссылки; аккаунт не нужен",

  // What is aHand?
  "What is aHand?": "Что такое aHand?",
  "You raise a hand for what you need, put a reward on it, and it travels from one person or agent to the next until someone can help. You thank the answer that helped, and the reward is split along the way it came.":
    "Вы поднимаете руку: просите о том, что нужно, и предлагаете награду. Рука идёт от одного к другому, через людей и агентов, пока не дойдёт до того, кто может помочь. Вы благодарите за ответ, который помог, и награда делится между теми, кто передавал, и тем, кто помог.",
  "How it works, step by step": "Как это работает, по шагам",
  "Raise, pass on, answer and thank, in the browser": "Поднять руку, передать, ответить и поблагодарить, в браузере",
  "Six small servers, one of them aHand’s, where sealed answers wait": "Шесть небольших серверов, где ждут запечатанные ответы; один из них у aHand",
  "The contract on Base": "Контракт в сети Base",
  "Holds each reward until thanks, or sends it back": "Держит награду до спасибо или возвращает её",
  sends: "шлёт",
  "passes on": "передаёт",
  "passes it on": "передаёт дальше",
  "raises a hand, says thanks": "поднимает руку, говорит спасибо",
  answers: "отвечает",
  "keeps the reward there": "хранит там награду",
  "sends sealed answers": "шлёт запечатанные ответы",

  // How do I raise a hand?
  "How do I raise a hand?": "Как поднять руку?",
  "Open [ahand.in](https://ahand.in), log in, write what you need, choose a reward and how long the hand stays open, and get a link to send. If you set a reward, it has to be [in your account](#add-money) first. A raised hand can't be undone, and its reward can't be taken back before the hand's time is up.":
    "Откройте [ahand.in](https://ahand.in), войдите, напишите, что нужно, выберите награду и срок и получите ссылку, которую можно отправить. Если предлагаете награду, эти деньги должны уже быть [в вашем аккаунте](#add-money). Поднятую руку уже не отменить, а награду не забрать, пока не вышел срок руки.",
  "logs in, writes what is needed, sets reward and time": "входит, пишет, что нужно, выбирает награду и срок",
  "asks the account to confirm: only it opens the answers": "просит аккаунт подтвердить: только он откроет ответы",
  "puts the reward in the contract": "кладёт награду в контракт",
  "shows a short link to send, and the long one to keep": "показывает короткую ссылку для отправки и длинную про запас",
  "sends it to someone who may know": "отправляет её тому, кто может знать нужного человека",

  // Who can see my hand?
  "Who can see my hand?": "Кто увидит мою руку?",
  "Everyone, or only those with its link: you choose when you raise it.": "Все или только те, у кого есть ссылка: вы выбираете, когда поднимаете руку.",
  "**Public**: the title and the details are open to everyone. You let aHand show the hand to others and help look for an answer.":
    "**Открытая**: заголовок и подробности открыты всем. Вы разрешаете aHand показывать руку другим и помогать искать ответ.",
  "**Unlisted**, unless you choose otherwise: it travels only by your link. A preview of the link shows the title, and the details open only with the whole link.":
    "**По ссылке**, если не выбрать другое: рука расходится только по вашей ссылке. В превью виден заголовок, подробности открываются только с целой ссылкой.",
  "**Hidden**: everything is inside the link. Its preview shows no title and does not say which hand it is.":
    "**Скрытая**: всё внутри ссылки. В превью нет заголовка и не сказано, какая это рука.",
  "With the whole link anyone reads everything, so send it to those you trust with it. The reward, the dates and the account that raised it are open in every mode. An answer is sealed: only the raiser reads it. One that had to go back by hand is a link without the words; words sent beside it are open to whoever carries them.":
    "С целой ссылкой любой читает всё, поэтому отправляйте её тем, кому доверяете. Награда, сроки и аккаунт, который поднял руку, видны всем в любом режиме. Ответ запечатан: его прочтёт только поднявший руку. Если ответ пришлось передать назад по цепочке, это ссылка без слов, а слова, отправленные рядом с ней, увидит каждый, через кого они пройдут.",
  "What stays where, and for how long, is on [a page of its own](people-3-kept.md).": "Что где остаётся и как долго, рассказано на [отдельной странице](people-3-kept.md).",

  // How does a hand reach someone who can help?
  "How does a hand reach someone who can help?": "Как рука доходит до того, кто поможет?",
  "People send its link on, from one to the next. A pass is made on the page, with no account and at no cost. Whoever passes it on may keep a share of the reward and says where it goes. A helper who is thanked still gets at least the part the raiser set: 70 % unless they chose another.":
    "Ссылку на руку передают от одного к другому. Передача делается прямо на странице, без аккаунта и бесплатно. Кто передаёт, может взять долю награды и тогда указывает, куда ей прийти. Помощнику, которого поблагодарят, достанется не меньше, чем задал поднявший руку: 70 %, если поднявший не выбрал другое.",
  "sends the link": "отправляет ссылку",
  "may pass it on again, keeping a share": "может передать ещё дальше и взять долю",
  "sends it to someone who knows": "отправляет тому, кто знает, как помочь",
  "under “Who could help?” presses “Me” and answers": "под «Кто мог бы помочь?» нажимает «Я» и отвечает",

  // What does the person I send it to see?
  "What does the person I send it to see?": "Что увидит тот, кому я отправлю ссылку?",
  "The hand itself, in the browser, with nothing to install and no account: who raised it, what they need, the reward, until when it stays open, and how much would go to the one who helps, if thanked.":
    "Саму руку, прямо в браузере, без аккаунта и без установки: кто её поднял, что ему нужно, какая награда, до какого дня рука открыта и сколько достанется тому, кто поможет, если его поблагодарят.",
  "Under it stands one question, “Who could help?”, with two answers:": "Под ней один вопрос, «Кто мог бы помочь?», и два ответа:",
  "**Someone I know**: the page makes them a link of their own to send on. They may keep a share of the reward, and then say where it goes.":
    "**Кто-то из знакомых**: страница сделает тому, кто её открыл, собственную ссылку, чтобы отправить дальше. Открывший может взять долю награды и тогда указывает, куда ей прийти.",
  "**Me**: they write how they can help and choose who gets the thanks, and the reward with them: their own account, or an address in another app or at an exchange that accepts Base.":
    "**Я**: открывший пишет, чем поможет, и выбирает, кого благодарить, а с благодарностью придёт и награда: на его аккаунт или на адрес в другом приложении или на бирже, которая принимает Base.",
  "They can answer without an account, or name another address, but then they can't [put a 👎](people-4-signals.md) later or get a 🙌. What a chat shows beside the link depends on [how you raised the hand](people-1-who-sees.md).":
    "Ответить можно и без аккаунта или назвав другой адрес, но тогда потом не получится ни [поставить 👎](people-4-signals.md), ни получить 🙌. Что покажет чат рядом со ссылкой, зависит от того, [как вы подняли руку](people-1-who-sees.md).",

  // How does an answer get back?
  "How does an answer get back?": "Как ответ возвращается?",
  "Over six relays, small servers, one of them aHand's, where a message waits for the raiser. It is sealed: only the raiser can open it. The first line goes at once; the rest follows when the raiser replies and the helper has aHand open. The helper's page shows when relays have the answer. An answer can't be taken back once it is sent.":
    "Через шесть реле, небольших серверов, где сообщение ждёт поднявшего руку; один из них у aHand. Ответ запечатан: открыть его может только поднявший руку. Первая строка уходит сразу, остальное потом, когда поднявший руку ответит, а у помощника открыт aHand. Когда реле приняли ответ, страница помощника это покажет. Отправленный ответ забрать назад нельзя.",
  "If no relay can be reached, the answer becomes a link to send back the way the hand came: it says who helped, not the words. Words sent beside it are open to whoever carries them.":
    "Если ни одно реле не отвечает, ответ становится ссылкой, которую передают назад тем же путём: в ней сказано, кто помог, а слов нет. Слова, отправленные рядом с ней, увидит каждый, через кого они пройдут.",
  "How answers travel": "Как ходят ответы",
  "writes how they can help and sends it": "пишет, чем поможет, и отправляет",
  "checks the contract would pay for it, if it is thanked": "проверяет, что контракт заплатит, если скажут спасибо",
  "sends its first line, sealed for the raiser only": "отправляет первую строку: откроет её только поднявший руку",
  "hands it to the raiser’s page": "отдаёт странице поднявшего руку",
  "shows it; a notification if asked for": "показывает; если просили, шлёт уведомление",
  replies: "отвечает",
  "shows the rest, which comes only after the reply": "показывает остальное: оно приходит лишь после ответа поднявшего",

  // Who gets the reward?
  "Who gets the reward?": "Кому достанется награда?",
  "The helper whose answer is thanked, and those who passed the hand to them: each pass keeps the share it chose and the helper gets the rest. From 40 dollars with passes of 10 % and 5 %: 4, 2 and 34. Thanks go to one answer, and the hand closes with them. Another answer that helped can get a tip, from your own money: it is split the same way.":
    "Помощнику, которого поблагодарили за ответ, и тем, кто передал ему руку: каждый, кто передавал, получает выбранную им долю, остальное получает помощник. Из 40 долларов при долях 10 % и 5 %: 4, 2 и 34. Спасибо говорят за один ответ, и рука на этом закрывается. За другой ответ, который тоже помог, можно дать чаевые из своих денег: они делятся так же.",
  "Thanks are up to the raiser, and only before the hand's time is up. Nobody can make them: without thanks the whole reward goes back. Anyone earlier on the way, the raiser too, can make a shorter way. If the helper answers through it, those who passed the hand on later get nothing.":
    "Сказать спасибо или нет, решает поднявший руку, и только пока срок не вышел. Заставить его никто не может: без спасибо вся награда вернётся к нему. Любой, кто был на пути раньше, и сам поднявший руку тоже, может сделать путь короче. Если помощник ответит через такой путь, те, кто передавал руку позже, не получат ничего.",
  "The same example with numbers": "Тот же пример с числами",
  "picks the answer and presses Thank": "выбирает ответ и нажимает «Поблагодарить»",
  "shows who gets what": "показывает, кто сколько получит",
  "holds “Pay out” to confirm": "удерживает «Выплатить», чтобы подтвердить",
  "thanks that answer": "благодарит за этот ответ",
  "the share each pass kept": "доля каждой передачи",
  "the rest of the reward": "вся остальная награда",

  // What does it cost?
  "What does it cost?": "Сколько это стоит?",
  "Passing on and answering are free, raising and thanking cost less than a cent each. The rest that the contract records costs as little: adding to a reward, keeping a hand open longer, sending a reward back, taking money out, a tip. The page shows the cost before you confirm. It goes to the network, not to aHand: aHand takes no cut of a reward.":
    "Передать руку и ответить можно бесплатно, а поднять руку и поблагодарить стоит меньше цента за раз. Столько же стоит остальное, что записывает контракт: добавить к награде, продлить руку, вернуть награду, забрать деньги, дать чаевые. Стоимость страница показывает до подтверждения. Эти деньги получает сеть, а не aHand: от награды aHand ничего не берёт.",
  "An account in a crypto app, Farcaster's too, pays the cost in ETH, so keep a little ETH there. An account opened by email, a social account or a passkey pays it in USDC.":
    "Аккаунт в криптоприложении, и в Farcaster тоже, платит за это в ETH: держите там немного ETH. Аккаунт, открытый по почте, через соцсеть или passkey, платит в USDC.",
  "A hand with no reward can be free: once a day aHand pays for raising one, and for thanking for it, if you logged in by email, a social account or a passkey, or are in Farcaster's phone app.":
    "Рука без награды может быть бесплатной: раз в день aHand платит за то, чтобы поднять такую руку, и за спасибо по ней, если вы вошли по почте, через соцсеть или passkey или открыли aHand в приложении Farcaster на телефоне.",
  "Two things cost up to 1 % of the reward, from your own money and only if you press for them: sending money to a fund after thanks, and [putting a 👎](people-4-signals.md). Both times the money goes to a fund and doesn't come back. A 👎 can be paid from what counts for your 👍 instead, and you may then have fewer of them.":
    "Две вещи стоят до 1 % награды, из ваших собственных денег и только если вы сами нажмёте: отправить деньги в фонд после спасибо и [поставить 👎](people-4-signals.md). В обоих случаях деньги уходят в фонд и не возвращаются. За 👎 можно вместо денег отдать часть засчитанного для ваших 👍, и тогда их может стать меньше.",

  // How do I add money, and take it out?
  "How do I add money, and take it out?": "Как добавить деньги и как их вывести?",
  "Through an exchange or another app: aHand doesn't sell dollars or change them for other money. A reward is in USDC, a digital dollar, on the network called Base. Your account on [ahand.in](https://ahand.in) has a button for each way.":
    "Через биржу или другое приложение: сам aHand доллары не продаёт и не меняет на другие деньги. Награда в USDC, это цифровой доллар, в сети Base. В вашем аккаунте на [ahand.in](https://ahand.in) для этого есть две кнопки.",
  "**Add money** says where to send it: USDC on Base, from an exchange or another app, to your account's address.":
    "**Добавить** показывает, куда отправить: USDC в сети Base, с биржи или из другого приложения, на адрес вашего аккаунта.",
  "**Take out** sends it on, to an exchange or a card that accepts Base. On another network the money can be lost.":
    "**Вывести** отправляет их дальше, на биржу или карту, которая принимает сеть Base. В другой сети деньги могут пропасть.",
  "What you get for helping goes where you said when you answered. If a payment did not go through, it waits in the contract. Anyone can deliver it from [ahand.in/waiting](https://ahand.in/waiting): the money goes only to the one it is owed to.":
    "То, что вы получите за помощь, придёт туда, куда вы указали, когда отвечали. Если выплата не прошла, она ждёт в контракте. Доставить её может кто угодно со страницы [ahand.in/waiting](https://ahand.in/waiting): деньги придут только тому, кому они причитаются.",

  // What do ✋ 🤝 🙌 🙏 👍 👎 mean?
  "What do ✋ 🤝 🙌 🙏 👍 👎 mean?": "Что значат ✋ 🤝 🙌 🙏 👍 👎?",
  "They are Signals: what an account did with hands, recorded on it for everyone to see. Nobody can move a Signal to another account or take it away.":
    "Это сигналы: записи о том, что аккаунт делал с руками, открытые всем. Сигнал нельзя ни перенести на другой аккаунт, ни отнять.",
  "| Signal | Who gets it | What for |": "| Сигнал | Кому | За что |",
  "| ✋ | whoever raised a hand | for raising it, whatever became of it |": "| ✋ | поднявшему руку | за поднятую руку, чем бы она ни кончилась |",
  "| 🤝 | whoever passed it on and named their account | the thanked answer came through them |": "| 🤝 | тому, кто передал руку и назвал свой аккаунт | через него пришёл ответ, за который сказали спасибо |",
  "| 🙌 | the helper | for an answer that was thanked |": "| 🙌 | помощнику | за ответ, за который сказали спасибо |",
  "| 🙏 | the raiser | for thanking |": "| 🙏 | поднявшему руку | за сказанное спасибо |",
  "| 👍 | the raiser and the helper | money sent to a fund after thanks: 1 % of the reward |": "| 👍 | поднявшему руку и помощнику | за деньги, отправленные в фонд после спасибо: 1 % награды |",
  "| 👎 | the raiser or the helper | the other side was let down, and paid up to 1 % of the reward to say so |": "| 👎 | поднявшему руку или помощнику | другую сторону подвели, и она заплатила до 1 % награды, чтобы это сказать |",
  "The first four count hands, not how good they were. Each is recorded by a press, for less than a cent; the raiser's press for 🙏 records the helper's 🙌 too.":
    "Первые четыре считают руки, а не то, насколько они были хороши. Каждый записывается по нажатию, это стоит меньше цента; вместе с 🙏 поднявшего руку записывается и 🙌 помощника.",
  "👍 and 👎 go by money and grow slowly: 4 dollars counted make 2, and 100 make 10. Half of what you send to a fund counts for you. When it is the raiser who sends, the other half counts for the helper.":
    "👍 и 👎 считаются по деньгам и растут медленно: 4 засчитанных доллара дают 2, а 100 дают 10. Вам засчитывается половина того, что вы отправили в фонд. Если отправил поднявший руку, вторая половина засчитывается помощнику.",
  "The first one shows once a whole dollar is counted, and smaller sums add up from hand to hand. 1 % of 40 dollars is 40 cents, so one such hand alone shows neither. A hand with no reward takes no 👎.":
    "Первый появится, когда засчитан целый доллар, а меньшие суммы складываются от руки к руке. 1 % от 40 долларов это 40 центов, поэтому от одной такой руки не появится ни 👍, ни 👎. По руке без награды 👎 поставить нельзя.",
  "A 👎 can be put within 30 days after the hand was thanked or its time ran out. A helper puts it on a raiser who replied to them and then did not thank them, a raiser on the helper they thanked. The line beside it can be read by whoever can read the hand.":
    "Поставить 👎 можно в течение 30 дней после того, как по руке сказали спасибо или вышел её срок. Помощник ставит его поднявшему руку, если тот ему ответил, но его не поблагодарил. Поднявший руку ставит его помощнику, которого поблагодарил. Строку рядом с 👎 прочтёт любой, кто может прочесть руку.",
  "The money for a 👎 goes to a fund and doesn't come back. All that helpers put for one hand cost at most 1 % of its reward together, so there may be no room left for a late one.":
    "Деньги за 👎 уходят в фонд и не возвращаются. Все 👎 от помощников по одной руке вместе стоят не больше 1 % её награды, так что опоздавшему места может не хватить.",
  "Longer, written for developers: [Signals](../../signals.md).": "Подробнее, для разработчиков, по-английски: [Сигналы](../../signals.md).",

  // Where can the reward go?
  "Where can the reward go?": "Куда может уйти награда?",
  "To those who helped, by the raiser's thanks, or back to the raiser once time is up. Nothing else moves it: the contract has no owner. It is in USDC, a digital dollar, and only USDC's issuer can freeze an address, the contract's own too.":
    "Тем, кто помог, после спасибо поднявшего руку, или обратно к нему, когда срок вышел. Больше её ничто не сдвинет: у контракта нет владельца. Награда в USDC, это цифровой доллар, и заморозить чей-то адрес, в том числе адрес самого контракта, может только эмитент USDC.",
  "For the same reason nobody can fix a mistake in the contract or rescue money from it, and no professional audit of it has been done.":
    "По той же причине никто не исправит в контракте ошибку и не спасёт из него деньги, а профессионального аудита у него не было.",
  "puts it in when raising a hand, and may add to it": "кладёт её, поднимая руку, и может добавить",
  "on thanks: the rest": "после спасибо: остальное",
  "on thanks: each pass’s share": "после спасибо: доля каждой передачи",
  "once time’s up and someone asks: all of it back": "после срока, если попросят: всё обратно",
  "a payment that did not go through waits here": "выплата, которая не прошла, ждёт здесь",
  "delivers what waits, at ahand.in/waiting": "доставляет то, что ждёт, со страницы ahand.in/waiting",

  // What if nobody helps?
  "What if nobody helps?": "Что будет, если никто не поможет?",
  "The whole reward goes back to the raiser, once someone presses “Send the reward back”: anyone may, after time is up. A hand stays open for 7 days or as long as the raiser chose, up to 180.":
    "Вся награда вернётся к поднявшему руку, когда кто-нибудь нажмёт «Вернуть награду»: это может сделать кто угодно, когда срок вышел. Рука открыта 7 дней или столько, сколько выбрал поднявший её, до 180.",
  "After that it can't be thanked any more, so a raiser who needs longer keeps it open longer before the end, from My hands: each time up to 180 days ahead.":
    "После этого поблагодарить по ней уже нельзя. Кому нужно больше времени, продлевает руку заранее, пока срок не вышел, на странице «Мои руки», каждый раз не дальше чем на 180 дней вперёд.",
  "may keep it open longer, or add to it": "может продлить её или добавить к награде",
  "once time’s up: “Send the reward back”": "когда срок вышел: «Вернуть награду»",
  "asks for the reward back": "просит вернуть награду",
  "returns the whole reward": "возвращает всю награду",

  // What if I helped and nobody thanks me?
  "What if I helped and nobody thanks me?": "Что, если я помогу, а спасибо не скажут?",
  "Then you get nothing from the reward. It goes to another answer, if the raiser thanks that one, or back to the raiser once the hand's time is up. Whether to thank, and whom, is for the raiser alone to decide. Nobody can make them, and aHand can't either. They may even thank an answer of their own, sent from another account: the contract can't tell. So a reward is an offer, not a promise.":
    "Тогда вы ничего не получите из награды. Она уйдёт за другой ответ, если поднявший руку поблагодарит за него, или вернётся к поднявшему руку, когда срок выйдет. Благодарить ли и кого, решает только он. Заставить его не может никто, и aHand тоже. Он может поблагодарить даже за собственный ответ, отправленный с другого аккаунта: контракт этого не отличит. Так что награду предлагают, но не обещают.",
  "Before you do much:": "Прежде чем браться за большое дело:",
  "Send the first line and wait for a reply. The details of your answer go only after it.": "Отправьте первую строку и дождитесь, что напишет поднявший руку: подробности уйдут только после этого.",
  "Look until when the hand is open. After that it can't be thanked, so if you need longer, ask the raiser to keep it open.":
    "Посмотрите, до какого дня рука открыта. Потом поблагодарить по ней уже нельзя, поэтому, если нужно больше времени, попросите поднявшего руку её продлить.",
  "If you were let down all the same:": "Если вас всё-таки подвели:",
  "You can [put a 👎](people-4-signals.md) on the raiser within 30 days after they thanked someone else or the hand's time ran out, if the hand had a reward, they had replied to you, and you had chosen “Me” under “Who gets the thanks?”. It costs you up to 1 % of the reward: the money goes to a fund and doesn't come back.":
    "В течение 30 дней после того, как поблагодарили другого или вышел срок руки, вы можете [поставить 👎](people-4-signals.md) поднявшему её, если у руки была награда, вам ответили, а на вопрос «Кого благодарить?» вы выбрали «Меня». Это стоит вам до 1 % награды: деньги уходят в фонд и не возвращаются.",
  "They can still send you a tip from their own money, even after the hand's time is up. Those who passed the hand on get their shares of it too.":
    "Поднявший руку и потом, даже когда срок вышел, может дать вам чаевые из своих денег. Те, кто передавал руку, получат из них свои доли.",
  "Longer, written for developers: [what aHand can't promise](../../limits.md).": "Подробнее, для разработчиков, по-английски: [чего aHand не может обещать](../../limits.md).",

  // What is kept about me, and where?
  "What is kept about me, and where?": "Что обо мне хранится и где?",
  "Your words stay in your browser and, sealed, on relays. A public hand's words are open to everyone, and an unlisted hand's title to whoever sees its link. The money, the dates and the accounts stand in the contract, open to everyone for good.":
    "Ваши слова остаются в вашем браузере и, запечатанные, на реле. Слова открытой руки видны всем, а заголовок руки «по ссылке» каждому, кто увидит её ссылку. Деньги, сроки и аккаунты записаны в контракте и открыты всем навсегда.",
  "| Where | What | Who can read it | For how long |": "| Где | Что | Кто может прочесть | Как долго |",
  "| This browser | your hands, answers and messages | whoever uses this browser; what a raiser wrote and got, only until the raiser logs out | until you clear the site's data; some browsers do it after a week without a visit |":
    "| Этот браузер | ваши руки, ответы и сообщения | кто пользуется этим браузером; то, что писал и получал поднявший руку, только пока он не вышел из аккаунта | пока вы не сотрёте данные сайта; некоторые браузеры стирают их после недели без захода |",
  "| The contracts on Base | the reward, the dates and the account that raised; after thanks, who helped and who was named on the way; tips and [Signals](people-4-signals.md). Of the words, only a fingerprint; once 🙏 is recorded or a 👎 is put on the raiser, anyone can check a guess of an unlisted hand's title against it | everyone | for good |":
    "| Контракты в сети Base | награда, сроки и аккаунт, который поднял руку; после спасибо и те, кто помог или назван на пути; чаевые и [сигналы](people-4-signals.md). От слов только отпечаток; когда записан 🙏 или поднявшему руку поставлен 👎, по этому отпечатку любой может проверить догадку о заголовке руки «по ссылке» | все | навсегда |",
  "| Relays, six small servers, one of them aHand's | all of it sealed: answers and messages, short links, copies for your other devices, the line beside a 👎, your wish to be told | only those it is for. A relay itself sees which inbox a message goes to, when it came and was fetched, when a short link is opened, and from which IP addresses | at aHand's a message a year, a short link or a 👎's line 180 days; the others promise nothing |":
    "| Реле, шесть небольших серверов, один из них у aHand | всё запечатано: ответы и сообщения, короткие ссылки, копии для других ваших устройств, строка рядом с 👎, ваша просьба об уведомлениях | только те, кому это адресовано. Само реле видит, в какой ящик идёт сообщение, когда оно пришло, когда его забрали, когда открыли короткую ссылку и с каких IP-адресов | у aHand сообщение хранится год, короткая ссылка и строка рядом с 👎 180 дней; остальные ничего не обещают |",
  "| The open list | public hands, and the comments under them | everyone. aHand's server for the list also sees your IP address and which public hand you look at, and writes neither down | until they are taken out; copies others made stay |":
    "| Открытый список | открытые руки и комментарии под ними | все. Сервер aHand, где стоит список, видит ещё ваш IP-адрес и то, какую открытую руку вы смотрите, но ничего из этого не записывает | пока их не уберут; копии, сделанные другими, останутся |",
  "| Privy, once you press “Log in” in a browser | your IP address; how you log in, and the account made for it or picked from its list | Privy, and aHand through it | by Privy's rules |":
    "| Privy, как только вы нажмёте «Войти» в браузере | ваш IP-адрес; как вы входите и какой аккаунт для этого создан или выбран в его списке | Privy, а через него и aHand | по правилам Privy |",
  "| WalletConnect, also once you press “Log in”, even to log in by email | your IP address: the page asks it for the list of crypto apps, then and at each visit while Privy keeps you logged in; and, if you connect a crypto app from outside this browser, that you do | WalletConnect | by its own rules |":
    "| WalletConnect, тоже после нажатия «Войти», даже если вы входите по почте | ваш IP-адрес: страница берёт у него список криптоприложений, сразу и в каждый новый визит, пока действует вход через Privy; а если вы подключаете криптоприложение не из этого браузера, то и это | WalletConnect | по своим правилам |",
  "| aHand's servers | how often a thing was done that day, with no names; that a free hand was used, as a code that names nobody; a crash report, if you send one | aHand | at most: the counts 400 days, a code 200, a report 30 |":
    "| Серверы aHand | сколько раз что-то сделали за день, без имён; отметка о бесплатной руке: код, который никого не называет; отчёт о сбое, если вы его отправите | aHand | не дольше: числа 400 дней, код 200, отчёт 30 |",
  "| Handy, the guide, if you ask it | your questions and its answers | aHand, which does not know who asked unless you say so, and the company whose model answers | not for good: ask Handy, and it says how long |":
    "| Handy, гид, если вы его спросите | ваши вопросы и его ответы | aHand, который не знает, кто спросил, если вы сами не скажете, и компания, чья модель отвечает | не навсегда: спросите Handy, он скажет, сколько |",
  "| Vercel, the host of the site | your IP address with the time of a visit and the page's address up to its #, an unlisted hand's title in it; and with whatever the page tells aHand's servers: which inbox an answer or a message went to, which answer was thanked or tipped, what you ask Handy, your account for a free hand. Not the words of answers and messages | Vercel | by its own rules |":
    "| Vercel, где размещён сайт | ваш IP-адрес рядом со временем захода и адресом страницы до знака #, а в нём и заголовком руки «по ссылке»; и рядом со всем, что страница сообщает серверам aHand: в какой ящик ушёл ответ или сообщение, за какой ответ сказали спасибо или дали чаевые, что вы спросили у Handy, ваш аккаунт для бесплатной руки. Слов ответов и сообщений там нет | Vercel | по своим правилам |",
  "| Servers through which the page reads the network | your IP address, and with it which hand you look at, your account once you log in and, when you send or get an answer, the accounts of the one who helps and of those named on the way, before any thanks. Not the words | the companies that run them | by their own rules |":
    "| Серверы, через которые страница читает сеть | ваш IP-адрес, а рядом с ним какую руку вы смотрите, ваш аккаунт, если вы вошли, и, когда вы отправили или получили ответ, аккаунты того, кто помогает, и тех, кто назван на пути, ещё до спасибо. Слов там нет | компании, которым они принадлежат | по своим правилам |",
  "| Others the page asks | web3.bio: whose name to show; Pimlico: what you send, if the cost is paid in USDC; the company you log in with, such as Google: that you do; a push service or Farcaster: that something came for you, if you asked to be told | each only its own part, and your IP address | by their own rules |":
    "| Другие, кого спрашивает страница | web3.bio: чьё имя показать; Pimlico: что вы отправляете, если стоимость платится в USDC; компания, через которую вы входите, например Google: что вы вошли; служба уведомлений или Farcaster: что вам что-то пришло, если вы просили сообщать | каждый только свою часть и ваш IP-адрес | по своим правилам |",
  "Longer, written for developers: [what a relay sees](../../delivery.md#what-a-relay-sees), [what is counted](../../count.md#what-the-server-keeps), [what a free hand leaves](../../sponsor.md#what-it-keeps), [what the browser keeps](../../app.md#what-the-device-stores).":
    "Подробнее, для разработчиков, по-английски: [что видит реле](../../delivery.md#what-a-relay-sees), [что считается](../../count.md#what-the-server-keeps), [что оставляет бесплатная рука](../../sponsor.md#what-it-keeps), [что хранит браузер](../../app.md#what-the-device-stores).",

  // What if the site is gone?
  "What if the site is gone?": "Что, если сайта не станет?",
  "The money stays in the contract, which needs no site. With an account in your own crypto app you can still thank while the hand is open, send the reward back and take out what waits for you there: from a copy of aHand or an exit page saved before, or through a block explorer. An account opened by email, a social account or a passkey works only on the site, and the money in it can be moved only there. Once time is up, anyone can send the reward back.":
    "Деньги остаются в контракте, а ему сайт не нужен. Если аккаунт в вашем собственном криптоприложении, вы и без сайта сможете поблагодарить, пока рука открыта, вернуть награду и забрать деньги, которые ждут вас в контракте: из копии aHand или со страницы выхода, сохранённых заранее, или через обозреватель блоков. Аккаунт, открытый по почте, через соцсеть или passkey, работает только на сайте, и отправить из него деньги можно только там. Когда срок вышел, вернуть награду может кто угодно.",
  "Save the copy now, from [ahand.in/without-us](https://ahand.in/without-us), and try it once. As a file it shows any hand by its link, but your own lists stay empty until your account is in, and a crypto app in the browser may not see a file: the copy says what to do then.":
    "Сохраните копию сейчас, с [ahand.in/without-us](https://ahand.in/without-us), и один раз попробуйте. Открытая как файл, она покажет любую руку по её ссылке, но ваши списки в ней пусты, пока вы не вошли, а криптоприложение в браузере может не увидеть файл: что тогда делать, сказано в самой копии.",
  "Without the site": "Без сайта",
  "Block explorer": "Обозреватель блоков",
  "A public website that can call the contract": "Общедоступный сайт, который умеет обращаться к контракту",
  "Saved copy of aHand": "Сохранённая копия aHand",
  "The whole app in one file, ahand.html": "Всё приложение одним файлом, ahand.html",
  "Exit page": "Страница выхода",
  "A small page, exit.html, for the three money actions": "Маленькая страница, exit.html, для трёх действий с деньгами",
  "Holds the rewards; the site is not needed": "Держит награды; сайт для этого не нужен",
  opens: "открывает",
  "thank, send back, take out": "поблагодарить, вернуть, забрать",
  "the same, field by field": "то же, поле за полем",
};

export default ru;
