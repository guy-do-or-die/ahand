/**
 * Scenarios made of the verbs life uses, one use case each, so each can be shown and failed on
 * its own.
 */
import { defineScenario } from "../engine/scenario";

const nina = { name: "Maya", role: "raiser", wallet: { kind: "dev", account: 1 } } as const;
const gina = { name: "Aiko", role: "giver", wallet: { kind: "dev", account: 4 } } as const;
const walletless = (name: string) => ({ name, role: "shaker", wallet: { kind: "none" } }) as const;

export const zeroReward = defineScenario({
  id: "zero-reward",
  title: "A thank-you only: no reward, shaken, answered, thanked; nothing is paid",
  story: "Maya asks for a book tip with no reward: one transaction, no approve. Alex shakes it on (there is no margin to take), Aiko answers, and Maya's thank records the answer and pays nothing.",
  covers: ["uc:zero-reward", "flow:raise", "flow:thank"],
  targets: ["stand", "fork", "site"],
  tags: ["zero-reward"],
  personas: { nina, alex: walletless("Alex"), gina },
  steps: [
    { who: "nina", do: "raise", title: "A good novel about how a commune might work?", reward: { custom: "0" }, as: "book", expect: [{ assert: "raise-sent-one-transaction" }, { hand: "book", reward: "0" }] },
    { who: "alex", do: "open", link: "book", expect: [{ see: "hand.card", says: "kit.hand.noReward" }] },
    { who: "alex", do: "shake", as: "book-via-alex", form: [{ see: "shake.noReward" }, { see: "shake.slider", count: 0 }] },
    { who: "gina", do: "open", link: "book-via-alex" },
    { who: "gina", do: "give", words: "Read 'The Dispossessed'; it is about exactly this.", payee: "wallet" },
    {
      who: "nina",
      do: "thank",
      hand: "book",
      form: [{ see: "thank.noReward" }],
      expect: [
        { assert: "receipt-events-are-chain" },
        { see: "thank.payout", count: 0 },
        { see: "thank.noMoney" },
        { tx: { events: ["Thanked", "Shaken", "Given"], payouts: [] } },
        { balance: "@gina", change: "0" },
      ],
    },
  ],
  checks: [{ hand: "book", state: "thanked" }, { received: "gina", amount: "0" }],
});

export const branching = defineScenario({
  id: "branching",
  title: "Two shakers shake the same link, two givers answer, one is thanked",
  story:
    "Maya sends her link to Alex and to Bea. Each shakes it on: Alex for nothing, Bea with a 5% margin. Aiko answers through Alex's branch, Hana through Bea's. Maya sees two answers and thanks Aiko's: Aiko gets everything, Bea's branch nothing, and the Hand is closed for Hana's answer.",
  covers: ["uc:one-give", "uc:branching", "flow:my-hands"],
  targets: ["stand", "fork", "site"],
  tags: ["branching", "one-give"],
  personas: { nina, alex: walletless("Alex"), bea: walletless("Bea"), gina, hana: { name: "Hana", role: "giver", wallet: { kind: "none" } } },
  steps: [
    { who: "nina", do: "raise", title: "Who can fix a fridge that hums all night?", reward: "20", as: "fridge" },
    { who: "alex", do: "open", link: "fridge" },
    { who: "alex", do: "shake", as: "via-alex" },
    { who: "bea", do: "open", link: "fridge", caption: "Bea opens the same link Maya sent her" },
    { who: "bea", do: "shake", marginBps: 500, payee: { fresh: "bea-margin" }, as: "via-bea" },
    { who: "gina", do: "open", link: "via-alex", expect: [{ see: "hand.route", attr: { "data-value": "2" } }] },
    { who: "gina", do: "give", words: "I repair fridges; it is the fan. Tomorrow at nine?", payee: "wallet", as: "gina-give" },
    { who: "hana", do: "open", link: "via-bea", expect: [{ see: "hand.route", attr: { "data-value": "2" } }] },
    { who: "hana", do: "give", words: "Try levelling it first; mine stopped humming.", payee: { fresh: "hana-pay" }, as: "hana-give" },
    {
      who: "nina",
      do: "read-answers",
      hand: "fridge",
      words: "I repair fridges",
      caption: "Maya sees both answers on My hands",
      expect: [{ see: "my.answer", count: 2 }, { give: "gina-give", core: "accepted" }, { give: "hana-give", core: "accepted", claimBps: 9500 }],
    },
    {
      who: "nina",
      do: "thank",
      hand: "fridge",
      caption: "Maya thanks Aiko's answer: one Give per Hand",
      expect: [
        { tx: { payouts: [{ kind: "paid", payee: "@gina", amount: "20" }] } },
        { hand: "fridge", state: "thanked", givenBy: "gina-give" },
        { balance: "@bea-margin", is: "0" },
        { balance: "@hana-pay", is: "0" },
      ],
    },
  ],
  checks: [{ hand: "fridge", state: "thanked" }, { received: "gina", amount: "20" }],
});

export const hiring = defineScenario({
  id: "hiring",
  title: "A referral chain for a job: three shakers take margins",
  story:
    "Maya looks for a senior engineer with 50 test dollars. Alex and Bea each take a 5% margin as they shake it on, Cem takes 10%; Aiko knows the candidate and puts Maya in touch with her in the app's chat. Maya's thank pays all four in one transaction: 2.5, 2.5, 5 and 40.",
  covers: ["uc:hiring", "uc:long-route"],
  targets: ["stand", "fork", "site"],
  tags: ["margins", "route-length"],
  personas: { nina, alex: { name: "Alex", role: "shaker", wallet: { kind: "dev", account: 2 } }, bea: { name: "Bea", role: "shaker", wallet: { kind: "dev", account: 3 } }, cem: { name: "Cem", role: "shaker", wallet: { kind: "dev", account: 5 } }, gina },
  steps: [
    { who: "nina", do: "raise", title: "Who knows a senior Rust engineer open to a move to Tbilisi?", titleRu: "Кто знает старшего Rust-инженера, готового переехать в Тбилиси?", reward: "50", as: "job" },
    { who: "alex", do: "open", link: "job", from: "nina", caption: "Maya sends Alex the link in a messenger, and he opens it", captionRu: "Майя отправляет Алексу ссылку в мессенджере, он её открывает" },
    { who: "alex", do: "shake", marginBps: 500, payee: "wallet", as: "job-1" },
    { who: "bea", do: "open", link: "job-1", from: "alex", caption: "Alex sends the link on to Bea", captionRu: "Алекс пересылает ссылку Беа" },
    { who: "bea", do: "shake", marginBps: 500, payee: "wallet", as: "job-2" },
    { who: "cem", do: "open", link: "job-2", from: "bea", caption: "Bea sends the link on to Cem", captionRu: "Беа пересылает ссылку Джему" },
    { who: "cem", do: "shake", marginBps: 1000, payee: "wallet", as: "job-3" },
    { who: "gina", do: "open", link: "job-3", from: "cem", caption: "Cem sends the link on to Aiko: four hands on the route", captionRu: "Джем пересылает ссылку Айко: на пути четыре руки", expect: [{ see: "hand.route", attr: { "data-value": "4" } }] },
    {
      who: "gina",
      do: "give",
      words: "My former colleague fits; she is looking. I'll introduce you.",
      wordsRu: "Подходит моя бывшая коллега, она как раз ищет работу. Познакомлю вас.",
      payee: "wallet",
      as: "job-give",
      expect: [
        { give: "job-give", core: "accepted", payee: "@gina", claimBps: 8000 },
        { route: "job-give", is: [{ payee: "@alex", marginBps: 500 }, { payee: "@bea", marginBps: 500 }, { payee: "@cem", marginBps: 1000 }] },
      ],
    },
    { who: "nina", do: "read-answers", hand: "job" },
    { who: "nina", do: "reply", words: "Thank you! Could you introduce us? My email is maya@example.com.", wordsRu: "Спасибо! Познакомите нас? Моя почта: maya@example.com." },
    {
      who: "gina",
      do: "write",
      words: "Done: I wrote to her. She is anna@example.com and will write to you today.",
      wordsRu: "Готово, я ей написала. Её почта anna@example.com, она напишет вам сегодня.",
      expect: [{ assert: "giver-reached-raiser", on: "nina", arg: "Done: I wrote to her. She is anna@example.com and will write to you today." }],
    },
    {
      who: "nina",
      do: "thank",
      hand: "job",
      expect: [
        { assert: "receipt-is-prediction" },
        {
          tx: {
            payouts: [
              { kind: "paid", payee: "@alex", amount: "2.5" },
              { kind: "paid", payee: "@bea", amount: "2.5" },
              { kind: "paid", payee: "@cem", amount: "5" },
              { kind: "paid", payee: "@gina", amount: "40" },
            ],
          },
        },
      ],
    },
  ],
  checks: [{ hand: "job", state: "thanked" }, { received: "@alex", amount: "2.5" }, { received: "@bea", amount: "2.5" }, { received: "@cem", amount: "5" }, { received: "gina", amount: "40" }],
});

export const appShake = defineScenario({
  id: "app-shake-margin",
  title: "An app shaker shakes the link on with a disclosed 3% margin",
  story: "A board app, Boardly, is a shaker like any person: it shakes Maya's link on with a 3% margin, which the next person sees on the route. Aiko answers; the thank pays Boardly 0.6 and Aiko 19.4.",
  covers: ["uc:app-shaker"],
  targets: ["stand", "fork", "site"],
  tags: ["margins", "app"],
  personas: { nina, board: { name: "Boardly", role: "shaker", wallet: { kind: "none" } }, gina },
  steps: [
    { who: "nina", do: "raise", title: "Who can walk my dog on weekday mornings?", titleRu: "Кто может гулять с моей собакой по утрам в будни?", reward: "20", as: "dog" },
    { who: "board", do: "open", link: "dog" },
    { who: "board", do: "shake", marginBps: 300, payee: { fresh: "board-margin" }, as: "dog-via-board" },
    { who: "gina", do: "open", link: "dog-via-board", expect: [{ route: "dog-via-board", is: [{ payee: "@board-margin", marginBps: 300 }] }] },
    { who: "gina", do: "give", words: "I live next door and walk mine at eight.", wordsRu: "Я живу по соседству и гуляю со своей в восемь.", payee: "wallet" },
    { who: "nina", do: "thank", hand: "dog", expect: [{ tx: { payouts: [{ kind: "paid", payee: "@board-margin", amount: "0.6" }, { kind: "paid", payee: "@gina", amount: "19.4" }] } }] },
  ],
  checks: [{ hand: "dog", state: "thanked" }, { received: "@board-margin", amount: "0.6" }, { received: "gina", amount: "19.4" }],
});

export const blockedPayee = defineScenario({
  id: "blocked-payee-waits",
  title: "A blocked payee's margin waits in Core; a stranger delivers it once unblocked",
  story:
    "A Hand in the test token that can block addresses. Alex takes a 10% margin for an address the token blocks before the thank. The thank does not fail: Alex's 2 wait in Core and Aiko is paid. When the token unblocks the address, Dora, a stranger, delivers what waits, and it lands at Alex's address, never anywhere else.",
  covers: ["uc:blocking-token", "uc:permissionless", "flow:waiting"],
  targets: ["stand"],
  tags: ["blocked-payee", "pending", "permissionless"],
  personas: { nina, alex: walletless("Alex"), gina, dora: { name: "Dora", role: "visitor", wallet: { kind: "dev", account: 3 } } },
  steps: [
    { who: "nina", do: "raise-sdk", token: "blacklist", reward: "20", title: "Who can find me a used cargo bike?", as: "bike" },
    { who: "alex", do: "open", link: "bike" },
    { who: "alex", do: "shake", marginBps: 1000, payee: { fresh: "alex-margin" }, as: "bike-via-alex" },
    { who: "gina", do: "open", link: "bike-via-alex" },
    { who: "gina", do: "give", words: "My neighbour sells one, nearly new.", payee: "wallet", as: "bike-give" },
    { do: "block", address: "@alex-margin", blocked: true },
    {
      who: "nina",
      do: "thank",
      link: "bike-give",
      expect: [
        { see: "thank.payout", says: "thank.waiting", count: 1 },
        { tx: { payouts: [{ kind: "waiting", payee: "@alex-margin", amount: "2" }, { kind: "paid", payee: "@gina", amount: "18" }] } },
        { pending: "@alex-margin", token: "blacklist", is: "2" },
      ],
    },
    { do: "block", address: "@alex-margin", blocked: false },
    {
      who: "dora",
      do: "withdraw-to-payee",
      for: "@alex-margin",
      token: "blacklist",
      form: [{ see: "waiting.withdraw", count: 0 }],
      expect: [{ pending: "@alex-margin", token: "blacklist", is: "0" }, { balance: "@alex-margin", token: "blacklist", is: "2" }, { withdrawn: "@alex-margin", token: "blacklist", count: 1 }],
    },
  ],
  checks: [{ hand: "bike", state: "thanked" }, { received: "@alex-margin", amount: "2", token: "blacklist" }, { received: "gina", amount: "18", token: "blacklist" }],
});

export const publicPages = defineScenario({
  id: "public-pages",
  title: "A visitor with no wallet reads the contract page and a Hand's passport",
  story: "Sam has no wallet and no link. He opens the page about the contract, which names the Core this site trusts, and the passport of the first Hand on this network, which checks itself against Core. Then the page about going on without this site, which gives the whole app as one file to keep. Nothing is sent, so this runs on any target, a branch site included, with no test money.",
  covers: ["flow:proof", "flow:about-pages"],
  targets: ["stand", "fork", "site"],
  tags: ["read-only", "evidence"],
  personas: { sam: { name: "Sam", role: "visitor", wallet: { kind: "none" } } },
  steps: [
    { who: "sam", do: "goto", path: "/core", caption: "Sam opens the page about the contract", expect: [{ see: "core.address", text: "$core" }, { see: "core.absent", count: 0 }] },
    { who: "sam", do: "goto", path: "/1/proof", caption: "Sam opens the passport of Hand 1", expect: [{ see: "proof.tally", attr: { "data-done": "true" } }] },
    { who: "sam", do: "goto", path: "/without-us", caption: "Sam opens the page about going on without this site", expect: [{ see: "about.getApp" }] },
  ],
  opensHand1: true,
  checks: [],
});
