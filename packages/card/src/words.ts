/**
 * Every word the link's preview says, in English and Russian: the card's lines and the title and
 * description a messenger sets beside it. The sentences are the receiver's card's own
 * (apps/web/src/ui/words.ts, `hand` and `route`), so a person meets the same words in the chat
 * and on the page; `apps/web/tests/card-words.test.ts` fails when the two drift apart.
 *
 * Dates are written in UTC: a preview robot has no time zone of its reader, and a day written in
 * UTC is the same for every robot that fetches it. Russian speaks as «вы».
 */

export type Lang = "en" | "ru";

/** Every language the preview speaks. */
export const LANGS: readonly Lang[] = ["en", "ru"];

const LOCALE: Record<Lang, string> = { en: "en-GB", ru: "ru-RU" };

const ruCount = new Intl.PluralRules("ru-RU");

/** "20 Dec" / "20 дек", in UTC; `timestamp` is in seconds. A date is never cut from its month. */
export function day(timestamp: number, lang: Lang): string {
  return new Intl.DateTimeFormat(LOCALE[lang], { day: "numeric", month: "short", timeZone: "UTC" })
    .format(new Date(timestamp * 1000))
    .replace(/\.$/, "")
    .replace(" ", " ");
}

/** A token amount with every digit it has: 40000000 at 6 decimals is "40". */
export function unitsText(amount: bigint, decimals: number): string {
  const text = amount.toString().padStart(decimals + 1, "0");
  const whole = text.slice(0, text.length - decimals);
  const fraction = decimals > 0 ? text.slice(-decimals).replace(/0+$/, "") : "";
  return fraction ? `${whole}.${fraction}` : whole;
}

/** A token the app lists: what it is called and whether it is a dollar, by the configuration's word. */
export interface TokenFacts {
  symbol: string;
  decimals: number;
  dollar: boolean;
}

/**
 * The token kinds of the app's configuration that are dollars: the preview writes "$" only for
 * these, and only by this word of the configuration (VIEW_TOKENS on the view server, the app's own
 * configuration on the raise screen).
 */
export const DOLLAR_KINDS: readonly string[] = ["usd", "usdc", "blacklist"];

/**
 * The reward as people read it, in a token the app lists. A dollar token reads "$40" or "$0.80"
 * ("$0,80" in Russian), cents cut and never rounded up, as the app writes money (`money` in
 * apps/web/src/ui/format.ts); any other listed token reads "40 WETH". Whether a token is a dollar
 * is the configuration's word, never the token's own `symbol()`: a token anyone deploys can call
 * itself "USDC".
 */
export function amountText(amount: bigint, token: TokenFacts, lang: Lang): string {
  if (!token.dollar) {
    const [whole, fraction] = unitsText(amount, token.decimals).split(".");
    const grouped = new Intl.NumberFormat(LOCALE[lang], { maximumFractionDigits: 0 }).format(BigInt(whole!));
    const point = lang === "ru" ? "," : ".";
    return `${grouped}${fraction ? point + fraction : ""} ${token.symbol}`;
  }
  const unit = 10n ** BigInt(token.decimals);
  const centsTotal = (amount * 100n) / unit;
  if (centsTotal === 0n) return lang === "ru" ? "меньше $0,01" : "under $0.01";
  const whole = new Intl.NumberFormat(LOCALE[lang], { maximumFractionDigits: 0 }).format(centsTotal / 100n);
  const cents = Number(centsTotal % 100n);
  if (cents === 0) return `$${whole}`;
  return `$${whole}${lang === "ru" ? "," : "."}${String(cents).padStart(2, "0")}`;
}

/** A Hand's state by the chain's clock. */
export type CardState = "open" | "expired" | "thanked" | "refunded";

/** What the preview says about one Hand's terms. */
export interface Terms {
  state: CardState;
  /** The reward in a listed token, already written; undefined for a Hand with no reward. */
  amount?: string;
  /** A reward in a token the app does not list: no amount is written, and no "$". */
  unknownToken?: boolean;
  /** The expiry, or the closing time of a closed Hand: a block's timestamp, in seconds. */
  date: number;
}

/** One line of the card in three parts; the amount, when there is one, stands on amber. */
export interface Line {
  before: string;
  amount?: string;
  after: string;
}

export interface CardWords {
  /** Over the raiser's words: whose they are (the receiver's card's `hand.intro`). */
  intro: string;
  /** A Hand whose words the address does not carry (`hand.bare`). */
  bare: string;
  /** An address that says nothing about any Hand. */
  genericLine: string;
  /** The site's own card (its start page and every page that is not a Hand's): the landing's own words. */
  site: { heading: string; line: string; about: string };
  /** At the foot of an open Hand's card: the question the Hand's page asks, with both of its answers in it, since in a chat the picture stands alone. Words, not a button: a picture cannot be pressed, and the whole preview opens the link. */
  invite: string;
  /** Beside the amount of an open Hand: whose it becomes and when (the card's `hand.raiser.ifHelp`). A reward is paid by the raiser's thanks alone, so the amount never stands without it. */
  ifHelp: string;
  /**
   * The one button under the card in a Farcaster cast (the `fc:miniapp` embed): it opens the link
   * inside the client. On a Hand it answers the question on the picture above it, in the words of the
   * page's two buttons. At most 32 characters, as the embed allows.
   */
  open: { hand: string; site: string };
  /** The whole reward (`route.reward`), the amount on amber. */
  reward(amount: string): Line;
  /** How many times the Hand was passed on (`route.shaken`): a pass is counted, not a person. */
  shaken(n: number): string;
  noReward: string;
  unknownToken: string;
  openUntil(date: string): string;
  wasOpenUntil(date: string): string;
  expired: string;
  thanked(date: string): string;
  refunded(date: string): string;
  closed(date: string): string;
  /** The raiser's details after the terms in a messenger's description; `words` is already one isolated line. */
  quoted(words: string): string;
  /** The raiser's title in the image's alt text. */
  quote(words: string): string;
  siteName: string;
}

export const WORDS: Record<Lang, CardWords> = {
  en: {
    intro: "Someone raised a hand:",
    bare: "Someone raised a hand.",
    genericLine: "Open to see.",
    site: {
      heading: "Raise a hand.",
      line: "Your people take it from there.",
      about: "Ask for what you need and put a reward on it. Whoever passes the link on can keep a share, and the one who helps gets the rest.",
    },
    invite: "Can you help? Or someone you know?",
    ifHelp: "Whoever helps and is thanked",
    open: { hand: "Someone I know, or me", site: "Raise a hand" },
    reward: (amount) => ({ before: "Reward ", amount, after: "" }),
    shaken: (n) => (n === 1 ? "Someone passed it on" : `Passed on ${n} times`),
    noReward: "No reward: a thank-you only",
    unknownToken: "A reward in a token aHand does not list",
    openUntil: (date) => `open until ${date}`,
    wasOpenUntil: (date) => `was open until ${date}`,
    expired: "Time's up.",
    thanked: (date) => `Thanked on ${date}.`,
    refunded: (date) => `The reward went back on ${date}.`,
    closed: (date) => `This hand closed on ${date}.`,
    quoted: (words) => `The raiser wrote: “${words}”`,
    quote: (words) => `“${words}”`,
    siteName: "aHand",
  },
  ru: {
    intro: "Кто-то поднял руку:",
    bare: "Кто-то поднял руку.",
    genericLine: "Откройте и посмотрите.",
    site: {
      heading: "Поднимите руку.",
      line: "Дальше — ваши люди.",
      about: "Попросите о том, что нужно, и предложите награду. Кто передаст ссылку, может взять долю, остальное получит тот, кто поможет.",
    },
    invite: "Можете помочь? Или кто-то из знакомых?",
    ifHelp: "Кто поможет и кого поблагодарят",
    open: { hand: "Кто-то из знакомых или я", site: "Поднять руку" },
    reward: (amount) => ({ before: "Награда ", amount, after: "" }),
    shaken: (n) => (n === 1 ? "Кто-то передал дальше" : `Передано дальше ${n} ${ruCount.select(n) === "few" ? "раза" : "раз"}`),
    noReward: "Без награды: только спасибо",
    unknownToken: "Награда в токене, которого aHand не знает",
    openUntil: (date) => `рука открыта до ${date}`,
    wasOpenUntil: (date) => `рука была открыта до ${date}`,
    expired: "Срок вышел.",
    thanked: (date) => `Спасибо сказано ${date}.`,
    refunded: (date) => `Награда вернулась ${date}.`,
    closed: (date) => `Рука закрылась ${date}.`,
    quoted: (words) => `Слова поднявшего руку: «${words}»`,
    quote: (words) => `«${words}»`,
    siteName: "aHand",
  },
};

/**
 * The terms in the receiver's card's order: the whole reward, then until when, in one quiet line
 * ("Reward $40 · open until 20 Dec"). The date stands without how far off it is: a preview is
 * fetched once and then kept in the chat, so "in 5 days" would go on saying five days after they
 * passed, while the date stays true. A closed Hand's line has no date: its last line says it.
 */
export function termsLine({ state, amount, unknownToken, date }: Terms, lang: Lang): Line {
  const w = WORDS[lang];
  const d = day(date, lang);
  const when = state === "open" ? w.openUntil(d) : state === "expired" ? w.wasOpenUntil(d) : undefined;
  const tail = when ? ` · ${when}` : "";
  if (amount) {
    const reward = w.reward(amount);
    return { ...reward, after: `${reward.after}${tail}` };
  }
  return { before: `${unknownToken ? w.unknownToken : w.noReward}${tail}`, after: "" };
}

/**
 * What the Hand pays, as the card draws it at the reader's place. On an open Hand the amount
 * stands on amber with its condition after it ("$40 · Whoever helps and is thanked"), as on the
 * receiver's card: thanking is the raiser's own choice, so an amount alone would read as a promise.
 * On a Hand that is over the amount is only named ("Reward $40").
 */
export function rewardLine({ state, amount, unknownToken }: Terms, lang: Lang): Line {
  const w = WORDS[lang];
  if (!amount) return { before: unknownToken ? w.unknownToken : w.noReward, after: "" };
  if (state === "open") return { before: "", amount, after: w.ifHelp };
  const reward = w.reward(amount);
  return { before: reward.before.trim(), amount, after: reward.after.trim() };
}

export function whenText({ state, date }: Terms, lang: Lang): string | undefined {
  const w = WORDS[lang];
  const d = day(date, lang);
  return state === "open" ? w.openUntil(d) : state === "expired" ? w.wasOpenUntil(d) : undefined;
}

/** What a Hand that is over came to, as the receiver's card's last line says it; undefined while it is open. */
export function endLine({ state, amount, unknownToken, date }: Terms, lang: Lang): string | undefined {
  const w = WORDS[lang];
  const d = day(date, lang);
  switch (state) {
    case "open":
      return undefined;
    case "expired":
      return w.expired;
    case "thanked":
      return w.thanked(d);
    case "refunded":
      return amount || unknownToken ? w.refunded(d) : w.closed(d);
  }
}

/** A line as plain text. */
export function lineText(line: Line): string {
  return `${line.before}${line.amount ?? ""}${line.after}`;
}
