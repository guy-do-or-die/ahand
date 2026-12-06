/**
 * The show's language (DEMO_LANG=ru): every persona's browser opens the app in Russian (its
 * locale, which the app follows: i18n/catalogue.ts deviceLang), the checks read the app's Russian
 * dictionaries (words.ts), and the captions, names and the director's own words are Russian. A
 * step's own caption is English; `captionRu` gives its Russian, else the verb's Russian caption
 * stands in for it.
 */
import type { Action, Scenario, Step } from "./scenario";

export type Lang = "en" | "ru";

export const LANG: Lang = process.env.DEMO_LANG === "ru" ? "ru" : "en";

/** The browser locale that makes the app open in LANG. */
export const LOCALE = LANG === "ru" ? "ru-RU" : "en-US";

const NAMES: Record<string, string> = {
  Nina: "Нина", Alex: "Алекс", Gina: "Гина", Vic: "Вик", Bea: "Беа", Bob: "Боб", Cem: "Джем", Dana: "Дана", Emil: "Эмиль",
  Fay: "Фэй", Gus: "Гас", Hana: "Хана", Alice: "Алиса", Board: "Доска", Finder: "Нашедший", Max: "Макс", Sam: "Сэм", Dora: "Дора", Fred: "Фред", Boardly: "Boardly", "Nina's phone": "Телефон Нины", Anya: "Аня", Maya: "Майя", "Tomás": "Томаш", Priya: "Прия", Rick: "Рик",
};

/** A persona's name in the show's language. */
export function nameIn(name: string, lang: Lang = LANG): string {
  return lang === "ru" ? (NAMES[name] ?? name) : name;
}

const ROLES: Record<string, string> = { raiser: "поднявший руку", shaker: "держатель", giver: "помощник", visitor: "гость" };

/** A persona's role in the show's language. */
export function roleIn(role: string, lang: Lang = LANG): string {
  return lang === "ru" ? (ROLES[role] ?? role) : role;
}

/** The director's own words. */
export const DIRECTOR_WORDS = {
  en: { checks: "Checks on the chain", done: "✓ everything above is on the chain", paused: "paused", playing: "playing", finished: "finished", pause: "Pause", step: "Step", play: "Play" },
  ru: { checks: "Проверки в сети", done: "✓ всё это записано в сети", paused: "пауза", playing: "идёт", finished: "конец", pause: "Пауза", step: "Шаг", play: "Дальше" },
}[LANG];

/** The scenario's title and story in the show's language. */
export function titleOf(s: Scenario): { title: string; story: string } {
  return LANG === "ru" ? { title: s.titleRu ?? s.title, story: s.storyRu ?? s.story } : { title: s.title, story: s.story };
}

/** The card before a recorded show's phones, in the show's language: a short title and its pitch. */
export function cardOf(s: Scenario): { title: string; pitch: string } {
  if (LANG === "ru") return { title: s.headlineRu ?? s.titleRu ?? s.headline ?? s.title, pitch: s.pitchRu ?? "" };
  return { title: s.headline ?? s.title, pitch: s.pitch ?? "" };
}

/** A step's caption in the show's language. */
export function captionIn(step: Step, name: string | undefined, english: (action: Action, name: string | undefined) => string): string {
  if (LANG === "en") return step.caption ?? english(step, name);
  return step.captionRu ?? captionRu(step, name === undefined ? undefined : nameIn(name));
}

const ru = (dollars: string) => `${dollars} тест. долл.`;

export function captionRu(action: Action, name: string | undefined): string {
  switch (action.do) {
    case "raise":
      return `${name} поднимает руку: «${action.titleRu ?? action.title}», ${ru(typeof action.reward === "string" ? action.reward : action.reward.custom)}`;
    case "raise-sdk":
      return `${name} поднимает руку через SDK: «${action.title}», ${ru(action.reward)}`;
    case "open":
      return `${name} открывает ссылку`;
    case "shake":
      return action.marginBps ? `${name} передаёт дальше и оставляет себе ${action.marginBps / 100}%` : `${name} передаёт дальше и ничего себе не оставляет`;
    case "give":
      return `${name} может помочь и отвечает`;
    case "read-answers":
      return `${name} открывает «Мои руки» на том же устройстве и читает ответ`;
    case "reply":
      return `${name} отвечает: «${action.words}»`;
    case "thank":
      return `${name} благодарит за ответ: одна транзакция платит всем`;
    case "refund":
      return `${name} возвращает награду поднявшему руку`;
    case "withdraw-to-payee":
      return `${name}, посторонний человек, доставляет деньги, которые ждут ${action.for.replace(/^@/, "")}`;
    case "look":
      return `${name} смотрит`;
    case "review-thank":
      return `${name} вставляет ответ на странице благодарности и смотрит, что он заплатит`;
    case "shake-sdk":
      return action.until === "full" ? "Ссылку передают, пока путь не заполнится" : `Ссылку передают ещё ${action.times ?? 1} раз(а)`;
    case "give-sdk":
      return "Отвечает помощник, чей смарт-аккаунт ещё не развёрнут";
    case "seed":
      return "Стенд готовит руку с двумя ответами: по пути и по укороченному пути, где одного держателя пропустили";
    case "fund":
      return `${name} добавляет к награде ${ru(action.amount)}`;
    case "extend":
      return action.by === "max" ? `${name} продлевает руку на сколько можно` : `${name} продлевает руку на ${action.by} дней`;
    case "withdraw":
      return `${name} забирает ожидающие деньги на другой адрес`;
    case "goto":
      return `${name} открывает ${action.path}`;
    case "reload":
      return `${name} перезагружает страницу`;
    case "connect":
      return `${name} подключает кошелёк`;
    case "network":
      return action.on ? `У ${name} снова есть сеть` : `${name} теряет сеть`;
    case "device-code":
      return `${name} смотрит код этого устройства в «Моих руках»`;
    case "rebuild":
      return `${name} на другом устройстве восстанавливает ссылку по коду`;
    case "check-link":
      return `${name} проверяет ссылку на странице проверки`;
    case "print":
      return `${name} печатает ссылку`;
    case "exit-thank":
      return `${name} благодарит со страницы выхода, открытой как файл: сайт не нужен`;
    case "clock":
      return `Часы сети уходят вперёд на ${action.days} дн.`;
    case "block":
      return action.blocked ? `Токен блокирует ${action.address.replace(/^@/, "")}` : `Токен снимает блокировку с ${action.address.replace(/^@/, "")}`;
    case "service":
      return `${action.service === "relay" ? "Ретранслятор" : "Сайт"} ${action.on ? "снова работает" : "выключается"}`;
    case "raise-guarded":
      return `${name} поднимает руку с модератором: «${action.titleRu ?? action.title}», с проверками для каждого ответа${action.facts.length > 0 ? " и контрольным вопросом, на который ответит только тот самый человек" : ""}`;
    case "asker-answers":
      return `${name} видит, сколько пришло ответов и какие проверки выполнены в каждом, не читая ни одного`;
    case "asker-sealed":
      return `Под лупой: ответы запечатаны модератору, собственный ключ поднявшего руку не открывает ни один до спасибо`;
    case "say-thanks-guarded":
      return REAL_MODEL ? `${name} говорит спасибо за ответ, который модератор поставил первым: награда уходит` : `${name} говорит спасибо за ответ, где выполнены все проверки: награда уходит`;
    case "reveal":
      return `Только теперь ${name} читает слова: это тот самый ответ, за который сказали спасибо`;
    case "write-helper":
      return `${name} пишет помощнику: «${action.wordsRu ?? action.words}»`;
    case "answer-outcome":
      return action.thanked ? `${name} видит у себя: спасибо сказали за этот ответ` : `${name} видит у себя: спасибо сказали за другой ответ`;
    case "improve":
      return `${name} один раз улучшает ответ: «${action.wordsRu ?? action.words}»`;
    case "no-own-card":
      return `${name} не видит карточки своего ответа: у руки есть контрольный вопрос`;
    case "own-card":
      if (action.improve) return `${name} видит, какие проверки в своём ответе не выполнены, и может один раз его улучшить`;
      return REAL_MODEL && action.revised ? `${name} видит, что в улучшенном ответе выполнено больше проверок, чем в первом` : `${name} видит, что в своём ответе выполнены все проверки`;
    case "say":
      return "";
  }
}

/**
 * The rest of how the app is shown (DEMO_THEME, DEMO_LENS, DEMO_WIDTH), as the atlas varies it:
 * the device's colour scheme (light or dark; the device's default when unset), the lens (on by
 * default, so the checks can read the proof; off is the calm view a person first sees) and the
 * window's width (a phone, 390, or a desktop, 1280).
 */
export const THEME: "light" | "dark" | undefined = process.env.DEMO_THEME === "dark" ? "dark" : process.env.DEMO_THEME === "light" ? "light" : undefined;
export const LENS: "on" | "off" = process.env.DEMO_LENS === "off" ? "off" : "on";
export const WIDTH = Number(process.env.DEMO_WIDTH ?? 390) >= 768 ? 1280 : 390;
/**
 * Whether the stand's mod reads answers with the real model (STAND_MODEL=aci, show.ts
 * --real-model), not the stand-in: its check ids and verdicts are then the model's own, so a
 * scenario asserts no specific check id and the stand-in's "(no cN)" marks are not written.
 */
export const REAL_MODEL = process.env.STAND_MODEL === "aci";
/** The window a persona's page gets: a phone, or a desktop browser. */
export const VIEWPORT = WIDTH >= 768 ? { width: 1280, height: 800 } : { width: 390, height: 844 };
export const PHONE_LIKE = WIDTH < 768;
