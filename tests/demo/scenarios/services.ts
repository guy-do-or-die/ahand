/**
 * Scenarios with the site's own servers beside the stand (engine/services.ts): aHand paying for a
 * Hand with no reward, notifications, and the open list with its comments.
 */
import { defineScenario } from "../engine/scenario";

const BOOK = "Which book should I give a ten-year-old who says he hates reading?";

export const freeHand = defineScenario({
  id: "free-hand",
  title: "A hand with no reward, free to raise and to thank for, in Farcaster's phone app",
  titleRu: "Рука без награды в приложении Farcaster: поднять и поблагодарить можно бесплатно",
  story:
    "Maya and Aiko have Farcaster on their phones and no money in it at all, not even for the network's fee. Maya asks for a book with no reward: aHand pays for the raise. She casts it, Aiko opens it from the cast and answers. Maya thanks her, and aHand pays for that too.",
  storyRu:
    "У Майи и Айко на телефонах есть Farcaster, а денег там нет совсем, даже на комиссию сети. Майя просит посоветовать книгу и ничего за это не обещает: за поднятую руку платит aHand. Она выкладывает её в ленту, Айко открывает руку из поста и отвечает. Майя благодарит её, и за это тоже платит aHand.",
  covers: ["uc:zero-reward", "uc:free", "flow:raise", "flow:thank"],
  targets: ["stand"],
  site: ["sponsor"],
  tags: ["free", "farcaster", "zero-reward"],
  personas: {
    nina: { name: "Maya", role: "raiser", wallet: { kind: "farcaster", account: 1, app: "phone", ether: "none" } },
    gina: { name: "Aiko", role: "giver", wallet: { kind: "farcaster", account: 4, app: "phone", ether: "none" } },
  },
  steps: [
    {
      do: "say",
      caption: "Two phones with Farcaster. Neither person has any money in it, not even for the network's fee.",
      captionRu: "Два телефона с Farcaster. Денег там нет ни у кого, даже на комиссию сети.",
    },
    {
      who: "nina",
      do: "raise",
      title: BOOK,
      details: "He likes maps, football and jokes.",
      titleRu: "Какую книгу подарить десятилетке, который говорит, что ненавидит читать?",
      detailsRu: "Любит карты, футбол и шутки.",
      reward: { custom: "0" },
      as: "book",
      caption: "Maya raises a hand with no reward. Sending it is free for her: aHand pays the network's fee",
      captionRu: "Майя поднимает руку без награды. Для неё это бесплатно: комиссию сети платит aHand",
      form: [{ assert: "free-to-send" }],
      expect: [{ assert: "ether-from-ahand", arg: "1" }, { assert: "raise-sent-one-transaction" }, { hand: "book", state: "open", reward: "0" }],
    },
    {
      who: "gina",
      do: "open",
      link: "book",
      from: "nina",
      caption: "Maya casts the link; Aiko opens aHand from its card",
      captionRu: "Майя выкладывает ссылку в ленту, Айко открывает aHand из карточки",
    },
    { who: "gina", do: "give", words: "An atlas of places that do not exist. Mine read it under the blanket.", wordsRu: "Атлас мест, которых нет. Мой читал его под одеялом.", payee: "wallet" },
    {
      who: "nina",
      do: "thank",
      hand: "book",
      caption: "Maya thanks Aiko, and that is free for her too",
      captionRu: "Майя благодарит Айко, и это для неё тоже бесплатно",
      form: [{ assert: "free-to-send" }],
      expect: [{ assert: "ether-from-ahand", arg: "2" }, { tx: { events: ["Thanked", "Given"], payouts: [] } }],
    },
  ],
  checks: [{ hand: "book", state: "thanked" }, { received: "gina", amount: "0" }],
});

const BIKE = "Who can fix a bicycle in the old town today?";
const FREE_AT_SIX = "Can you be there at six?";

export const notifications = defineScenario({
  id: "notifications",
  title: "Notifications: an answer, a reply and a thank you find people with aHand closed",
  titleRu: "Уведомления: ответ, сообщение и спасибо приходят, даже когда aHand закрыт",
  story:
    "Maya raises a hand in Farcaster's phone app and lets aHand send her notifications. She closes aHand. When Aiko answers, Maya's phone says so, and a press opens the answer. She writes back, and Aiko, who has closed aHand too, learns of it the same way, and later that she was thanked.",
  storyRu:
    "Майя поднимает руку в приложении Farcaster и разрешает aHand присылать уведомления. Потом закрывает aHand. Когда Айко отвечает, телефон Майи говорит об этом, и нажатие открывает её руки. Майя пишет в ответ, и Айко, которая тоже закрыла aHand, узнаёт об этом так же, а позже и о том, что её поблагодарили.",
  covers: ["uc:notifications", "flow:my-hands", "flow:give", "flow:thank"],
  targets: ["stand"],
  site: ["notify"],
  tags: ["notifications", "farcaster"],
  personas: {
    nina: { name: "Maya", role: "raiser", wallet: { kind: "farcaster", account: 1, app: "phone" } },
    gina: { name: "Aiko", role: "giver", wallet: { kind: "farcaster", account: 4, app: "phone" } },
  },
  steps: [
    { who: "nina", do: "raise", title: BIKE, titleRu: "Кто сегодня починит велосипед в старом городе?", reward: "20", as: "bike" },
    { who: "nina", do: "add-app" },
    { who: "gina", do: "open", link: "bike", from: "nina", caption: "Maya casts the link; Aiko opens aHand from its card", captionRu: "Майя выкладывает ссылку в ленту, Айко открывает aHand из карточки" },
    { who: "nina", do: "leave" },
    { who: "gina", do: "give", words: "I can. I have the tools with me.", wordsRu: "Я могу. Инструменты с собой.", payee: "wallet" },
    { who: "gina", do: "add-app" },
    { who: "gina", do: "leave" },
    { who: "nina", do: "notified", of: "answer" },
    { who: "nina", do: "read-answers", hand: "bike" },
    { who: "nina", do: "reply", words: FREE_AT_SIX, wordsRu: "Сможете подойти к шести?" },
    { who: "gina", do: "notified", of: "reply" },
    { who: "gina", do: "leave" },
    { who: "nina", do: "thank", hand: "bike" },
    { who: "gina", do: "notified", of: "thanks" },
  ],
  checks: [{ hand: "bike", state: "thanked" }, { received: "gina", amount: "20" }],
});

const PIANO = "Who can take in an old piano for free?";
const QUESTION = "Which floor is it on, and is there a lift?";
const ANSWER = "Second floor, no lift. Four people carried it up.";

export const openHands = defineScenario({
  id: "open-hands",
  title: "An open hand: found on the page of open hands, asked about in public, answered in private",
  titleRu: "Открытая рука: её находят на странице открытых рук, спрашивают при всех, а отвечают лично",
  story:
    "Maya raises a public hand, and it stands on the page of open hands. Bea, who knows nobody here, finds it there and asks a question under it for everyone to read, with no account at all. Maya answers in the same place. Aiko finds the hand too, reads both and answers in private. Maya thanks her, and the hand moves to the thanked ones.",
  storyRu:
    "Майя поднимает публичную руку, и она появляется на странице открытых рук. Беа, которая никого здесь не знает, находит её там и задаёт под ней вопрос, который видят все, вообще без аккаунта. Майя отвечает там же. Айко тоже находит руку, читает вопрос и ответ и отвечает лично. Майя благодарит её, и рука переходит к тем, за которые поблагодарили.",
  covers: ["uc:boards", "flow:open-hands", "flow:comments"],
  targets: ["stand"],
  site: ["list"],
  tags: ["open-hands", "comments"],
  watch: ["local-only", "no-errors", "no-fragment-after-load"],
  personas: {
    nina: { name: "Maya", role: "raiser", wallet: { kind: "dev", account: 1 } },
    bea: { name: "Bea", role: "shaker", wallet: { kind: "none" } },
    gina: { name: "Aiko", role: "giver", wallet: { kind: "dev", account: 4 } },
  },
  steps: [
    {
      who: "nina",
      do: "raise",
      title: PIANO,
      details: "It plays, but wants tuning. The reward is for the one who takes it away.",
      titleRu: "Кто заберёт старое пианино даром?",
      detailsRu: "Играет, но просит настройки. Награда тому, кто вывезет.",
      reward: "50",
      visibility: "public",
      as: "piano",
      expect: [{ see: "raise.listed", attr: { "data-value": "listed" } }],
    },
    { who: "bea", do: "find", hand: "piano" },
    { who: "bea", do: "comment", hand: "piano", words: QUESTION, wordsRu: "На каком этаже? Лифт есть?" },
    { who: "nina", do: "read-comments", hand: "piano", caption: "Maya sees the question on her own page of the hand", captionRu: "Майя видит вопрос на своей странице этой руки", expect: [{ see: "hand.comments", text: QUESTION }] },
    { who: "nina", do: "comment", hand: "piano", words: ANSWER, wordsRu: "Второй этаж, лифта нет. Заносили вчетвером." },
    { who: "gina", do: "find", hand: "piano", expect: [{ see: "hand.comments", text: ANSWER }] },
    { who: "gina", do: "give", words: "We are a music school with a van and five strong parents. Saturday?", wordsRu: "Мы музыкальная школа, есть фургон и пятеро крепких родителей. В субботу?", payee: "wallet" },
    { who: "nina", do: "thank", hand: "piano" },
    { who: "bea", do: "goto", path: "/hands", caption: "On the page of open hands it now stands among the thanked ones", captionRu: "На странице открытых рук она теперь среди тех, за которые поблагодарили", expect: [{ see: "hands.thanked", text: PIANO }] },
  ],
  checks: [{ hand: "piano", state: "thanked" }, { received: "gina", amount: "50" }],
});
