/**
 * The test ids of /raise/guarded, named as src/testids.ts names its own (`<screen>-<element>`).
 * The integrator moves them into the app's TID table as its `raiseGuarded` group.
 */
export const RGTID = {
  nav: "raise-guarded-nav",
  question: "raise-guarded-question",
  fact: "raise-guarded-fact", // one hidden fact; data-index
  factKind: "raise-guarded-fact-kind", // a kind's chip; data-value: the mod's template
  factValue: "raise-guarded-fact-value",
  factAdd: "raise-guarded-fact-add",
  factRemove: "raise-guarded-fact-remove",
  item: "raise-guarded-item", // what the mod also checks; data-value: the template, aria-pressed
  reward: "raise-guarded-reward", // a reward's chip; data-value
  days: "raise-guarded-days", // a term's chip; data-value: days
  auto: "raise-guarded-auto", // data-value: on | off
  swipe: "raise-guarded-swipe",
  busy: "raise-guarded-busy",
  steps: "raise-guarded-steps", // data-step: connect | mod | send | rule
  error: "raise-guarded-error", // data-value: the sentence's catalogue id
  up: "raise-guarded-up", // data-hand, data-rule: taken | not-taken
  live: "raise-guarded-live", // the helpers' link
  page: "raise-guarded-page", // the raiser's page, R after #
  ruleAgain: "raise-guarded-rule-again",
} as const;
