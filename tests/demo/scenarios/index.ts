/** The catalogue: every scenario the engine knows, in the order the catalogue lists them. */
import { variantOf, type Scenario } from "../engine/scenario";
import firstLoop from "./first-loop";
import firstThanks from "./first-thanks";
import life from "./life";
import relayDown from "./relay-down";
import { care, entropySigner, exitWithoutSite, lostAndFound, notSetUp, offline, proofAndCheck, rebuild, reloadForgets, resigned, routeFull, withdraw } from "./more";
import { appShake, blockedPayee, branching, hiring, publicPages, zeroReward } from "./simple";
import { fundAfterThank, helperDowns, raiserDowns, raiserRecordsThank, shakerRecords, signedReply, tipBeforeThank } from "./signals";
import { longChain } from "./long-chain";
import { privyEmail } from "./privy";
import { miniapp } from "./miniapp";
import { freeHand, notifications, openHands } from "./services";
import expired from "./expired";
import { withRussian } from "./ru";

/** The same story with the giver on an injected EIP-6963 wallet (the kind used on a fork or a branch site). */
const injectedGiver: Scenario = variantOf(firstThanks, {
  id: "first-thanks-injected-giver",
  title: "The same loop, the giver on an injected EIP-6963 wallet",
  targets: ["stand", "fork"],
  story: "As first-thanks, but Aiko's wallet is announced to the page through EIP-6963 and signs in the test process, as on a fork or a branch site.",
  titleRu: "Тот же круг, у помощника внедрённый кошелёк EIP-6963",
  storyRu: "Как first-thanks, но кошелёк Айко объявлен странице через EIP-6963 и подписывает в процессе теста, как на форке или сайте ветки.",
  tags: ["core-loop", "wallet-kind"],
  personas: { gina: { name: "Aiko", role: "giver", wallet: { kind: "injected", account: 7 } } },
});

/**
 * The same loop with real ways in: nobody has a crypto app, and each person logs in with their
 * email in Privy's window, as on the site. Privy answers only the origins its dashboard allows, so
 * this runs on a fork brought up with Privy (bun run show first-thanks-email does that), with
 * Privy's test accounts 1 to 3 (tests/demo/engine/privy.ts).
 */
const emailLogin: Scenario = variantOf(firstThanks, {
  id: "first-thanks-email",
  title: "The same loop, everyone logged in by email",
  titleRu: "Тот же круг, все входят по почте",
  story:
    "As first-thanks, but nobody has a crypto app: Maya, Alex and Aiko each log in with their email in Privy's window, and Privy keeps a wallet for each. Maya logs in before she raises, Alex when he presses Me to take his margin, Aiko when she presses Me to be thanked.",
  storyRu:
    "Как first-thanks, но криптоприложения ни у кого нет: Майя, Алекс и Айко входят по почте в окне Privy, и Privy хранит кошелёк для каждого. Майя входит перед тем, как поднять руку, Алекс — когда жмёт «Меня», чтобы получить свою долю, Айко — когда жмёт «Меня», чтобы её поблагодарили.",
  targets: ["fork"],
  tags: ["core-loop", "privy", "email"],
  covers: [...firstThanks.covers, "uc:smart-wallets"],
  personas: {
    nina: { name: "Maya", role: "raiser", wallet: { kind: "privy-test", account: 2 } },
    alex: { name: "Alex", role: "shaker", wallet: { kind: "privy-test", account: 3 } },
    gina: { name: "Aiko", role: "giver", wallet: { kind: "privy-test", account: 1 } },
  },
  steps: [
    firstThanks.steps[0]!,
    { who: "nina", do: "connect", caption: "Maya logs in with her email: Privy keeps a wallet for her", captionRu: "Майя входит по почте: кошелёк для неё хранит Privy" },
    ...firstThanks.steps.slice(1),
  ],
});

export const SCENARIOS: Scenario[] = [firstLoop, life, firstThanks, injectedGiver, emailLogin, miniapp, freeHand, notifications, openHands, expired, longChain(3, "hidden"), longChain(2, "public"), relayDown, zeroReward, branching, hiring, appShake, blockedPayee,
  withdraw, care, resigned, notSetUp, entropySigner, rebuild, reloadForgets, offline, proofAndCheck, routeFull, lostAndFound, exitWithoutSite, publicPages, privyEmail,
  fundAfterThank, shakerRecords, raiserRecordsThank, tipBeforeThank, signedReply, helperDowns, raiserDowns].map(withRussian);
