import type en from "./en";

// The /handy screen's words in Russian: the same keys as en.ts, checked by the type.
const ru: Record<keyof typeof en, string> = {
  "handy.lede": "Спросите Handy, что такое aHand, как он устроен и почему так.",
  "handy.none": "Handy на этом сайте нет.",
};

export default ru;
