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
        { see: "thank.fundSend", says: ["thank.fund.send", { amount: "$0.2" }], enabled: true },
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
  personas: { nina, alex, gina },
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
      form: [{ see: "shell.personShakeWaiting", attr: { "data-value": "1" } }],
      expect: [{ signals: "@alex", change: { "🤝": 1 } }, { signals: "@nina", change: {} }, { signals: "@gina", change: {} }],
    },
  ],
  checks: [{ hand: "sail", state: "thanked" }, { received: "alex", amount: "2" }, { received: "gina", amount: "18" }],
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
