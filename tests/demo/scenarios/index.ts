/** The catalogue: every scenario the engine knows, in the order the catalogue lists them. */
import { variantOf, type Scenario } from "../engine/scenario";
import firstLoop from "./first-loop";
import firstThanks from "./first-thanks";
import life from "./life";
import relayDown from "./relay-down";
import { care, entropySigner, exitWithoutSite, lostAndFound, notSetUp, offline, proofAndCheck, rebuild, reloadForgets, resigned, routeFull, withdraw } from "./more";
import { appShake, blockedPayee, branching, hiring, publicPages, zeroReward } from "./simple";
import { longChain } from "./long-chain";
import { privyEmail } from "./privy";
import expired from "./expired";
import guardedHand from "./guarded";
import guardedRevision from "./guarded-revision";
import modPitch from "./mod-pitch";
import { withRussian } from "./ru";

/** The same story with the giver on an injected EIP-6963 wallet (the kind used on a fork or a branch site). */
const injectedGiver: Scenario = variantOf(firstThanks, {
  id: "first-thanks-injected-giver",
  title: "The same loop, the giver on an injected EIP-6963 wallet",
  targets: ["stand", "fork"],
  story: "As first-thanks, but Gina's wallet is announced to the page through EIP-6963 and signs in the test process, as on a fork or a branch site.",
  titleRu: "Тот же круг, у помощника внедрённый кошелёк EIP-6963",
  storyRu: "Как first-thanks, но кошелёк Гины объявлен странице через EIP-6963 и подписывает в процессе теста, как на форке или сайте ветки.",
  tags: ["core-loop", "wallet-kind"],
  personas: { gina: { name: "Gina", role: "giver", wallet: { kind: "injected", account: 7 } } },
});

export const SCENARIOS: Scenario[] = [firstLoop, life, firstThanks, injectedGiver, expired, longChain(3, "hidden"), longChain(2, "public"), relayDown, zeroReward, branching, hiring, appShake, blockedPayee,
  withdraw, care, resigned, notSetUp, entropySigner, rebuild, reloadForgets, offline, proofAndCheck, routeFull, lostAndFound, exitWithoutSite, publicPages, privyEmail, guardedHand, guardedRevision, modPitch].map(withRussian);
