/**
 * What is left to do around a Hand beside its thank, one use case each: money to a fund and the
 * marks it gives, the 🤝 of the one who passed it on, a tip, the raiser's signed reply, and a 👎
 * from either side. The Signals ones run on the stand only: the public configuration names no
 * Signals yet, so the app has none of these pages there.
 */
import { defineScenario } from "../engine/scenario";

const nina = { name: "Maya", role: "raiser", wallet: { kind: "dev", account: 1 } } as const;
const alex = { name: "Alex", role: "shaker", wallet: { kind: "dev", account: 2 } } as const;
const gina = { name: "Aiko", role: "giver", wallet: { kind: "dev", account: 4 } } as const;

/**
 * A person's sheet offers what waits on every thanked Hand of the account, from any device, and one
 * press records it all. Accounts 1 and 2 raise and pass on in most scenarios of a stand, so whoever
 * is to have exactly one 🤝 or 🙏 waiting comes with an account no other scenario thanks for: 6
 * passes nothing else on, and 5 raises elsewhere only a Hand that is never thanked.
 */
const alexAnew = { ...alex, wallet: { kind: "injected", account: 6 } } as const;
const ninaAnew = { ...nina, wallet: { kind: "dev", account: 5 } } as const;

export const fundAfterThank = defineScenario({
  id: "fund-after-thank",
  title: "Thanked, then 1 % of the reward goes to a fund, from each side",
  story:
    "Aiko knows where to have an old accordion repaired, and Maya thanks her. Under the receipt stands one quiet row: send money to the fund. Maya opens it and sends 1 % of the reward, 0.2. The thank is recorded with it: 🙏 for Maya, 🙌 for Aiko, and half of the money is counted for each. Then Aiko opens her own answer and sends 1 % too. It is her own money, and half of it is counted for her.",
  titleRu: "Поблагодарили, и 1 % награды уходит в фонд, с каждой стороны",
  storyRu:
    "Айко знает, где чинят старые аккордеоны, и Майя её благодарит. Под квитанцией стоит одна тихая строка: отправить деньги в фонд. Майя открывает её и отправляет 1 % награды, 0,2. Вместе с этим записывается благодарность: 🙏 Майе, 🙌 Айко, и каждой засчитана половина денег. Потом Айко открывает свой ответ и тоже отправляет 1 %. Это её собственные деньги, и ей засчитана половина.",
  covers: ["uc:charity", "uc:signals", "flow:fund"],
  targets: ["stand"],
  tags: ["signals", "fund"],
  personas: { nina, gina },
  steps: [
    { who: "nina", do: "raise", title: "Who repairs old accordions?", titleRu: "Кто чинит старые аккордеоны?", reward: "20", as: "accordion" },
    { who: "gina", do: "open", link: "accordion", from: "nina", caption: "Maya sends Aiko the link", captionRu: "Майя отправляет Айко ссылку" },
    { who: "gina", do: "give", words: "The workshop behind the opera house does. Ask for Marta.", wordsRu: "Мастерская за оперным театром. Спросите Марту.", payee: "wallet" },
    { who: "nina", do: "thank", hand: "accordion", expect: [{ balance: "@gina", change: "20" }, { signals: "@nina", change: {} }, { signals: "@gina", change: {} }] },
    {
      who: "nina",
      do: "donate",
      caption: "Under the receipt Maya sends 1 % of the reward to the fund",
      captionRu: "Под квитанцией Майя отправляет в фонд 1 % награды",
      form: [
        { see: "thank.fundMarks", says: "thank.fund.once", attr: { "data-value": "🙏 | 🙌" } },
        { see: "thank.fundSend", says: ["thank.fund.send", { amount: "$0.20" }], enabled: true },
      ],
      expect: [
        { see: "thank.fundDone", attr: { "data-value": "200000" } },
        { balance: "@nina", change: "-0.2" },
        { balance: "@fund", change: "0.2" },
        { signals: "@nina", change: { "🙏": 1, counted: "0.1" } },
        { signals: "@gina", change: { "🙌": 1, counted: "0.1" } },
      ],
    },
    {
      who: "gina",
      do: "donate",
      caption: "Aiko opens her answer: she was thanked for it. She sends 1 % too",
      captionRu: "Айко открывает свой ответ: за него поблагодарили. Она тоже отправляет 1 %",
      expect: [
        { see: "thank.fundDone", attr: { "data-value": "200000" } },
        { balance: "@gina", change: "-0.2" },
        { balance: "@fund", change: "0.2" },
        { signals: "@gina", change: { counted: "0.1" } },
        { signals: "@nina", change: {} },
      ],
    },
  ],
  checks: [{ hand: "accordion", state: "thanked" }, { received: "@fund", amount: "0.4" }, { received: "gina", amount: "19.8" }],
});

export const shakerRecords = defineScenario({
  id: "shaker-records-shake",
  title: "The one who passed it on records their 🤝",
  story:
    "Alex passes Maya's link on to Aiko and names his own account for his 10%. Maya thanks Aiko, and Alex gets his 2 at once. His 🤝 waits in his own sheet: the hand on the disc says one can be recorded, and one quiet press records it. It costs the network fee alone.",
  titleRu: "Тот, кто передал дальше, записывает свой 🤝",
  storyRu:
    "Алекс передаёт ссылку Майи Айко и называет свой аккаунт для своих 10%. Майя благодарит Айко, и Алекс сразу получает свои 2. Его 🤝 ждёт в его собственном листе: рука на кружке показывает, что один можно записать, и одно тихое нажатие записывает его. Стоит это только комиссию сети.",
  covers: ["uc:signals", "flow:person"],
  targets: ["stand"],
  tags: ["signals", "margins"],
  personas: { nina, alex: alexAnew, gina },
  steps: [
    { who: "nina", do: "raise", title: "Who can teach me to sail this summer?", titleRu: "Кто научит меня ходить под парусом этим летом?", reward: "20", as: "sail" },
    { who: "alex", do: "open", link: "sail", from: "nina", caption: "Maya sends Alex the link", captionRu: "Майя отправляет Алексу ссылку" },
    { who: "alex", do: "shake", marginBps: 1000, payee: "wallet", as: "sail-via-alex" },
    { who: "gina", do: "open", link: "sail-via-alex", from: "alex", caption: "Alex sends the link on to Aiko", captionRu: "Алекс пересылает ссылку Айко" },
    { who: "gina", do: "give", words: "I keep a small boat and have an evening free every week.", wordsRu: "У меня есть небольшая лодка и один свободный вечер в неделю.", payee: "wallet" },
    { who: "nina", do: "thank", hand: "sail", expect: [{ balance: "@alex", change: "2" }, { signals: "@alex", change: {} }] },
    {
      who: "alex",
      do: "record",
      signal: "🤝",
      form: [{ see: "shell.personSignals" }],
      expect: [{ signals: "@alex", change: { "🤝": 1 } }, { signals: "@nina", change: {} }, { signals: "@gina", change: {} }],
    },
  ],
  checks: [{ hand: "sail", state: "thanked" }, { received: "alex", amount: "2" }, { received: "gina", amount: "18" }],
});

export const raiserRecordsThank = defineScenario({
  id: "raiser-records-thank",
  title: "The raiser records her 🙏 after the thank",
  story:
    "Maya thanks Aiko and sends nothing to a fund. Nothing is recorded by itself: her 🙏 waits in her own sheet, the disc says one can be recorded, and one quiet press records it. Aiko's 🙌 comes with it. It costs the network fee alone.",
  titleRu: "Поднявшая руку записывает свою 🙏 после благодарности",
  storyRu:
    "Майя благодарит Айко и ничего не отправляет в фонд. Само ничего не записывается: её 🙏 ждёт в её собственном листе, кружок показывает, что одну можно записать, и одно тихое нажатие записывает её. Вместе с ней приходит 🙌 Айко. Стоит это только комиссию сети.",
  covers: ["uc:signals", "flow:person"],
  targets: ["stand"],
  tags: ["signals"],
  personas: { nina: ninaAnew, gina },
  steps: [
    { who: "nina", do: "raise", title: "Who can tune an old piano?", titleRu: "Кто настроит старое пианино?", reward: "20", as: "piano" },
    { who: "gina", do: "open", link: "piano", from: "nina", caption: "Maya sends Aiko the link", captionRu: "Майя отправляет Айко ссылку" },
    { who: "gina", do: "give", words: "My neighbour tunes pianos. He is free on Saturdays.", wordsRu: "Мой сосед настраивает пианино. По субботам он свободен.", payee: "wallet" },
    { who: "nina", do: "thank", hand: "piano", expect: [{ balance: "@gina", change: "20" }, { signals: "@nina", change: {} }, { signals: "@gina", change: {} }] },
    {
      who: "nina",
      do: "record",
      signal: "🙏",
      form: [{ see: "shell.personSignals" }],
      expect: [{ signals: "@nina", change: { "🙏": 1 } }, { signals: "@gina", change: { "🙌": 1 } }],
    },
  ],
  checks: [{ hand: "piano", state: "thanked" }, { received: "gina", amount: "20" }],
});

export const tipBeforeThank = defineScenario({
  id: "tip-without-closing",
  title: "A tip for an answer that helped in part; the hand stays open",
  story:
    "Aiko's answer helps Maya with half of what she asked. Maya tips it 5 from her own money without closing the hand: the tip goes the way the answer came, 0.5 to Alex, who passed the link on with 10%, and 4.5 to Aiko. The reward has not moved, and the hand waits on. Later Maya thanks the same answer, and the reward goes the same way.",
  titleRu: "Чаевые за ответ, который помог отчасти; рука остаётся открытой",
  storyRu:
    "Ответ Айко помог Майе наполовину. Майя даёт за него 5 чаевых из своих денег, не закрывая руку: они идут тем же путём, каким пришёл ответ, 0,5 Алексу, который передал ссылку с 10%, и 4,5 Айко. Награда не тронута, рука ждёт дальше. Потом Майя благодарит за тот же ответ, и награда идёт тем же путём.",
  covers: ["flow:tip"],
  targets: ["stand"],
  tags: ["tip", "margins"],
  personas: { nina, alex, gina },
  steps: [
    { who: "nina", do: "raise", title: "Who can translate my grandmother's letters from Georgian?", titleRu: "Кто переведёт письма моей бабушки с грузинского?", reward: "20", as: "letters" },
    { who: "alex", do: "open", link: "letters", from: "nina", caption: "Maya sends Alex the link", captionRu: "Майя отправляет Алексу ссылку" },
    { who: "alex", do: "shake", marginBps: 1000, payee: "wallet", as: "letters-via-alex" },
    { who: "gina", do: "open", link: "letters-via-alex", from: "alex", caption: "Alex sends the link on to Aiko", captionRu: "Алекс пересылает ссылку Айко" },
    { who: "gina", do: "give", words: "I read Georgian. Here are the first three; the rest are in an older hand.", wordsRu: "Я читаю по-грузински. Вот первые три, остальные написаны старым почерком.", payee: "wallet" },
    { who: "nina", do: "read-answers", hand: "letters" },
    {
      who: "nina",
      do: "tip",
      amount: "5",
      caption: "Maya tips the answer 5 from her own money, without closing the hand",
      captionRu: "Майя даёт за ответ 5 чаевых из своих денег, не закрывая руку",
      form: [{ see: "thank.predictedRow", attr: { "data-payee": "@alex", "data-amount": "500000" } }, { see: "thank.tipSwipe", says: ["thank.tip.swipe", { amount: "$5" }] }],
      expect: [
        { see: "thank.tipDone", says: ["thank.tip.done", { amount: "$5" }] },
        { balance: "@nina", change: "-5" },
        { balance: "@alex", change: "0.5" },
        { balance: "@gina", change: "4.5" },
        { hand: "letters", state: "open", reward: "20" },
      ],
    },
    { who: "nina", do: "thank", hand: "letters", expect: [{ balance: "@alex", change: "2" }, { balance: "@gina", change: "18" }] },
  ],
  checks: [{ hand: "letters", state: "thanked" }, { received: "alex", amount: "2.5" }, { received: "gina", amount: "22.5" }],
});

const HOOK = "I know a café by the station that opens at seven.";
const DETAILS = "Café Lumen, the lane behind platform 2. Sockets along the back wall.";
const ASKS = "That is what I need. Which one?";

export const signedReply = defineScenario({
  id: "signed-reply",
  title: "The details wait for the raiser's reply, and the reply can be proved",
  story:
    "Aiko writes her answer in two parts. The first line goes to Maya at once; the details stay on Aiko's phone. When Maya replies, the details go by themselves. With the reply Aiko holds the raiser's signed reply: she saves it as a file, and Signals itself accepts it, for her and for nobody else. So if Maya takes the details and never thanks her, Aiko can put a 👎. Here Maya thanks her.",
  titleRu: "Подробности ждут ответа поднявшего руку, и этот ответ можно доказать",
  storyRu:
    "Айко пишет ответ в двух частях. Первая строка уходит Майе сразу, подробности остаются на телефоне Айко. Когда Майя отвечает, подробности уходят сами. Вместе с ответом у Айко остаётся расписка Майи: она сохраняет её файлом, и Signals её принимает, у Айко и ни у кого другого. Если Майя возьмёт подробности и не поблагодарит, Айко сможет поставить 👎. Здесь Майя благодарит.",
  covers: ["uc:signals", "flow:give"],
  targets: ["stand"],
  tags: ["signals", "signed-reply", "chat"],
  personas: { nina, gina },
  steps: [
    { who: "nina", do: "raise", title: "Where can I work near the station before nine?", titleRu: "Где поработать у вокзала до девяти утра?", reward: "20", as: "cafe" },
    { who: "gina", do: "open", link: "cafe", from: "nina", caption: "Maya sends Aiko the link", captionRu: "Майя отправляет Айко ссылку" },
    {
      who: "gina",
      do: "give",
      words: HOOK,
      wordsRu: "Знаю кафе у вокзала, открывается в семь.",
      details: DETAILS,
      detailsRu: "«Люмен», переулок за второй платформой. Розетки вдоль задней стены.",
      payee: "wallet",
      caption: "Aiko answers in two parts: the first line goes now, the details wait on her phone",
      captionRu: "Айко отвечает в двух частях: первая строка уходит сейчас, подробности ждут на её телефоне",
      expect: [{ see: "give.gistState", says: "give.gist.waits", attr: { "data-value": "waiting" } }],
    },
    { who: "nina", do: "read-answers", hand: "cafe", words: HOOK, total: 1, caption: "Maya reads the first line and nothing more", captionRu: "Майя читает первую строку, и больше ничего", expect: [{ assert: "details-held-back", arg: DETAILS }] },
    {
      who: "nina",
      do: "reply",
      words: ASKS,
      wordsRu: "Это то, что нужно. Какое?",
      caption: "Maya replies, and the details come by themselves",
      captionRu: "Майя отвечает, и подробности приходят сами",
      expect: [{ assert: "giver-reached-raiser", arg: DETAILS }],
    },
    {
      who: "gina",
      do: "look",
      caption: "Aiko holds Maya's signed reply: it leaves her the right to a 👎",
      captionRu: "У Айко есть расписка Майи: она оставляет ей право поставить 👎",
      expect: [{ see: "give.gistState", says: "give.gist.good", attr: { "data-value": "sent" } }, { assert: "saved-reply-checks" }],
    },
    { who: "nina", do: "thank", hand: "cafe" },
  ],
  checks: [{ hand: "cafe", state: "thanked" }, { received: "gina", amount: "20" }],
});

export const helperDowns = defineScenario({
  id: "helper-puts-down",
  title: "The raiser took the details and never thanked; the helper puts a 👎",
  story:
    "Maya replies to Aiko's answer, gets the details, and lets the hand run out. Nobody is thanked. Aiko's list of answers says how many days she has, and her answer's page leads to the 👎. It takes 1 % of the reward, 0.2 of her own money, and the money goes to the fund, never to Maya. Maya's reward is still hers: Aiko sends it back to her, as anyone could.",
  titleRu: "Поднявшая руку взяла подробности и не поблагодарила; помощник ставит 👎",
  storyRu:
    "Майя отвечает Айко, получает подробности и даёт руке истечь. Никого не поблагодарили. В списке ответов Айко видно, сколько у неё дней, а со страницы ответа можно поставить 👎. Он берёт 1 % награды, 0,2 её собственных денег, и они уходят в фонд, а не Майе. Награда остаётся Майиной: Айко возвращает её Майе, как мог бы любой.",
  covers: ["uc:negative", "uc:signals", "uc:no-disputes", "flow:down"],
  targets: ["stand"],
  tags: ["signals", "down", "signed-reply", "expiry", "clock"],
  personas: { nina, gina },
  steps: [
    { who: "nina", do: "raise", title: "Which allotment near the river has a free plot?", titleRu: "В каком садовом товариществе у реки есть свободный участок?", reward: "20", days: 7, as: "plot" },
    { who: "gina", do: "open", link: "plot", from: "nina", caption: "Maya sends Aiko the link", captionRu: "Майя отправляет Айко ссылку" },
    {
      who: "gina",
      do: "give",
      words: "One has a plot free from May. I know the keeper.",
      wordsRu: "В одном участок освобождается в мае. Я знаю сторожа.",
      details: "Willow Lane, plot 14. Ask Tomas at the gate, mornings.",
      detailsRu: "Ивовый переулок, участок 14. Спросите Томаша у ворот, по утрам.",
      payee: "wallet",
      as: "plot-give",
    },
    { who: "nina", do: "read-answers", hand: "plot" },
    { who: "nina", do: "reply", words: "Where is it?", wordsRu: "Где это?", expect: [{ assert: "giver-reached-raiser", arg: "Willow Lane, plot 14. Ask Tomas at the gate, mornings." }] },
    { do: "clock", days: 8, caption: "Maya has the details and says nothing more. Eight days pass, and the hand runs out", captionRu: "У Майи есть подробности, и больше она не пишет. Проходит восемь дней, рука истекла", expect: [{ hand: "plot", state: "expired" }] },
    { who: "gina", do: "goto", path: "/my/given", caption: "Aiko's list says how long she can put a 👎", captionRu: "В списке Айко видно, сколько ещё можно поставить 👎", expect: [{ see: "down.note", attr: { "data-value": "29" } }] },
    {
      who: "gina",
      do: "down",
      words: "Took the address and never wrote back.",
      wordsRu: "Адрес забрали, а ответа нет.",
      form: [
        { see: "down.against", says: "down.against.raiser", attr: { "data-value": "@nina" } },
        { see: "down.price", attr: { "data-value": "200000" } },
        { see: "down.goes" },
      ],
      expect: [
        { see: "down.done" },
        { balance: "@gina", change: "-0.2" },
        { balance: "@fund", change: "0.2" },
        { balance: "@nina", change: "0" },
        { signals: "@nina", change: { downed: "0.2" } },
        { signals: "@gina", change: {} },
      ],
    },
    { who: "gina", do: "open", link: "plot", caption: "Aiko opens the link once more: time's up", captionRu: "Айко открывает ссылку ещё раз: время вышло" },
    { who: "gina", do: "refund", expect: [{ balance: "@nina", change: "20" }, { hand: "plot", state: "refunded" }] },
  ],
  checks: [{ hand: "plot", state: "refunded" }, { raiserWhole: "plot" }, { received: "@fund", amount: "0.2" }],
});

export const raiserDowns = defineScenario({
  id: "raiser-puts-down",
  title: "Thanked too early; the raiser puts a 👎 on the helper",
  story:
    "Maya thanks Aiko at once, and the help never comes. The thank stands: nobody can take the 20 back. What Maya can do for 30 days is a 👎 on the helper she thanked, from the hand's own page. It takes 1 % of the reward, 0.2, and the money goes to the fund. The thank is recorded with it, so both hold its marks too.",
  titleRu: "Поблагодарили слишком рано; поднявшая руку ставит 👎 помощнику",
  storyRu:
    "Майя благодарит Айко сразу, а помощь так и не приходит. Благодарность остаётся: 20 не вернуть никому. Но 30 дней Майя может поставить 👎 помощнику, которого поблагодарила, со страницы самой руки. Он берёт 1 % награды, 0,2, и деньги уходят в фонд. Вместе с ним записывается и благодарность, поэтому её знаки есть у обеих.",
  covers: ["uc:negative", "uc:signals", "flow:down"],
  targets: ["stand"],
  tags: ["signals", "down"],
  personas: { nina, gina },
  steps: [
    { who: "nina", do: "raise", title: "Who can water my plants while I am away?", titleRu: "Кто польёт цветы, пока меня нет?", reward: "20", as: "plants" },
    { who: "gina", do: "open", link: "plants", from: "nina", caption: "Maya sends Aiko the link", captionRu: "Майя отправляет Айко ссылку" },
    { who: "gina", do: "give", words: "I can come every other day.", wordsRu: "Могу приходить через день.", payee: "wallet" },
    { who: "nina", do: "thank", hand: "plants", caption: "Maya thanks her before she leaves", captionRu: "Майя благодарит её перед отъездом", expect: [{ balance: "@gina", change: "20" }] },
    {
      who: "nina",
      do: "down",
      hand: "plants",
      words: "Nobody came. The plants are dry.",
      wordsRu: "Никто не приходил. Цветы засохли.",
      caption: "The plants are dry. From the hand's page Maya puts a 👎 on the helper she thanked",
      captionRu: "Цветы засохли. Со страницы руки Майя ставит 👎 помощнику, которого поблагодарила",
      form: [{ see: "down.against", says: "down.against.giver", attr: { "data-value": "@gina" } }, { see: "down.price", attr: { "data-value": "200000" } }],
      expect: [
        { see: "down.done" },
        { balance: "@nina", change: "-0.2" },
        { balance: "@fund", change: "0.2" },
        { balance: "@gina", change: "0" },
        { signals: "@gina", change: { "🙌": 1, downed: "0.2" } },
        { signals: "@nina", change: { "🙏": 1 } },
      ],
    },
  ],
  checks: [{ hand: "plants", state: "thanked" }, { received: "gina", amount: "20" }, { received: "@fund", amount: "0.2" }],
});
