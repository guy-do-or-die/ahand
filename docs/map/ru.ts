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
  "Read more": "Подробнее, по-английски",
  "The picture is wider than the screen: swipe it sideways.": "Картинка шире экрана: листайте вбок.",
  Contents: "Содержание",
  Before: "Раньше",
  Next: "Дальше",
  English: "Русский",
  person: "участник",
  "the site": "сайт",
  "the contract": "контракт",
  "not ours": "не наше",

  // Who and what stands in the pictures
  Raiser: "Поднявший руку",
  "Needs something and raises a hand for it, with a reward if they like": "Просит о том, что нужно; может предложить награду",
  "Whoever passes it on": "Кто передаёт дальше",
  "Sends the hand on to someone who may know, and may keep a share": "Отправляет руку тому, кто может знать; может взять долю",
  Helper: "Помощник",
  "Answers “I can help” and gets the reward when thanked": "Отвечает «Могу помочь» и получает награду, когда скажут спасибо",
  Anyone: "Кто угодно",
  "May read with the link or the chain; once time is up, may send a reward back": "Может читать по ссылке или в сети; когда срок вышел, может вернуть награду",
  aHand: "aHand",
  "The aHand site": "Сайт aHand",
  "Where people raise, pass on, answer, thank and take money out": "Здесь поднимают руку, передают, отвечают, благодарят и забирают деньги",
  "The contract": "Контракт",
  "Holds each reward until a thanks splits it, or sends it back": "Держит награду, пока её не разделит спасибо, или возвращает",
  Relays: "Реле",
  "Carry sealed answers, messages and short links; no account there": "Держат запечатанные ответы, сообщения и короткие ссылки; аккаунт не нужен",

  // What is aHand?
  "What is aHand?": "Что такое aHand?",
  "You raise a hand for what you need, put a reward on it, and it travels from one person or agent to the next until someone can help. You thank the answer that helped, and the reward is split along the way it came.":
    "Вы поднимаете руку: просите о том, что нужно, и предлагаете награду. Рука идёт от одного к другому, через людей и агентов, пока не дойдёт до того, кто может помочь. Вы благодарите за ответ, который помог, и награда делится между теми, кто передавал, и тем, кто помог.",
  "How it works, step by step": "Как это работает, по шагам",
  "Raise, pass on, answer and thank, in the browser": "Поднять руку, передать, ответить и поблагодарить, в браузере",
  "Carry sealed answers; no account there": "Держат запечатанные ответы, пока их не заберут; аккаунт не нужен",
  "The contract on Base": "Контракт в сети Base",
  "Holds each reward until thanks, or sends it back": "Держит награду до спасибо или возвращает её",
  sends: "шлёт",
  "passes on": "передаёт",
  "passes it on": "передаёт дальше",
  "raises a hand, says thanks": "поднимает руку, говорит спасибо",
  "answers “I can help”": "отвечает «Могу помочь»",
  "keeps the reward there": "хранит там награду",
  "sends sealed answers": "шлёт запечатанные ответы",

  // How do I raise a hand?
  "How do I raise a hand?": "Как поднять руку?",
  "Log in, write what you need, choose a reward and how long the hand stays open, and get a link to send. If you set a reward, it has to be in your account.":
    "Войдите, напишите, что нужно, выберите награду и срок и получите ссылку, которую можно отправить. Если предлагаете награду, эти деньги должны уже быть на вашем счёте.",
  "logs in, writes what is needed, sets reward and time": "входит, пишет, что нужно, выбирает награду и срок",
  "asks the account to confirm: only it opens the answers": "просит аккаунт подтвердить: только он откроет ответы",
  "puts the reward in the contract": "кладёт награду в контракт",
  "shows the link to send, and a short one": "показывает ссылку, которую отправить, и короткую",
  "sends it to someone who may know": "отправляет её тому, кто может знать",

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
    "С целой ссылкой любой читает всё, поэтому отправляйте её тем, кому доверяете. Награда, сроки и аккаунт, который поднял руку, видны всем в любом режиме. Ответ запечатан: его прочтёт только поднявший руку. Если ответ пришлось передать назад по цепочке, это ссылка без слов, а слова, отправленные рядом с ней, увидит каждый, кто их несёт.",
  "What stays where, and for how long, is on [a page of its own](people-3-kept.md).": "Что где остаётся и как долго, рассказано на [отдельной странице](people-3-kept.md).",

  // How does a hand reach someone who can help?
  "How does a hand reach someone who can help?": "Как рука доходит до того, кто поможет?",
  "People send its link on, from one to the next. A pass is made on the page, with no account and at no cost. Whoever passes it on may keep a share of the reward, and says where it goes.":
    "Ссылку на руку передают от одного к другому. Передача делается прямо на странице, без аккаунта и бесплатно. Кто передаёт, может взять долю награды и тогда указывает, куда ей прийти.",
  "sends the link": "отправляет ссылку",
  "may pass it on again, keeping a share": "может передать ещё дальше и взять долю",
  "sends it to someone who knows": "отправляет тому, кто знает",
  "answers “Who could help?” with “Me”": "на «Кто мог бы помочь?» отвечает «Я»",

  // How does an answer get back?
  "How does an answer get back?": "Как ответ возвращается?",
  "Sealed, straight to the raiser's page, and the helper's page marks it once it is delivered. If no relay can be reached, it becomes a link to send back the way the hand came: it says who helped, not the words. Words sent beside it are open to whoever carries them.":
    "Запечатанным и сразу на страницу поднявшего руку, а страница помощника отмечает, когда он доставлен. Если ни одно реле не отвечает, ответ становится ссылкой, которую передают назад тем же путём: в ней сказано, кто помог, а слов нет. Слова, отправленные рядом с ней, увидит каждый, кто их несёт.",
  "How answers travel": "Как ходят ответы",
  "writes how they can help and sends it": "пишет, чем поможет, и отправляет",
  "checks the answer would be paid": "проверяет, что контракт заплатит за этот ответ",
  "sends it sealed, for the raiser only": "отправляет запечатанным, только поднявшему руку",
  "hands it to the raiser’s page": "отдаёт странице поднявшего руку",
  "shows it; a notification if asked for": "показывает; если просили, шлёт уведомление",
  "replies; the answer’s details follow only then": "отвечает; только тогда приходят подробности",

  // Who gets the reward?
  "Who gets the reward?": "Кому достанется награда?",
  "The whole reward is split along the way the hand came: each pass keeps the share it chose and the helper gets the rest. From 40 dollars with passes of 10 % and 5 %: 4, 2 and 34.":
    "Вся награда делится по пути, которым пришла рука: каждая передача оставляет себе выбранную долю, остальное получает помощник. Из 40 долларов при долях 10 % и 5 %: 4, 2 и 34.",
  "The same example with numbers": "Тот же пример с числами",
  "picks the answer and presses Thank": "выбирает ответ и нажимает «Поблагодарить»",
  "shows who gets what": "показывает, кто сколько получит",
  "holds “Pay out” to confirm": "удерживает «Выплатить», чтобы подтвердить",
  "thanks that answer": "благодарит за этот ответ",
  "the share each pass kept": "доля каждой передачи",
  "the rest of the reward": "вся остальная награда",

  // What does it cost?
  "What does it cost?": "Сколько это стоит?",
  "Passing on and answering are free, raising and thanking cost less than a cent each. That goes to the chain, not to aHand: aHand takes no cut of a reward.":
    "Передать руку и ответить можно бесплатно, поднять и поблагодарить стоит меньше цента за раз. Эти деньги уходят сети, а не aHand: от награды aHand ничего не берёт.",
  "A hand with no reward can be free: once a day aHand pays for raising one, and for thanking for it, for someone who logged in by email or a social account.":
    "Рука без награды может быть бесплатной: раз в день aHand платит за то, чтобы поднять такую руку, и за спасибо по ней, если вы вошли по почте или через соцсеть.",
  "After thanks you may send 1 % of the reward to a fund: it comes from your own money, and only if you press it.":
    "После спасибо можно отправить в фонд 1 % награды: это ваши собственные деньги, и уйдут они, только если вы сами нажмёте.",

  // Where can the reward go?
  "Where can the reward go?": "Куда может уйти награда?",
  "To those who helped, by the raiser's thanks, or back to the raiser once time is up. Nothing else moves it: the contract has no owner. It is in USDC, and only USDC's issuer can freeze an address.":
    "Тем, кто помог, после спасибо поднявшего руку, или обратно к нему, когда срок вышел. Больше её ничто не сдвинет: у контракта нет владельца. Награда в USDC, и заморозить чей-то адрес может только эмитент USDC.",
  "puts it in on Raise, and may add to it": "кладёт её, поднимая руку, и может добавить",
  "on thanks: the rest": "по спасибо: остальное",
  "on thanks: each pass’s share": "по спасибо: доля каждой передачи",
  "once time’s up and someone asks: all of it back": "после срока, если попросят: всё обратно",
  "a payment that did not go through waits here": "выплата, которая не прошла, ждёт здесь",
  "delivers what waits, at ahand.in/waiting": "доставляет то, что ждёт, на ahand.in/waiting",

  // What if nobody helps?
  "What if nobody helps?": "Что будет, если никто не поможет?",
  "The whole reward goes back to the raiser, once someone presses “Send the reward back”: anyone may, after time is up. A hand stays open up to 180 days, and before the end you may keep it open longer.":
    "Вся награда вернётся к поднявшему руку, когда кто-нибудь нажмёт «Вернуть награду»: это может сделать кто угодно, когда срок вышел. Рука открыта до 180 дней, и до конца срока её можно продлить.",
  "may keep it open longer, or add to it": "может продлить её или добавить к награде",
  "once time’s up: “Send the reward back”": "когда срок вышел: «Вернуть награду»",
  "asks for the reward back": "просит вернуть награду",
  "returns the whole reward": "возвращает всю награду",

  // What is kept about me, and where?
  "What is kept about me, and where?": "Что обо мне хранится и где?",
  "What you do leaves a trace in several places, most of them not aHand's:": "То, что вы делаете, оставляет след в нескольких местах, и большинство из них не принадлежат aHand:",
  "| Where | What | Who can read it | For how long |": "| Где | Что | Кто может прочесть | Как долго |",
  "| This browser | your hands, answers and messages; what a raiser wrote is sealed for the account | whoever uses this browser | until you clear the site's data; some browsers clear it after a week without a visit |":
    "| Этот браузер | ваши руки, ответы и сообщения; написанное поднявшим руку запечатано для его аккаунта | кто пользуется этим браузером | пока вы не сотрёте данные сайта; некоторые браузеры стирают их после недели без захода |",
  "| The contracts on Base | the reward, the dates, the account that raised; after thanks, the accounts that helped or were named on the way; tips, and each 🙏 🙌 👍 👎. A fingerprint of the words, not the words | everyone | for good |":
    "| Контракты в сети Base | награда, сроки, аккаунт, который поднял руку; после спасибо аккаунты тех, кто помог или назван на пути; чаевые и каждый 🙏 🙌 👍 👎. Отпечаток слов, а не сами слова | все | навсегда |",
  "| Relays, six small servers, one of them aHand's | answers and messages, sealed; the words of a 👎; short links; copies for your other devices; your wish to be notified | only those they are for: the words of a 👎 are for whoever has the hand's link, your wish for aHand's server. A relay sees which inbox a message is for, when it came and from which IP address | at aHand's a message a year, a short link or the words of a 👎 180 days; the others promise nothing |":
    "| Реле, шесть небольших серверов, один из них у aHand | ответы и сообщения, запечатанные; слова к 👎; короткие ссылки; копии для других ваших устройств; просьба сообщать вам | только те, кому это адресовано: слова к 👎 прочтёт тот, у кого есть ссылка руки, вашу просьбу прочтёт сервер aHand. Реле видит, в какой ящик идёт сообщение, когда оно пришло и с какого IP-адреса | у aHand сообщение хранится год, короткая ссылка и слова к 👎 180 дней; остальные ничего не обещают |",
  "| The open list | public hands, and the comments under them | everyone | until they are taken out; copies others made stay |":
    "| Открытый список | открытые руки и комментарии под ними | все | пока их не уберут; копии, сделанные другими, останутся |",
  "| Privy, if you log in by email, a social account or a passkey | that login, and the account made for it | Privy, and aHand through it | by Privy's rules |":
    "| Privy, если вы входите по почте, через соцсеть или passkey | этот вход и созданный для него аккаунт | Privy, а через него и aHand | по правилам Privy |",
  "| aHand's servers | counts of the day, with no names; coded notes that hold free hands to one a day; a crash report, if you send one. Previews and notifications leave nothing | aHand; a count or a note names nobody | counts 400 days, notes up to 200, a report 30 |":
    "| Серверы aHand | числа за день, без имён; закодированные пометки, чтобы бесплатная рука была одна в день; отчёт о сбое, если вы его отправите. Превью и уведомления ничего не оставляют | aHand; ни число, ни пометка никого не называют | числа 400 дней, пометки до 200, отчёт 30 |",
  "| Handy, the guide, if you ask it | your questions and its answers | aHand, which does not know who asked unless you say so, and the company whose model answers | not for good: ask Handy, and it says how long |":
    "| Handy, гид, если вы его спросите | ваши вопросы и его ответы | aHand, не зная, кто спросил, если сами не скажете, и компания, чья модель отвечает | не навсегда: спросите Handy, он скажет, сколько |",
  "| Vercel, the host of the site | the IP address and the time of a visit, and the page's address up to its #, with an unlisted hand's title in it; for a free hand, your account too | Vercel | by its own rules |":
    "| Vercel, где размещён сайт | IP-адрес и время захода, адрес страницы до знака #, а в нём и заголовок руки «по ссылке»; для бесплатной руки ещё и ваш аккаунт | Vercel | по своим правилам |",
  "| Others the page asks | which hand, of public servers that read the chain; whose names to show, of web3.bio; what to send, of Pimlico, if the cost is paid in USDC. If you asked to be notified, a push service or Farcaster learns that something came, not what it says | each only its own part, with your IP address | by their own rules |":
    "| Другие, кого спрашивает страница | открытые серверы, которые читают сеть: о какой руке речь; web3.bio: чьи имена показать; Pimlico: что отправить, если стоимость платится в USDC. Если вы просили сообщать вам, служба уведомлений или Farcaster узнаёт, что вам что-то пришло, но не что именно | каждый только свою часть и ваш IP-адрес | по своим правилам |",
  "More: [what a relay sees](../../delivery.md#what-a-relay-sees), [what is counted](../../count.md#what-the-server-keeps), [what a free hand leaves](../../sponsor.md#what-it-keeps), [what the browser keeps](../../app.md#what-the-device-stores).":
    "Подробнее, по-английски: [что видит реле](../../delivery.md#what-a-relay-sees), [что считается](../../count.md#what-the-server-keeps), [что оставляет бесплатная рука](../../sponsor.md#what-it-keeps), [что хранит браузер](../../app.md#what-the-device-stores).",

  // What if the site is gone?
  "What if the site is gone?": "Что, если сайта не станет?",
  "The money stays in reach: a saved copy of the app, an exit page or a block explorer can thank, send the reward back and take out. Save the copy now, from [ahand.in/without-us](https://www.ahand.in/without-us). An account logged in by email, a social account or a passkey opens in none of them. Once time is up, anyone can still send the reward back.":
    "До денег всё равно можно добраться: поблагодарить, вернуть награду и забрать своё можно из сохранённой копии приложения, со страницы выхода и через обозреватель блоков. Сохраните копию сейчас: [ahand.in/without-us](https://www.ahand.in/without-us). Аккаунт, в который вы входите по почте, через соцсеть или passkey, в них не откроется. Когда срок вышел, вернуть награду всё равно может кто угодно.",
  "Without the site": "Без сайта",
  "Block explorer": "Обозреватель блоков",
  "A public website that can call the contract": "Открытый сайт, который умеет обращаться к контракту",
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
