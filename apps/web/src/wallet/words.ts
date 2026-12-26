import { useLang, type Lang } from "../ui/ambient";

/**
 * The wallet layer's own words, in English and Russian, kept like the kit's (`ui/words.data.ts`): RU is
 * typed by EN, so a sentence missing in one language does not compile, and words.test.ts checks
 * the banned words on the human layer, and the word "wallet" is one of them: the way in is "Log in".
 * `dev` is the local-only test accounts' section: a specialist's layer that names what it is.
 */

const EN = {
  found: "Found in this browser",
  none: "No crypto app was found in this browser. On a computer, add a crypto app's browser extension, then reload this page. On a phone, open this page in the browser inside your crypto app (MetaMask, Rabby, Trust and others have one).",
  browser: "The crypto app in this browser",
  selfNamed: "Each name and icon comes from the app itself. This site can't check them.",
  waiting: (name: string) => `Waiting for your answer in ${name}…`,
  /** A phone app's client that has said nothing for a while: the request still stands, and its answer still lets the person in. */
  silent: (name: string) => `${name} hasn't answered. If nothing opened, close aHand and open it again.`,
  refused: "You said no. You're not logged in.",
  failed: "Couldn't log in. Nothing was sent.",
  connected: "Logged in",
  /** The way out of the account, by the name every site gives it, however the person came in. */
  logOut: "Log out",
  otherNetwork: (network: string) => `This account is on another network. Switch it to ${network} to go on.`,
  step: (n: number, of: number) => `Step ${n} of ${of}`,
  /** Logging in through Privy's one window (a build whose configuration has `privy`). */
  privy: {
    opening: "Opening log in…",
    /** Logging in is out of reach, by why (wallet/privy.ts `PrivyUnreachable`): what a screenshot of the sheet tells. */
    unavailable: {
      slow: "Logging in didn't answer in time.",
      offline: "No internet connection.",
      site: "Logging in doesn't work on this site address.",
      broken: "Logging in couldn't start in this browser.",
    },
    failed: "Logging in didn't finish. Nothing was sent.",
    retry: "Try again",
    close: "Close",
    /** Back from Google, Apple or X with no link: the page was loaded afresh and the carry failed (link-carry.ts), so the link is gone from this tab. */
    linkAgain: "You're logged in. Logging in with a social account reloads the page, and a link lives only in this tab's memory, so open the one you were sent once more.",
  },
  /**
   * The lens only: what Privy's window asks, said in the app's words beside it, where gas is paid
   * in USDC. Privy shows a permit as raw fields and a user operation as hex.
   */
  window: {
    /** `byAhand` where the site's configuration has aHand pay the gas of free Hands (config.sponsor). */
    delegation: (byAhand: boolean) => `Privy's window: an EIP-7702 authorization. This address acts through Simple7702Account, which lets its network fee be paid in USDC${byAhand ? " or by aHand" : ""}. Same address, same key.`,
    permit: (cap: string, raw: string) => `Privy's window: a permit for Circle's paymaster. Up to ${cap} USDC for network fees. value ${raw} is ${cap} USDC, with no deadline.`,
    operation: (most: string) => `Privy's window: this action as one user operation. Its network fee is at most ${most} USDC.`,
    free: "Privy's window: this action as one user operation. aHand pays its network fee, you pay nothing.",
  },
  /** The app's own first screen of logging in (LoginWays.tsx): every way in, in the app's words. */
  ways: {
    /** The sheet's top line: every way below is as good as the others. */
    title: "Log in any way you like",
    email: "Email",
    getCode: "Get a code",
    sending: "Sending the code…",
    or: "or",
    /** The one place the word stands on the human layer: the row that opens every crypto app (owner's call, 2026-12-01). */
    wallet: "Wallet",
    otherWallet: "Another wallet",
    /** The top line once the wallet row is pressed. */
    walletsTitle: "Wallets in this browser, or any other",
    walletsWait: "Opening the list of wallets…",
    /**
     * In a client's frame, whoever it was that said no: "Continue in the app" in the client's window answers with the
     * same refusal, and after one the client asks nothing more until the app is opened again.
     */
    noAccount: (name: string) => `No account came from ${name}. Use your email, or close aHand and open it again.`,
    noNetwork: (network: string) => `This app doesn't know ${network}. Try another one.`,
    socials: "Log in with a social account",
    checking: "Checking the code…",
    account: "Setting up your account…",
    codeTitle: "Code from the email",
    sentTo: (email: string) => `Sent to ${email}. Look for an email from Privy.`,
    code: "Code",
    enter: "Log in",
    resend: "Send again",
    resent: "Sent again.",
    otherEmail: "Another email",
    otherWay: "Another way",
    away: (name: string) => `Opening ${name}…`,
    passkeyWait: "Answer your device's passkey prompt.",
    emailBad: "This doesn't look like an email address.",
    sendFailed: "Couldn't send the code. Try again in a minute.",
    codeWrong: "This code doesn't fit. Check the latest email.",
    codeSpent: "Too many tries. Get a new code.",
    /** Privy takes no new accounts for now: no code or other way helps, but someone with an account still gets in. */
    noNewAccounts: "aHand can't make new accounts right now. If you already have one, log in the way you did before.",
    /** Privy's limit on requests: only time helps. */
    tooSoon: "Too many tries in a row. Wait a few minutes, then try again.",
    newPasskey: "Create a passkey",
    /** Beside "Passkey" in one row, where "passkey" is already said. */
    newPasskeyShort: "Create",
  },
  dev: {
    heading: "Test accounts · this local network only",
    account: (n: number) => `Test account ${n}`,
    unset: "Not set up yet",
    entropyTag: "Answers differently each time",
    unsetTag: "Can't send",
    wrappedTag: "Answers wrapped · ERC-6492",
    unsetKey: "Its key is test account 6's",
  },
};

export type WalletWords = typeof EN;

const RU: WalletWords = {
  found: "Найдено в этом браузере",
  none: "В этом браузере нет криптоприложения. На компьютере добавьте расширение криптоприложения для браузера и перезагрузите страницу. На телефоне откройте эту страницу в браузере внутри своего криптоприложения (он есть в MetaMask, Rabby, Trust и других).",
  browser: "Криптоприложение в этом браузере",
  selfNamed: "Название и значок каждое приложение задаёт само. Этот сайт их не проверяет.",
  waiting: (name) => `Ждём вашего ответа в ${name}…`,
  silent: (name) => `${name} не ответил. Если ничего не открылось, закройте aHand и откройте снова.`,
  refused: "Вы отказались. Вход не выполнен.",
  failed: "Не получилось войти. Ничего не отправлено.",
  connected: "Вход выполнен",
  logOut: "Выйти",
  otherNetwork: (network) => `Этот аккаунт в другой сети. Переключите его на «${network}», чтобы продолжить.`,
  step: (n, of) => `Шаг ${n} из ${of}`,
  privy: {
    opening: "Открываем вход…",
    unavailable: {
      slow: "Вход не ответил вовремя.",
      offline: "Нет подключения к интернету.",
      site: "На этом адресе сайта вход не работает.",
      broken: "Вход не запустился в этом браузере.",
    },
    failed: "Вход не завершился. Ничего не отправлено.",
    retry: "Попробовать снова",
    close: "Закрыть",
    linkAgain: "Вход выполнен. Вход через соцсеть перезагружает страницу, а ссылка живёт только в памяти этой вкладки, поэтому откройте присланную ссылку ещё раз.",
  },
  window: {
    delegation: (byAhand) => `Окно Privy: авторизация EIP-7702. Адрес действует через Simple7702Account, и плату сети можно внести в USDC${byAhand ? " или за счёт aHand" : ""}. Адрес и ключ те же.`,
    permit: (cap, raw) => `Окно Privy: разрешение для paymaster Circle. До ${cap} USDC на плату сети. value ${raw} — это ${cap} USDC, без срока.`,
    operation: (most) => `Окно Privy: это действие одной user operation. Плата сети не больше ${most} USDC.`,
    free: "Окно Privy: это действие одной user operation. Плату сети вносит aHand, вы не платите ничего.",
  },
  ways: {
    title: "Войдите любым удобным способом",
    email: "Почта",
    getCode: "Получить код",
    sending: "Отправляем код…",
    or: "или",
    wallet: "Кошелёк",
    otherWallet: "Другой кошелёк",
    walletsTitle: "Кошельки в этом браузере или любой другой",
    walletsWait: "Открываем список кошельков…",
    noAccount: (name) => `${name} не передал аккаунт. Войдите по почте или закройте aHand и откройте снова.`,
    noNetwork: (network) => `Это приложение не знает сеть «${network}». Попробуйте другое.`,
    socials: "Войти через соцсеть",
    checking: "Проверяем код…",
    account: "Готовим аккаунт…",
    codeTitle: "Код из письма",
    sentTo: (email) => `Отправили на ${email}. Письмо придёт от Privy.`,
    code: "Код",
    enter: "Войти",
    resend: "Отправить ещё раз",
    resent: "Отправили ещё раз.",
    otherEmail: "Другая почта",
    otherWay: "Другой способ",
    away: (name) => `Открываем ${name}…`,
    passkeyWait: "Ответьте на запрос passkey на устройстве.",
    emailBad: "Это не похоже на адрес почты.",
    sendFailed: "Не получилось отправить код. Попробуйте через минуту.",
    codeWrong: "Код не подошёл. Проверьте последнее письмо.",
    codeSpent: "Слишком много попыток. Получите новый код.",
    noNewAccounts: "aHand сейчас не может создать новый аккаунт. Если аккаунт у вас уже есть, войдите так же, как раньше.",
    tooSoon: "Слишком много попыток подряд. Подождите несколько минут и попробуйте снова.",
    newPasskey: "Создать passkey",
    newPasskeyShort: "Создать",
  },
  dev: {
    heading: "Тестовые аккаунты · только эта локальная сеть",
    account: (n) => `Тестовый аккаунт ${n}`,
    unset: "Ещё не настроен",
    entropyTag: "Каждый раз отвечает по-разному",
    unsetTag: "Не может отправлять",
    wrappedTag: "Ответы в обёртке · ERC-6492",
    unsetKey: "Его ключ — ключ тестового аккаунта 6",
  },
};

export const WALLET_WORDS: Record<Lang, WalletWords> = { en: EN, ru: RU };

export function useWalletWords(): WalletWords {
  return WALLET_WORDS[useLang()];
}
