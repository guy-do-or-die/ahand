import type { Lang } from "../i18n/catalogue";

/**
 * The kit's own words, in English and Russian. A component that speaks
 * takes its language from the page (ui/ambient) and its sentences from here, so the same
 * sentence is the same everywhere it appears. `RU` is typed by `EN`, so a sentence missing in
 * one language does not compile; words.test.ts checks the banned words.
 *
 * Core's own names (hands, reward, claimBps) stay untranslated: they stand in mono, in evidence.
 */

const ruHands = new Intl.PluralRules("ru-RU");

const EN = {
  close: "Close",
  /** The way in, under one name wherever it stands and however this build lets a person in (ui/LogIn.tsx). */
  logIn: "Log in",
  /** An amount above zero and under one cent (`money` in format.ts). */
  underCent: "under $0.01",
  /** An amount of a token this build does not list: its units, never dollars (`money` with `listed: false`). */
  units: (amount: string) => `${amount} units`,
  underUnit: "under 0.01 units",
  theme: { switch: "Switch between light and dark", light: "light", dark: "dark" },
  /** A button held to confirm what cannot be undone (ui/hold.ts). */
  hold: { short: "Hold to confirm", armed: "Press again to confirm" },
  copy: {
    copy: "Copy",
    copied: "Copied",
    failed: "Couldn't copy. Select the text and copy it by hand.",
    link: "Copy link",
    /** "Copy link" where it is one of a row of buttons. */
    linkShort: "Copy",
    share: "Share",
    /** Inside a Farcaster client a link's buttons say where it goes: a message, a public post, the system's share sheet. */
    message: "Message",
    post: "Post",
    more: "More…",
    /** After "Message": the link is on the clipboard and the client's messages open, where the person picks the chat. */
    paste: "The link is copied. Paste it into a chat.",
    /** The same when the messages did not open. */
    pasteUnopened: "That didn't open. The link is copied, paste it yourself.",
    /** The post or the share sheet did not open. */
    unopened: "That didn't open. Copy the link and paste it yourself.",
  },
  /** A conversation (ui/Chat.tsx): the reader's own name for a screen reader, the button that sends, and what each mark on a message says. */
  chat: { you: "You", send: "Send", waiting: "Not sent yet", sent: "Sent", seen: "They have it: they wrote after it", writing: "Writing" },
  routeProofs: {
    count: (n: number) => (n === 1 ? "1 hand so far." : `${n} hands so far.`),
    someone: "someone",
    /** A pass made on this device, by an account with no name or by none. */
    you: "you",
    /** A second account on the route whose default name (default-name.ts) is the same as an earlier one's. */
    another: (name: string) => `another ${name}`,
    raiser: "the raiser",
    shaker: "passed it on",
    giver: "helped",
    raiserOwn: "the raiser's own address",
    raiserOwnWhy: "This pass named the raiser's own address: its share goes back to the raiser, or the link went to the raiser's key. The contract allows it.",
    dropped: "left out of this route",
  },
  marks: {
    checked: "Checked here",
    chain: "On chain",
    waiting: "Waiting",
  },
  /** The line that opens a source (ui/Source.tsx): where its values come from. */
  source: {
    chain: "Read from the network",
    chainAt: (block: string) => `Read from the network, block ${block}`,
    here: "Worked out here, in this browser",
  },
  tx: {
    label: "How far it has got",
    steps: ["Sent", "In a block", "Final"] as readonly string[],
    done: "done",
    now: "now",
    todo: "not yet",
    localTag: "Local stand-in",
    localWhy: "This local network has no Ethereum behind it. Here the last step means 2 blocks later.",
    /** The calm view's one sentence for each step (the lens shows the three steps instead). */
    calm: ["Sending…", "It went through."] as readonly string[],
    /** A send the network has not seen after a fair wait, whose place in the account's queue is still free. */
    unseen: "The network doesn't see it yet. It may still arrive, so nothing is sent again and this screen keeps looking.",
  },
  disclose: { show: "show", hide: "hide" },
  /** The route as the receiver's screen draws it: who asked, who passed it on, you (ui/RouteShakers.tsx). */
  route: {
    reward: (amount: string) => `Reward ${amount}`,
    /** How many times it was passed on. A pass is counted, not a person: an app or an agent passes a Hand on as anyone does. */
    shaken: (n: number) => (n === 1 ? "Someone passed it on" : `Passed on ${n} times`),
    /** The same where the raiser's own first pass went through an open list: its name, and how many passes came after. */
    shakenFrom: (list: string, n: number) => (n === 0 ? `${list} passed it on` : n === 1 ? `${list} and someone else passed it on` : `${list} and ${n} more passed it on`),
    /** The same where the one pass was made on this device: the reader opened a link of their own. */
    shakenYou: "You passed it on",
    shakenFromYou: (list: string) => `${list} and you passed it on`,
    margin: (amount: string, _n: number, _yours?: boolean) => `kept ${amount}`,
    /** What one Shake kept, beside who made it: no verb that would give a name a gender. */
    share: (amount: string) => `kept ${amount}`,
    flagged: "A pass here named",
    /** The viewer's own beat: the hand has come to them. */
    you: "It reached you",
    /** The same beat when the last Shake was signed by an account with a name, and when nobody passed it on. */
    through: (name: string) => `It reached you through ${name}`,
    direct: "It reached you straight from the raiser",
    /** The beat of whoever answered, on a Hand that has an answer. */
    answered: "Someone answered",
    /** The giver's own beat on their screens, and what stands beside the amount there. */
    yourAnswer: "You answered",
    ifThanked: "if they thank you",
    thankedYou: "they thanked you",
    /** The giver's own beat on a Hand thanked for someone else's answer. */
    thankedOther: "they thanked another answer",
    /** Above the nearest passes of a very long route: how many came before them. */
    earlier: (n: number) => (n === 1 ? "and 1 more before them" : `and ${n} more before them`),
  },
  hand: {
    /**
     * The line above the Hand's own title. A whole sentence, so a title of any shape reads after
     * it: a question, a noun phrase, a plea. It is the bare card's sentence, ending in a colon.
     */
    intro: "Someone raised a hand:",
    bare: "Someone raised a hand.",
    /** The same two with the raiser's name. */
    introOf: (name: string) => `${name} raised a hand:`,
    bareOf: (name: string) => `${name} raised a hand.`,
    lost: "The description didn't arrive with this link. Ask whoever sent it.",
    /** The amount's name where no condition stands over it: a hand that is over, or the lens. It
     *  stands in its own column beside the amount and starts its line, capitalised by the card's
     *  stylesheet (`.ah-hand__what::first-letter`), so it is a bare word in every language, with no
     *  dash before it. */
    rewardWord: "reward",
    /** Beside the amount that reaches the giver: the whole reward, and what passes before kept. */
    ofWhole: (whole: string, kept: string) => `of ${whole}: ${kept} was kept along the way`,
    noReward: "No reward: a thank-you only",
    openUntil: (date: string) => `open until ${date}`,
    until: (date: string) => `until ${date}`,
    wasOpenUntil: (date: string) => `was open until ${date}`,
    ifHelp: "If you help and they thank you",
    atLeast: (amount: string) => `at least ${amount}`,
    ifShake: "If you pass it on",
    keepShare: "keep a share you choose",
    ifNobody: (date: string) => `If nobody is thanked by ${date}`,
    /** In the card's calm form the date stands once, at the raiser; this row points back at it. */
    ifNobodyThen: "If nobody is thanked by then",
    /** After the date: how far off it is ("in 1 month and 7 days"), and the last hour of a Hand. */
    inTime: (span: string) => `in ${span}`,
    soon: "in under an hour",
    /** Nothing goes back by itself: `refund` has to be sent, by anyone. */
    goesBack: "anyone can send the whole reward back to the raiser",
    closes: "the hand closes",
    expired: "Time's up.",
    refund: "Anyone can send the reward back to the raiser now.",
    closeNow: "Anyone can close this hand now.",
    thanked: (date: string) => `Thanked on ${date}.`,
    refunded: (date: string) => `The reward went back on ${date}.`,
    closed: (date: string) => `This hand closed on ${date}.`,
    noClock: "Can't reach the network right now.",
    askedBy: "Asked by",
    askedByLater: "your address, once you log in",
    block: "block",
    networkTime: "Network time",
    floorWhy: "what is left of the reward at your place on this route. Each pass's share is rounded down, so yours is rounded up",
    wordsLabel: "In the raiser's words — not checked",
    readAll: "Read all",
    readLess: "Show less",
    amountFlag: (amounts: string, reward: string) => `The words mention ${amounts}. The reward on chain is ${reward}.`,
    amountFlagNone: (amounts: string) => `The words mention ${amounts}. On chain this hand has no reward.`,
    hiddenChars: "Some characters here are invisible, turn the text around, or pass for other letters and digits. Each is marked where it stands.",
    hiddenToken: (name: string) => `Hidden character ${name}`,
    mixedScript: "Letters from different alphabets in one word",
    compat: "Digits or symbols in an unusual form",
    /**
     * The same card read by the raiser on their own screens (/my, /care, /thank). Core refuses a
     * Give from the raiser (GiverIsRaiser), so the shaker's rows "if you help", "if you pass it
     * on" can never apply to them; these rows speak about whoever helps, and the floor is called
     * the floor the raiser set, never "what you get".
     */
    raiser: {
      intro: "You raised a hand:",
      bare: "You raised a hand.",
      wordsLabel: "In your own words — nobody checked them",
      ifHelp: "Whoever helps and is thanked",
      floor: (amount: string, pct: string) => `at least ${amount} (the floor you set: ${pct})`,
      ifShake: "Whoever passes it on",
      keepShare: "keeps a share they choose",
      ifNobody: (date: string) => `If you thank nobody by ${date}`,
      ifNobodyThen: "If you thank nobody by then",
      goesBack: "you, or anyone, can send the whole reward back to you",
      refund: "Anyone can send the reward back to you now.",
      askedBy: "Asked from your address",
      floorWhy: "the least a helper is left, however long the route grows. Each pass's share is rounded down, so the helper's is rounded up",
    },
  },
  receipt: {
    /** What left the contract for whom. Never "got" or "received": Paid is not an arrival. */
    caption: "What was sent to whom, from the chain's own records",
    shaken: "passed it on",
    helped: "helped",
    back: "back to the raiser",
    total: "the whole reward",
    keptNothing: "kept nothing",
    thanksOnly: "a thank-you only",
    notRead: "not read yet",
  },
  money: {
    invalid: (digits: number) => `A number, with at most ${digits} digits after the point.`,
    tooMuch: (max: string) => `At most ${max}.`,
    thousands: (plain: string) => `Is that a thousand or more? Write it without a comma: ${plain}.`,
  },
  address: {
    incomplete: "This isn't a whole address yet: 0x and 40 more characters.",
    typo: "This address has a slip in it: its capital letters don't add up. Copy it again.",
    zero: "That is the empty address. Money sent there is gone. Choose another.",
    core: "That is the contract's own address. Money sent there stays locked for good. Choose another.",
    tip: "That is one of aHand's contracts. Money sent there stays there for good. Choose another.",
    signals: "That is one of aHand's contracts. Money sent there stays there for good. Choose another.",
    raiser: "That is the raiser's own address. The money would go back to them. Is that what you mean?",
    token: "That is the dollar token's own contract. Most tokens keep what is sent to them. Is that what you mean?",
    tokenKeeps: "That is the dollar token's own contract. Money sent there stays there for good. Choose another.",
    ok: "We can't check who owns an address. Read it twice.",
    placeholder: "Paste an address",
    refused: "Refused",
    flagged: "Check",
  },
  payee: {
    /** The section's question on /give: who is named on the route, and paid if there is money. /shake asks it of the pass (shake.payee.ask). */
    ask: "Who gets the thanks?",
    none: "No one",
    me: "Me",
    address: "Someone else",
    passer: "Who passed it to me",
    passerGive: "If they thank you, the money goes to the address named by whoever passed this hand to you.",
    accountGive: "If they thank you, the money lands in your account.",
    accountMargin: "Your share lands in your account.",
    accountName: "If this route is thanked, you can record a 🤝. Your address is then public for good.",
    addressLabel: "The address",
    addressHint: "Any address will do. An exchange deposit address is fine.",
    oneTime: "A one-time key confirms your answer here and is thrown away.",
    keepKey: "Keep this answer's key",
    keepKeyHint: "A small file. Replies kept from now on would belong to it.",
    /** The strip: the section's name, and what it is set to when that is not an address. */
    nav: "Thanks go to",
    navNone: "no one",
    navMe: "me",
    navOpen: "not chosen",
    /** Under the screen's action while nothing is chosen. */
    pick: "Choose who gets the thanks first.",
  },
  cost: {
    line: (base: string, ethereum: string) => `costs about $${base} on Base · $${ethereum} on Ethereum`,
    asOf: (date: string) => `prices of ${date}`,
    how: "how this is counted",
    /** The calm view's line: only the fee on the network this site uses. */
    calm: (base: string) => `sending it costs about $${base}`,
    /** The same where it is taken in USDC from the person's own money (a wallet Privy keeps). */
    calmUsdc: (usd: string) => `sending it costs about $${usd} from your balance`,
    /** The lens's line where the cost is paid in USDC. */
    usdcLine: (usdc: string) => `costs about ${usdc} USDC on Base, paid in USDC`,
    /** Where aHand pays it: a Hand with no reward. */
    free: "sending it is free for you",
    freeLine: (base: string) => `costs about $${base} on Base, paid by aHand`,
  },
  qr: {
    alt: "A code that carries this link",
    tooDense: "Too long for a code. Send it as text.",
  },
  /** The page covered while an action is carried out (ui/Busy.tsx): what it says when that takes long. */
  busy: { long: "This is taking longer than usual.", uncover: "Show the page" },
  /** A ready link (ui/LinkOut.tsx): the row that shows its code, the sheet's name, and the list's name. */
  /** The row a term is chosen in (ui/TermPick.tsx): the date the choice comes to, and the calendar it opens. */
  term: { until: (date: string) => `until ${date}`, pick: "The last day it stays open", earlier: "Earlier month", later: "Later month" },
  link: {
    showQr: "Show QR code",
    /** With a client's code on the page (`clientQr`): the site's own code, for someone with no Farcaster. */
    showQrSite: "QR code for a browser",
    /** Under a code on the page that opens a Farcaster client. */
    qrInClient: "Opens in Farcaster",
    qrTitle: "QR code",
    print: "Print it",
    more: "Other ways",
    /** A short link beside a new address (ui/LinkOut.tsx, short-view.tsx): while it is made, the long one's row and sheet, and how it works, under the lens. */
    short: {
      making: "Making a short link…",
      failed: "Couldn't make a short link. Here is the long one",
      long: "Long link",
      longHint: "Always works",
      lens: "A short link carries only a key. With it the app finds the hand on Nostr relays and decrypts it on your device. The relays can't read it, and they don't promise to keep it. A long link carries everything",
    },
  },
  error: { label: "What happened" },
};

export type Words = typeof EN;

const RU: Words = {
  close: "Закрыть",
  logIn: "Войти",
  underCent: "меньше $0,01",
  units: (amount: string) => `${amount} ед.`,
  underUnit: "меньше 0,01 ед.",
  theme: { switch: "Переключить светлую и тёмную тему", light: "светлая", dark: "тёмная" },
  hold: { short: "Удерживайте, чтобы подтвердить", armed: "Нажмите ещё раз, чтобы подтвердить" },
  copy: {
    copy: "Копировать",
    copied: "Скопировано",
    failed: "Не получилось скопировать. Выделите текст и скопируйте вручную.",
    link: "Скопировать ссылку",
    linkShort: "Скопировать",
    share: "Поделиться",
    message: "В личку",
    post: "В ленту",
    more: "Ещё…",
    paste: "Ссылка скопирована. Вставьте её в чат.",
    pasteUnopened: "Не открылось. Ссылка скопирована, вставьте сами.",
    unopened: "Не открылось. Скопируйте ссылку и вставьте сами.",
  },
  chat: { you: "Вы", send: "Отправить", waiting: "Ещё не отправлено", sent: "Отправлено", seen: "Дошло: после него вам ответили", writing: "Пишет" },
  routeProofs: {
    count: (n: number) => {
      const form = ruHands.select(n);
      return `Уже ${n} ${form === "one" ? "рука" : form === "few" ? "руки" : "рук"}.`;
    },
    someone: "кто-то",
    you: "вы",
    another: (name: string) => `другой ${name}`,
    raiser: "поднявший руку",
    shaker: "передали дальше",
    giver: "помогли",
    raiserOwn: "адрес самого поднявшего руку",
    raiserOwnWhy: "Эта передача назвала адрес самого поднявшего руку: её доля вернётся ему, или ссылка ушла на его ключ. Контракт это разрешает.",
    dropped: "не вошёл в этот путь",
  },
  marks: {
    checked: "Проверено здесь",
    chain: "В сети",
    waiting: "Ждёт",
  },
  source: {
    chain: "Прочитано из сети",
    chainAt: (block: string) => `Прочитано из сети, блок ${block}`,
    here: "Посчитано здесь, в этом браузере",
  },
  tx: {
    label: "Как далеко оно дошло",
    steps: ["Отправлено", "В блоке", "Окончательно"],
    done: "готово",
    now: "сейчас",
    todo: "ещё нет",
    localTag: "Локальная замена",
    localWhy: "За этой локальной сетью нет Ethereum. Здесь последний шаг значит: на 2 блока позже.",
    calm: ["Отправляем…", "Прошло."],
    unseen: "Сеть пока её не видит. Она ещё может прийти, поэтому повторно ничего не отправится, а экран продолжает искать.",
  },
  disclose: { show: "показать", hide: "скрыть" },
  route: {
    reward: (amount: string) => `Награда ${amount}`,
    shaken: (n: number) => {
      if (n === 1) return "Кто-то передал дальше";
      const form = ruHands.select(n);
      return `Передано дальше ${n} ${form === "few" ? "раза" : "раз"}`;
    },
    shakenFrom: (list: string, n: number) => (n === 0 ? `Передано через ${list}` : n === 1 ? `${list} и ещё кто-то передали дальше` : `${list} и ещё ${n} передали дальше`),
    shakenYou: "Вы передали дальше",
    shakenFromYou: (list: string) => `${list} и вы передали дальше`,
    margin: (amount: string, n: number, yours?: boolean) => (ruHands.select(n) === "one" && !yours ? `оставил себе ${amount}` : `оставили себе ${amount}`),
    share: (amount: string) => `себе ${amount}`,
    flagged: "Одна из передач назвала",
    you: "Дошло до вас",
    through: (name: string) => `Дошло до вас через ${name}`,
    direct: "Дошло до вас прямо от поднявшего руку",
    answered: "Кто-то ответил",
    yourAnswer: "Ваш ответ",
    ifThanked: "если вас поблагодарят",
    thankedYou: "вас поблагодарили",
    thankedOther: "поблагодарили за другой ответ",
    earlier: (n: number) => `и ещё ${n} до них`,
  },
  hand: {
    intro: "Кто-то поднял руку:",
    bare: "Кто-то поднял руку.",
    // In the present: a past verb would have to agree with a name nobody knows the gender of.
    introOf: (name: string) => `${name} поднимает руку:`,
    bareOf: (name: string) => `${name} поднимает руку.`,
    lost: "Описание не дошло вместе со ссылкой. Спросите у того, кто её прислал.",
    rewardWord: "награда",
    ofWhole: (whole: string, kept: string) => `из ${whole}: ${kept} оставили себе по пути`,
    noReward: "Без награды: только спасибо",
    openUntil: (date: string) => `рука открыта до ${date}`,
    until: (date: string) => `до ${date}`,
    wasOpenUntil: (date: string) => `рука была открыта до ${date}`,
    ifHelp: "Если поможете и вас поблагодарят",
    atLeast: (amount: string) => `минимум ${amount}`,
    ifShake: "Передадите дальше",
    keepShare: "оставьте себе долю, сколько решите",
    ifNobody: (date: string) => `Никого не поблагодарят до ${date}`,
    ifNobodyThen: "Если до тех пор никого не поблагодарят",
    inTime: (span: string) => `через ${span}`,
    soon: "меньше чем через час",
    goesBack: "кто угодно может вернуть всю награду поднявшему руку",
    closes: "рука закроется",
    expired: "Срок вышел.",
    refund: "Теперь кто угодно может вернуть награду поднявшему руку.",
    closeNow: "Теперь кто угодно может закрыть эту руку.",
    thanked: (date: string) => `Спасибо сказано ${date}.`,
    refunded: (date: string) => `Награда вернулась ${date}.`,
    closed: (date: string) => `Рука закрылась ${date}.`,
    noClock: "Сеть сейчас недоступна.",
    askedBy: "Поднял руку",
    askedByLater: "ваш адрес — появится после входа",
    block: "блок",
    networkTime: "Время сети",
    floorWhy: "что остаётся от награды на вашем месте этого пути. Доля каждой передачи округляется вниз, поэтому ваша — вверх",
    wordsLabel: "Словами поднявшего руку — не проверено",
    readAll: "Читать целиком",
    readLess: "Свернуть",
    amountFlag: (amounts: string, reward: string) => `В тексте написано ${amounts}. Награда в контракте — ${reward}.`,
    amountFlagNone: (amounts: string) => `В тексте написано ${amounts}. В контракте у этой руки награды нет.`,
    hiddenChars: "Некоторые символы здесь не видны, переворачивают текст или выдают себя за другие буквы и цифры. Каждый отмечен там, где стоит.",
    hiddenToken: (name: string) => `Скрытый символ ${name}`,
    mixedScript: "В одном слове буквы разных алфавитов",
    compat: "Цифры или символы в необычном начертании",
    raiser: {
      intro: "Вы подняли руку:",
      bare: "Вы подняли руку.",
      wordsLabel: "Вашими словами — их никто не проверял",
      ifHelp: "Кто поможет и кого поблагодарят",
      floor: (amount: string, pct: string) => `минимум ${amount} (нижняя граница, которую вы задали: ${pct})`,
      ifShake: "Кто передаст дальше",
      keepShare: "оставит себе долю, сколько решит",
      ifNobody: (date: string) => `Если никого не поблагодарите до ${date}`,
      ifNobodyThen: "Если до тех пор никого не поблагодарите",
      goesBack: "вы или кто угодно можете вернуть вам всю награду",
      refund: "Теперь кто угодно может вернуть награду вам.",
      askedBy: "Ваш адрес",
      floorWhy: "меньше этого помощнику не останется, как бы ни вырос путь. Доля каждой передачи округляется вниз, поэтому доля помощника — вверх",
    },
  },
  receipt: {
    caption: "Кому сколько отправлено — по записям самой сети",
    shaken: "передали дальше",
    helped: "помогли",
    back: "вернулось поднявшему руку",
    total: "вся награда",
    keptNothing: "не оставили себе ничего",
    thanksOnly: "только спасибо",
    notRead: "ещё не прочитано",
  },
  money: {
    invalid: (digits: number) => `Нужно число, после запятой не больше ${digits} знаков.`,
    tooMuch: (max: string) => `Не больше ${max}.`,
    thousands: (plain: string) => `Это тысяча или больше? Напишите без запятой: ${plain}.`,
  },
  address: {
    incomplete: "Это ещё не весь адрес: 0x и ещё 40 знаков.",
    typo: "В адресе опечатка: заглавные буквы не сходятся. Скопируйте его ещё раз.",
    zero: "Это пустой адрес. Деньги, отправленные туда, пропадут. Выберите другой.",
    core: "Это адрес самого контракта. Деньги, отправленные туда, останутся заперты навсегда. Выберите другой.",
    tip: "Это один из контрактов aHand. Деньги, отправленные туда, останутся там навсегда. Выберите другой.",
    signals: "Это один из контрактов aHand. Деньги, отправленные туда, останутся там навсегда. Выберите другой.",
    raiser: "Это адрес самого поднявшего руку. Деньги вернутся тому, кто просил. Так и задумано?",
    token: "Это контракт самого долларового токена. Большинство токенов не отдают то, что им прислали. Так и задумано?",
    tokenKeeps: "Это контракт самого долларового токена. Деньги, отправленные туда, останутся там навсегда. Выберите другой.",
    ok: "Мы не можем проверить, чей это адрес. Перечитайте дважды.",
    placeholder: "Вставьте адрес",
    refused: "Отказ",
    flagged: "Проверьте",
  },
  payee: {
    ask: "Кого благодарить?",
    none: "Никого",
    me: "Меня",
    address: "Другого",
    passer: "Того, кто передал",
    passerGive: "Если поблагодарят, деньги придут на адрес, который назвал передавший вам эту руку.",
    accountGive: "Если поблагодарят, деньги придут на ваш аккаунт.",
    accountMargin: "Ваша доля придёт на ваш аккаунт.",
    accountName: "Если за этот путь поблагодарят, вы сможете записать 🤝. Тогда ваш адрес навсегда виден в сети.",
    addressLabel: "Адрес",
    addressHint: "Подойдёт любой адрес. Адрес пополнения на бирже тоже.",
    oneTime: "Ваш ответ подтвердит одноразовый ключ прямо здесь, после этого он выбрасывается.",
    keepKey: "Сохранить ключ этого ответа",
    keepKeyHint: "Небольшой файл. Будущие расписки принадлежали бы ему.",
    nav: "Благодарить",
    navNone: "никого",
    navMe: "меня",
    navOpen: "не выбрано",
    pick: "Сначала выберите, кого благодарить.",
  },
  cost: {
    line: (base: string, ethereum: string) => `стоит около $${base} на Base · $${ethereum} на Ethereum`,
    asOf: (date: string) => `цены на ${date}`,
    how: "как это посчитано",
    calm: (base: string) => `отправка стоит около $${base}`,
    calmUsdc: (usd: string) => `отправка стоит около $${usd} с вашего баланса`,
    usdcLine: (usdc: string) => `стоит около ${usdc} USDC на Base, оплата в USDC`,
    free: "отправка для вас бесплатна",
    freeLine: (base: string) => `стоит около $${base} на Base, платит aHand`,
  },
  qr: {
    alt: "Код, в котором лежит эта ссылка",
    tooDense: "Слишком длинно для кода. Отправьте текстом.",
  },
  busy: { long: "Это идёт дольше обычного.", uncover: "Показать страницу" },
  term: { until: (date: string) => `до ${date}`, pick: "Последний день, когда рука открыта", earlier: "Месяц раньше", later: "Месяц позже" },
  link: {
    showQr: "Показать QR-код",
    showQrSite: "QR-код для браузера",
    qrInClient: "Откроется в Farcaster",
    qrTitle: "QR-код",
    print: "Напечатать",
    more: "Другие способы",
    short: {
      making: "Делаем короткую ссылку…",
      failed: "Короткую сделать не вышло. Вот длинная",
      long: "Длинная ссылка",
      longHint: "Работает всегда",
      lens: "Короткая ссылка несёт только ключ. По нему приложение находит руку на реле Nostr и расшифровывает её у вас на устройстве. Реле её не прочтут, но и хранить не обещают. Длинная несёт всё в себе",
    },
  },
  error: { label: "Что случилось" },
};

export const WORDS: Record<Lang, Words> = { en: EN, ru: RU };
