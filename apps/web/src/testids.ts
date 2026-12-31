/**
 * Every `data-testid` the app uses: one
 * constant per interactive element (and per state a test waits for) named in the design, grouped by
 * screen. Values are `<screen>-<element>` in kebab case. An element repeated in a list (a chip,
 * a row, a hand on the route) keeps one id and carries its value in `data-value` or its position
 * in `data-index`. A screen that needs an id missing here lists it in its build note and uses one
 * that follows this naming; the integrator adds it here.
 */
export const TID = {
  /** The frame. */
  shell: {
    personUpNext: "shell-person-up-next", // data-value: what is counted / what the next 👍 comes at, in millionths
    personSignals: "shell-person-signals", // data-value: the counts of ✋, 🤝, 🙌, 🙏, 👍, 👎, in order
    personDownNext: "shell-person-down-next", // data-value: what is counted against / what the next 👎 comes at, in millionths
    personRaiseWaiting: "shell-person-raise-waiting", // data-value: how many ✋ wait to be recorded
    personRaiseTaken: "shell-person-raise-taken",
    personRaiseFailed: "shell-person-raise-failed",
    personShakeWaiting: "shell-person-shake-waiting", // data-value: how many 🤝 wait to be taken
    personShakeTaken: "shell-person-shake-taken",
    personShakeFailed: "shell-person-shake-failed",
    personThankWaiting: "shell-person-thank-waiting", // data-value: how many 🙏 wait to be minted
    personThankTaken: "shell-person-thank-taken",
    personThankFailed: "shell-person-thank-failed",
    push: "shell-push", // data-state: off, asking, blocked (the raiser's quiet row, shell/TellMe.tsx; notify.ts pushNow, askPush)
    personSignalsExact: "shell-person-signals-exact", // under the lens: the two sums as Signals holds them
    ribbon: "shell-ribbon",
    openThere: "shell-open-there", // on a Hand of another network: on to the site that reads it
    header: "shell-header",
    logo: "shell-logo",
    lang: "shell-lang", // the footer's language bubble; data-value: the language in use; it opens the list
    langEn: "shell-lang-en", // an item of the opened list
    langRu: "shell-lang-ru",
    lens: "shell-lens",
    main: "shell-main",
    footer: "shell-footer",
    footerCore: "shell-footer-core",
    footerWithoutUs: "shell-footer-without-us", // under the lens only
    footerSocial: "shell-footer-social", // the links out; each link's data-value: the place
    theme: "shell-theme",
    handy: "shell-handy", // the reference agent's figure; a press opens its chat
    handyHide: "shell-handy-hide",
    handyShow: "shell-handy-show", // the sliver at the edge while Handy is hidden
    handyHello: "shell-handy-hello", // its name by the eyes on the first visit; a press opens its chat
    handyDialog: "shell-handy-dialog",
    handyMinimize: "shell-handy-minimize", // puts the chat away and keeps the conversation; the × ends it
    handyLarger: "shell-handy-larger",
    handyWindow: "shell-handy-window",
    handyChat: "shell-handy-chat", // the conversation, in the corner and on /handy; data-busy while an answer comes
    handyExact: "shell-handy-exact", // an answer's exact facts, under the lens
    handyHelped: "shell-handy-helped",
    handyStarter: "shell-handy-starter", // an offered question, faint on the asker's side
    notFound: "shell-not-found",
    notFoundHome: "shell-not-found-home",
    crash: "shell-crash",
    crashRetry: "shell-crash-retry",
    crashDetails: "shell-crash-details", // opens the text a person may send of the crash
    crashWords: "shell-crash-words",
    crashText: "shell-crash-text", // that text, word for word as it leaves
    crashSend: "shell-crash-send",
    crashSaid: "shell-crash-said", // data-value: sent | failed
    offline: "shell-offline", // a screen whose code could not load; data-value: common.time.offline, or common.updated when the site serves another build
    offlineRetry: "shell-offline-retry",
    otherNetwork: "shell-other-network", // a kept copy, under a line that says the network does not answer: the way to /without-us's network address
    explorer: "shell-explorer", // a link to the chain's explorer; data-value: the tx hash or address it opens
    faucets: "shell-faucets", // where this test network's money comes from
    noCore: "shell-no-core", // the build's Core has no code on its chain; data-value: the Core's address
    noCoreRetry: "shell-no-core-retry",
    personOpen: "shell-person-open", // the header's mark of a connected account; data-value: the viewer's address
    logIn: "shell-log-in", // the header's way in, with no account connected
    comingBack: "shell-coming-back", // in place of "Log in" while a kept session is being let back in: a disc with three dots where the mark will stand
    openHands: "shell-open-hands", // the header's link to the open Hands, on the front page of a build with a list
    myHands: "shell-my-hands", // the header's link to this device's hands, with no account connected and a hand passed on from here
    person: "shell-person", // the open sheet; data-who: me | other
    personAddress: "shell-person-address",
    personQr: "shell-person-qr",
    personName: "shell-person-name", // the name, where it opens the account's own page, /p/<address>
    personLink: "shell-person-link", // the glyph beside the name that copies the link to the account's own page; data-value: the link
    personNameFrom: "shell-person-name-from", // where the name on the sheet is from; data-value: farcaster | ens | basenames | address
    personLogIn: "shell-person-log-in",
    personLogOut: "shell-person-log-out",
    personCounts: "shell-person-counts", // what leaves this device for the site's counts, in a build that counts
    personPasskey: "shell-person-passkey", // an account whose wallet Privy keeps; data-value: its passkeys
    personPasskeyAdd: "shell-person-passkey-add",
    personBalance: "shell-person-balance", // data-value: the token's balance in its smallest units
    personWaiting: "shell-person-waiting",
    personHands: "shell-person-hands",
    personShaken: "shell-person-shaken",
    personGiven: "shell-person-given",
    personRaise: "shell-person-raise",
    personLens: "shell-person-lens",
    personLensKey: "shell-person-lens-key", // the quiet words naming the lens's `?` key, only with a keyboard and a fine pointer
    personSettings: "shell-person-settings", // the shut row "Settings": aria-expanded while its rows stand open under it
    personSync: "shell-person-sync", // the switch of sync between the account's devices, on this one
    personKeys: "shell-person-keys", // opens "Change keys" under Sync
    personKeysChange: "shell-person-keys-change",
    personKeysSaid: "shell-person-keys-said", // data-value: changing | changed | rejected | relays | failed
    personPush: "shell-person-push", // data-state: iphone, denied, off, asking, on, blocked, stuck: whether this browser tells, under Settings
    personPushChoice: "shell-person-push-choice", // the bell switch: aria-checked while this browser tells
    personNames: "shell-person-names", // data-value: "on" or "off", whether this device asks the index of names
    personNamesChoice: "shell-person-names-choice", // the tag switch: aria-checked while names are asked
    personUnlocks: "shell-person-unlocks", // data-value: "keep" or "ask"
    personUnlocksChoice: "shell-person-unlocks-choice", // the switch: aria-checked while kept
    personLang: "shell-person-lang", // the footer's language bubble in the sheet; its items are shell-person-lang-en and -ru
    personProfile: "shell-person-profile", // inside a Farcaster client, a name from Farcaster: opens that account's profile there
    personAdd: "shell-person-add", // "Add money" under the balance; aria-expanded, and aria-controls naming them, while its ways are open
    personOut: "shell-person-out", // "Take out" under the balance; aria-expanded, and aria-controls naming it, while its form is open
    personAddWays: "shell-person-add-ways",
    personCard: "shell-person-card", // Privy's funding window (a real network, a wallet Privy keeps)
    personOtherApp: "shell-person-other-app", // the line on sending from another app
    personOutForm: "shell-person-out-form",
    personSignalSaid: "shell-person-signal-said", // what the pressed gesture is, under its disc; data-value is its hand
    personDownPress: "shell-person-down-press", // someone's 👎, pressed to open the 👎 put on them
    personDowns: "shell-person-downs", // the 👎 put on the account; data-state: "reading", "failed" or "read", data-value: how many
    personDown: "shell-person-down", // one 👎 of them; data-quiet: "", "none", "sealed" or "lost"
    personMoneyWhere: "shell-person-money-where", // which dollars and on which network: under the lens only
    personEvidence: "shell-person-evidence", // someone else's sheet: what the site knows, where the name is from, the chain's page; under the lens only
    personOutTo: "shell-person-out-to",
    personOutWaiting: "shell-person-out-waiting", // data-value: to | amount, what Take out still waits for
    personOutSend: "shell-person-out-send",
    personOutNoEth: "shell-person-out-no-eth", // the account has no ETH for the cost
    personOutNone: "shell-person-out-none", // nothing at the address to take out
    personOutUnknown: "shell-person-out-unknown", // the wallet's answer was lost: the transfer is being looked for
    personOutInFlight: "shell-person-out-in-flight", // a transfer sent before the sheet was closed or the page reloaded
    personOutError: "shell-person-out-error", // data-value: the sentence's key
    personOutSent: "shell-person-out-sent",
  },

  /** Landing `/`. */
  landing: {
    why: "landing-why", // the three old habits the product stands on; each line's item has data-value: mouth | six | forward, and data-open
    hands: "landing-hands", // the way to the open Hands, in a build with a list
    paper: "landing-paper", // the statement's last line, a link to the whitepaper
    hero: "landing-hero",
    gesture: "landing-gesture", // data-value: raise | pass | help | thank (a flip card)
    openInput: "landing-open-input",
    openSubmit: "landing-open-submit",
    otherSite: "landing-other-site",
    raise: "landing-raise",
    openAsk: "landing-open-ask", // the folded paste row: one question that opens the box
    sample: "landing-sample", // a Hand as the person it reaches sees it, with an example's words
    example: "landing-example", // one example Hand of the set; data-value is its id, data-current marks the one in turn
    sampleNext: "landing-sample-next", // brings the next example
    samplePause: "landing-sample-pause", // holds the examples where they are, and lets them go on; data-value: paused | running
  },

  /** Raise `/raise`. */
  hands: {
    list: "hands-list", // the open Hands of the configuration's lists
    item: "hands-item", // data-value: <chain>/<core>/<number>
    empty: "hands-empty",
    failed: "hands-failed",
    elsewhere: "hands-elsewhere", // the same list in its own reader
    reward: "hands-reward", // what a listed Hand pays, on the marker at the row's right
    thanked: "hands-thanked", // the listed Hands that ended with a thank, under the open ones
    yours: "hands-yours", // held at the window's foot: the way to raise one's own
  },
  /** A person's own page `/p/<address>`. */
  person: {
    block: "person-block", // the person sheet's block for anyone else, as a page; data-mine: true for one's own address
  },
  raise: {
    nav: "raise-nav", // the strip of sections; each item carries data-section
    what: "raise-what",
    details: "raise-details",
    rewardChip: "raise-reward-chip", // data-value: 5 | 20 | 50 | custom
    rewardCustom: "raise-reward-custom",
    noReward: "raise-no-reward",
    lockedLine: "raise-locked-line",
    issuerLine: "raise-issuer-line",
    expiryChip: "raise-expiry-chip", // data-value: 7 | 30 | 90 (days)
    expiryDate: "raise-expiry-date", // the date the days come to, beside the chips (data-value: 2027-04-01); it opens the calendar
    expiryCalendar: "raise-expiry-calendar", // the app's own month of days (ui/DayPick.tsx); data-min, data-max, data-value
    expiryLine: "raise-expiry-line", // what happens after the date, and that it can be extended; data-expiry: the expiry in seconds
    expiryUtc: "raise-expiry-utc", // where the reader's day of the expiry is not UTC's: the day the link's preview will show
    later: "raise-reward-later", // "You can add to it later."
    nudge: "raise-nudge",
    visibility: "raise-visibility", // data-value: public | unlisted | hidden
    unfurl: "raise-unfurl",
    own: "raise-own", // from a Hand just raised to its own page
    unfurlCard: "raise-unfurl-card",
    unfurlGround: "raise-unfurl-ground", // the switch under the picture: light or dark, for the previews of this device's links
    unfurlGroundSaid: "raise-unfurl-ground-said", // data-value: paper | ink
    unfurlTitle: "raise-unfurl-title",
    fineTune: "raise-fine-tune",
    minClaim: "raise-min-claim",
    minClaimLine: "raise-min-claim-line", // the line under the minimum; data-value: which one (rule, money, half, all)
    payoutRoom: "raise-payout-room",
    preview: "raise-preview",
    looks: "raise-looks", // the box that holds the preview's look; a swipe to the side switches it
    swipe: "raise-swipe",
    busy: "raise-busy", // the layer over the page while the raise is carried out
    steps: "raise-steps",
    txRail: "raise-tx-rail",
    up: "raise-up",
    pending: "raise-pending",
    copy: "raise-copy",
    qr: "raise-qr",
    print: "raise-print",
    reminder: "raise-reminder",
    lockedCopy: "raise-locked-copy",
    savedTick: "raise-saved-tick",
    copyGone: "raise-copy-gone",
    listedOpen: "raise-listed-open", // from there to the open Hands
    listed: "raise-listed", // whether a public Hand is in the open lists; data-value: offering | listed | not-listed
    error: "raise-error",
    cost: "raise-cost",
    title: "raise-title",
    titleCount: "raise-title-count", // data-value: characters; data-over
    detailsCount: "raise-details-count", // data-value: characters; data-over
    tooLong: "raise-too-long", // data-value: what is over its cap
    pendingConnect: "raise-pending-connect",
    stopWaiting: "raise-stop-waiting",
    unknown: "raise-unknown",
    dropped: "raise-dropped",
    offline: "raise-offline",
    size: "raise-size", // data-value: characters before `#` in the public address (weigh); data-over: true | false
    accountChanged: "raise-account-changed",
    allowSent: "raise-allow-sent",
  },

  /** My hands `/my/raised`, `/my/raised/<chain>/<hand>`. */
  my: {
    list: "my-list",
    item: "my-item", // data-value: handKey
    empty: "my-empty",
    emptyLogIn: "my-empty-log-in",
    otherMake: "my-other-make", // makes the link that carries the answers of a person with no account
    otherLink: "my-other-link", // data-value: that link
    otherStop: "my-other-stop", // asks the relays to let go of what that link opens
    otherStopped: "my-other-stopped", // data-value: whether they all did
    otherBrought: "my-other-brought", // on an answer a link brought here
    otherDrop: "my-other-drop", // lets go of it on this device
    otherTake: "my-other-take", // takes what another device's link brings
    copyAsk: "my-copy-ask", // goes over to the keys the account changed to on another device
    raise: "my-raise", // the empty list's swipe to /raise
    deviceOnly: "my-device-only",
    noWords: "my-no-words", // data-value: how many of the account's hands Core has and this device does not
    partial: "my-partial", // Core did not tell all of the account's hands
    elsewhere: "my-elsewhere", // a hand's page: the account's own, raised on another device
    there: "my-there", // what this device keeps from the other site's network
    thereItem: "my-there-item", // data-value: the Hand's number
    unlock: "my-unlock",
    unlockSilent: "my-unlock-silent", // the wallet has not answered the keys confirmation for a while
    careBand: "my-care-band",
    showLink: "my-show-link",
    lockedCopy: "my-locked-copy", // the link comes from the raise's locked copy on this device
    receipt: "my-receipt", // who got what, on the page of a thanked Hand
    linkRow: "my-link-row",
    keep: "my-keep", // under the lens: the Hand's number and, once shown, its long link, to come back without the site
    keepLong: "my-keep-long", // data-value: the long link
    answers: "my-answers",
    answer: "my-answer", // data-value: the Give's hash; data-shut while it stands as one row among several
    answerRow: "my-answer-row", // a shut answer's row: its first line and when it came; a press opens it
    answerThanked: "my-answer-thanked", // among several answers, on the one the Hand was thanked for
    answerMessages: "my-answer-messages", // in that row: how many messages the helper wrote after the answer; data-value: the number
    answerRefused: "my-answer-refused",
    answerThank: "my-answer-thank",
    answerTwin: "my-answer-twin", // two different answers in one conversation: nothing is paid before the press on `answerTwinOk`
    answerTwinOk: "my-answer-twin-ok",
    answerTip: "my-answer-tip",
    answerTipOpen: "my-answer-tip-open",
    pinned: "my-pinned", // the Hand pinned over the window's top while its card is scrolled out of view
    thread: "my-thread", // the conversation under an answer; its lines carry data-from: you | giver
    threadLocked: "my-thread-locked", // messages the device keeps sealed for an account that is not in; data-value: how many
    answerKept: "my-answer-kept", // an answer Core accepted before, shown with its conversation while Core is asked again; data-value: the record's id
    linkCopy: "my-link-copy", // the copy row of a link shown again
    linkQr: "my-link-qr",
    replyInput: "my-reply-input",
    replyDown: "my-reply-down", // the one line that says a reply gives the helper the right to a Down
    replyState: "my-reply-state", // data-value: idle | waiting | sent (the newest reply)
    replySend: "my-reply-send",
    pasteAnswer: "my-paste-answer",
    addReward: "my-add-reward",
    keepOpen: "my-keep-open",
    print: "my-print",
    otherNetwork: "my-other-network", // the address names a network this site does not read
    otherAccount: "my-other-account", // the hand was raised with another account than the one that is in
    others: "my-others", // under an account: how many Hands other accounts raised in this browser
    addByNumberInput: "my-add-by-number-input",
    addByNumberSubmit: "my-add-by-number-submit",
    addByNumberError: "my-add-by-number-error",
    deviceCode: "my-device-code",
    rebuildInput: "my-rebuild-input",
    rebuildSubmit: "my-rebuild-submit",
    shakenItem: "my-shaken-item",
    shakenList: "my-shaken-list",
    places: "my-places", // the row of links between the three lists; each link's data-value: raised | passed | answers
    rebuildHand: "my-rebuild-hand",
    rebuildResult: "my-rebuild-result",
    rebuildError: "my-rebuild-error", // data-value: the message id
    rebuildOpen: "my-rebuild-open",
    linkRefused: "my-link-refused",
    answerCount: "my-answer-count", // data-value: accepted answers
    commentsNew: "my-comments-new", // data-value: comments not seen on this device
    proofLink: "my-proof-link",
    givenList: "my-given-list",
    givenItem: "my-given-item",
    tipped: "my-tipped", // data-value: the sum of the tips this place got
    givenThread: "my-given-thread",
    givenPage: "my-given-page", // one answer this device sent, on its own page; data-value: its give link
    givenSalt: "my-given-salt", // under the lens on that page: the salt of its words; data-value: the salt
    ending: "my-ending", // how the hand ended for an answer this device sent; data-value: thanked | other | expired | refunded
    givenThanked: "my-given-thanked", // on that page: the line that the hand was thanked for this answer
    givenTip: "my-given-tip", // on that page, after the thanks: the row that tips the passes that kept a share
    givenReplies: "my-given-replies", // in the list: how many messages came back; data-value: the number
    thankOnWay: "my-thank-on-way",
    raiseDropped: "my-raise-dropped",
    ownMake: "my-own-make", // make a passkey of this site for an account with no keys of its own
    ownHave: "my-own-have", // open with a passkey of this site made on another device
    ownState: "my-own-state", // data-value: idle | asking | done | the problem
    ownSpare: "my-own-spare", // save the spare key file, offered right after a passkey
    fileSave: "my-file-save",
    fileMake: "my-file-make",
    fileOpen: "my-file-open", // the key file input
    fileState: "my-file-state", // data-value: idle | opened | made | the problem
  },

  /** Care `/care/<chain>/<hand>`. */
  care: {
    fundInput: "care-fund-input",
    fundSwipe: "care-fund-swipe",
    extendChip: "care-extend-chip", // data-value: 30 | 90 | max
    extendDate: "care-extend-date", // the date the choice comes to (data-value: 2027-04-01); it opens the calendar
    extendCalendar: "care-extend-calendar",
    extendSwipe: "care-extend-swipe",
    lastMinutes: "care-last-minutes",
    reminder: "care-reminder",
    error: "care-error",
    txRail: "care-tx-rail",
    busy: "care-busy", // the layer over the page while a send pressed here is carried out
    fundDone: "care-tx-rail-fund-done",
    extendDone: "care-tx-rail-extend-done",
    words: "care-words", // data-value: device | unknown | mismatch
    inFlight: "care-in-flight", // data-value: fund | extend
    unknown: "care-unknown",
  },

  /** Thank `/thank`. */
  /** The Down (screens/down): its ways in, and its screen. */
  down: {
    note: "down-note", // in a row of Given; data-value: the days left
    line: "down-line", // on an answer's page; data-value: the days left
    go: "down-go",
    askerRow: "down-asker-row",
    against: "down-against", // data-value: whom the Down is on
    said: "down-said",
    text: "down-text",
    pay: "down-pay",
    leaves: "down-leaves", // data-value: their 👎 after this one
    fund: "down-fund", // a fund to choose, only when more than one is listed; under the lens "down-fund-address"
    goes: "down-goes", // the fund the money goes to, by name
    price: "down-price", // data-value: what it takes, in the token's smallest units
    cost: "down-cost",
    none: "down-none", // why no 👎 can be put here at all
    swipe: "down-swipe",
    unknown: "down-unknown", // the wallet's answer was lost: the Down is being looked for
    done: "down-done", // data-value: the 👎 the other side holds after it
    reach: "down-reach", // under the field: who will read the words; data-value: "public", "link", or "none" where no link of the Hand is here
    words: "down-words", // the words of this device's own 👎; data-state: "going", "out" or "pending"
    wordsAgain: "down-words-again",
  },
  thank: {
    nav: "thank-nav", // the strip of the screen's sections
    input: "thank-input",
    open: "thank-open",
    checking: "thank-checking",
    resigned: "thank-resigned",
    droppedTick: "thank-dropped-tick", // data-index: the dropped shaker
    anyway: "thank-anyway",
    firstSeen: "thank-first-seen",
    payeeRefused: "thank-payee-refused",
    payeeFlag: "thank-payee-flag",
    keyFlag: "thank-key-flag",
    tooLong: "thank-too-long",
    setupBand: "thank-setup-band",
    setupDone: "thank-setup-done",
    twoSteps: "thank-two-steps",
    predicted: "thank-predicted",
    swipe: "thank-swipe",
    tipAmount: "thank-tip-amount",
    tipSwipe: "thank-tip-swipe",
    tipDone: "thank-tip-done",
    cost: "thank-cost",
    txRail: "thank-tx-rail",
    answer: "thank-answer", // the giver's own words, when this device holds them
    busy: "thank-busy", // the layer over the page while the thanks is carried out
    done: "thank-done",
    receipt: "thank-receipt",
    proof: "thank-proof",
    withoutUs: "thank-without-us",
    error: "thank-error",
    dropped: "thank-dropped", // data-index, data-payee, data-bps: a shaker the re-signed route drops
    predictedRow: "thank-predicted-row", // data-kind, data-payee, data-amount
    noReward: "thank-no-reward",
    payout: "thank-payout", // data-kind: paid | waiting; data-payee, data-amount, data-landed
    noMoney: "thank-no-money",
    receiptEvent: "thank-receipt-event", // data-value: the event's name
    spent: "thank-spent", // data-status: reading | read | unread; once read: data-count, data-gas-used, data-fee
    spentSentence: "thank-spent-sentence",
    spentTx: "thank-spent-tx", // data-hash, data-from, data-block, data-gas-used, data-fee
    onWay: "thank-on-way", // data-value: the inbox record's id
    unknown: "thank-unknown",
    fund: "thank-fund", // what a thanked Hand's side can still leave in Signals (Donate.tsx); data-value: money | signals
    fundRow: "thank-fund-row",
    fundPick: "thank-fund-pick", // a fund to choose, only when more than one is listed; under the lens "thank-fund-pick-address"
    fundMarks: "thank-fund-marks", // what the press does; data-value: the marks of the one in | the helper's
    fundWhy: "thank-fund-why", // on the shut row: what the money is counted toward
    fundAbout: "thank-fund-about", // what the chosen fund does, in one line
    fundToward: "thank-fund-toward", // before the press: what this side's count would come to / what its next 👍 comes at, in millionths
    fundNext: "thank-fund-next", // once sent: what is counted for this side / what its next 👍 comes at, in millionths
    fundLens: "thank-fund-lens", // under the lens: what is counted, the next 👍, whose the helper's marks are
    fundCost: "thank-fund-cost",
    fundSend: "thank-fund-send",
    fundRail: "thank-fund-rail", // data-phase, data-step, data-of, data-atomic
    fundError: "thank-fund-error", // data-value: the reason
    fundUnknown: "thank-fund-unknown", // data-value: lost | on-its-way
    fundDone: "thank-fund-done", // data-value: what was sent, in the token's smallest units; empty when only the marks were recorded
  },

  /** Hand view `/#…`, `/<chain>/<hand>`. */
  hand: {
    comments: "hand-comments", // what everyone says of a public Hand; data-state: open | closed, whether it takes more
    commentsRow: "hand-comments-row", // on the raiser's own page: the row that says how many comments there are and opens them
    whys: "hand-whys", // the words of the 👎 put on a Hand that no list carries; data-value: how many
    commentInput: "hand-comment-input",
    commentSend: "hand-comment-send",
    commentAs: "hand-comment-as", // under whose name a comment goes; data-value: own | none
    checking: "hand-checking",
    card: "hand-card",
    route: "hand-route",
    routeHand: "hand-route-hand", // data-index: position
    who: "hand-who", // the question the two buttons answer
    shake: "hand-shake",
    give: "hand-give",
    shakesLeft: "hand-shakes-left",
    tabOnly: "hand-tab-only",
    lost: "hand-lost",
    noLink: "hand-no-link",
    noLinkHands: "hand-no-link-hands",
    answered: "hand-answered", // the answers this device already sent to this Hand
    closed: "hand-closed",
    newerLook: "hand-newer-look",
    newerCount: "hand-newer-count",
    newerFound: "hand-newer-found",
    newerNone: "hand-newer-none",
    newerFailed: "hand-newer-failed",
    askSender: "hand-ask-sender",
    giveLink: "hand-give-link",
    toThank: "hand-to-thank",
    expired: "hand-expired",
    refund: "hand-refund",
    refunded: "hand-refunded",
    refundWaits: "hand-refund-waits", // a Hand sent back whose reward is in Core still
    statements: "hand-statements",
    evidence: "hand-evidence", // under the lens: the row that opens what the link proved here
    copy: "hand-copy",
    error: "hand-error",
    networkTime: "hand-network-time",
    unreachable: "hand-unreachable", // data-held, data-code
    retry: "hand-retry",
    notShownMine: "hand-not-shown-mine", // on a Hand the site does not show: its page under /my/raised (data-value: mine, "My hands", when this device raised it | page, "Hand 12")
    actionBar: "hand-action-bar",
    proofLink: "hand-proof-link",
    checkLink: "hand-check-link",
    offline: "hand-offline",
    giveRefused: "hand-give-refused",
    refundInFlight: "hand-refund-in-flight",
    refundRail: "hand-refund-rail",
    refundBusy: "hand-refund-busy", // the layer over the page while the reward goes back
  },

  /** The short link where a new address is shown (ui/LinkOut.tsx). */
  short: {
    making: "short-making",
    row: "short-row",
    long: "short-long",
    longRow: "short-long-row",
    failed: "short-failed",
  },

  /** Pass on `/shake`. */
  shake: {
    busy: "shake-busy", // the layer over the page while the link is made
    nav: "shake-nav", // the sections strip
    payee: "shake-payee-choice", // data-value: the address the share lands at, empty until one is chosen
    slider: "shake-slider", // under "Your call" only
    marginChip: "shake-margin-chip", // data-value: 0 | 100 | 300 | 500 (basis points) | custom
    marginMoney: "shake-margin-money",
    send: "shake-send", // the first section: whom the link is for
    swipe: "shake-swipe",
    copy: "shake-copy",
    qr: "shake-qr",
    said: "shake-said",
    anonymously: "shake-anonymously",
    qrTooLong: "shake-qr-too-long",
    name: "shake-name", // a pass under one's own name or not; data-value: own | none
    readBack: "shake-read-back",
    error: "shake-error",
  },

  /** Give `/give`. */
  give: {
    nav: "give-nav", // the strip of sections; each item carries data-section
    words: "give-words", // the hook: what goes at once with the Give
    gist: "give-gist", // the gist: kept on the device until the asker replies
    down: "give-down", // data-value: yes | network | inbox | token | history
    gistState: "give-gist-state", // data-value: waiting | checking | good | missing | wrong | sent
    gistSend: "give-gist-send",
    signedReplySave: "give-signed-reply-save",
    payee: "give-payee-choice", // data-value: the address the money lands at, empty until one is chosen
    agree: "give-agree", // the card of what the answer says, shown with the lens on
    swipe: "give-swipe",
    setupBand: "give-setup-band",
    noForwarder: "give-no-forwarder",
    busy: "give-busy", // the layer over the page while the answer is checked and confirmed
    checking: "give-checking",
    delivered: "give-delivered",
    thanked: "give-thanked", // the raiser thanked this very answer
    fallback: "give-fallback",
    copy: "give-copy",
    qr: "give-qr",
    thread: "give-thread",
    pinned: "give-pinned", // the Hand pinned over the window's top while its card is scrolled out of view
    replyInput: "give-reply-input",
    replySend: "give-reply-send",
    toWaiting: "give-to-waiting",
    error: "give-error",
    unsent: "give-unsent", // the words being written when the Hand ended
    raiserShake: "give-raiser-shake", // data-value: the Shakes (1-based) at the raiser's own address
    wrongNetwork: "give-wrong-network",
  },

  /** Waiting for you `/waiting`. */
  waiting: {
    addressInput: "waiting-address-input",
    look: "waiting-look",
    connect: "waiting-connect",
    row: "waiting-row", // data-value: token address
    nothing: "waiting-nothing",
    withdraw: "waiting-withdraw",
    withdrawTo: "waiting-withdraw-to",
    withdrawToPayee: "waiting-withdraw-to-payee",
    safe: "waiting-safe",
    friendLink: "waiting-friend-link",
    issuer: "waiting-issuer",
    withdrawn: "waiting-withdrawn",
    error: "waiting-error",
    txRail: "waiting-tx-rail",
    head: "waiting-head", // data-value: guest | reading | nothing | waits; data-mine: whether the money is the viewer's own
    busy: "waiting-busy", // the layer over the page while the money is sent
    events: "waiting-events",
    inFlight: "waiting-in-flight",
    unknown: "waiting-unknown",
  },

  /** The passport `/<chain>/<hand>/proof`. */
  proof: {
    part: "proof-part", // a part of the passport: the row that opens its lines
    how: "proof-how", // under a line: the row that opens its source
    meta: "proof-meta", // the chain, Core, the hand and the block it was read at
    check: "proof-check", // data-index: 1..11
    again: "proof-again",
    download: "proof-download",
    withoutSite: "proof-without-site",
    print: "proof-print",
    longRead: "proof-long-read",
    tally: "proof-tally",
    givehashMatches: "proof-givehash-matches",
    verifyLine: "proof-verify-line",
    sent: "proof-sent",
    move: "proof-move", // data-found, data-log, data-to, data-amount
    coreCaveat: "proof-core-caveat",
    coreCommand: "proof-core-command",
    codeHashes: "proof-code-hashes",
    raiserShake: "proof-raiser-shake", // data-value: the line's id (route.i or margin.i) that names the raiser's own address
  },

  /** Check any link `/check`. */
  check: {
    input: "check-input",
    run: "check-run",
    ruler: "check-ruler",
    step: "check-step", // data-index: Core's order
    coreAnswer: "check-core-answer",
    finding: "check-finding",
    agree: "check-agree",
    handNow: "check-hand-now", // data-state, data-block
    handState: "check-hand-state", // data-value: open | thanked | refunded | expired
    passport: "check-passport",
    offline: "check-offline", // data-shakes, data-left
    offlineBand: "check-offline-band",
    offlineShake: "check-offline-shake", // data-index, data-kept, data-next
    retry: "check-retry",
  },

  /** This contract `/core`. */
  core: {
    address: "core-address",
    absent: "core-absent", // eth_getCode found no code at the address on this network
    domain: "core-domain",
    cap: "core-cap",
    derivation: "core-derivation",
    commit: "core-commit",
    buildHash: "core-build-hash",
    command: "core-command",
    copyCommand: "core-copy-command",
    limits: "core-limits",
    buildLabel: "core-build-label",
    buildValue: "core-build-value",
    kept: "core-kept", // a build that keeps itself: data-state kept, none, off or reading; data-value: the kept build's hash
    keptValue: "core-kept-value",
    keptSwitch: "core-kept-switch", // stops keeping on this device, or resumes it
    unaudited: "core-unaudited",
    reviews: "core-reviews", // the link to docs/reviews.md on GitHub
    limitHere: "core-limit-here", // data-value: paid passes at worst; data-gas-k
  },

  /** `/paper`, the whitepaper. */
  paper: {
    screen: "paper", // data-version: the paper's version; aria-busy while its language loads
    draft: "paper-draft",
    pdf: "paper-pdf", // the PDF of this version in this language
    contents: "paper-contents",
    licence: "paper-licence", // the paper's licence, CC BY 4.0, a link to its page
  },

  /** `/without-us`. */
  about: {
    exitFile: "without-us-exit",
    command: "without-us-command",
    explorer: "without-us-explorer",
    download: "without-us-download",
    core: "without-us-core",
    getApp: "without-us-get", // the one action: the app itself, as one file to keep
    email: "without-us-email", // the line for a device that logs in by email
    own: "without-us-own", // a kept copy says it is one
    asFile: "without-us-as-file", // a copy opened from disk: a crypto app in the browser cannot see it
    serve: "without-us-serve", // a copy opened from disk, under the lens: the line that gives it an address
    copy: "without-us-copy", // under the lens: the file's facts; data-hash: its sha256
    rpc: "without-us-rpc", // a kept copy: the network address it reads first; under the lens, and without it once the network was silent; data-calm then
    rpcInput: "without-us-rpc-input",
    rpcUse: "without-us-rpc-use",
    rpcSaid: "without-us-rpc-said", // data-value: asking | bad | other | silent
    rpcReset: "without-us-rpc-reset",
  },

  /** Print `/print`. */
  print: {
    card: "print-card",
    tag: "print-tag",
    tooDense: "print-too-dense",
    go: "print-go",
    paste: "print-paste",
    open: "print-open",
    receipt: "print-receipt",
    verify: "print-verify",
    header: "print-header",
  },

  /** The twist: every hand and receipt row turns over to its proof. */
  twist: {
    flip: "twist-flip",
    front: "twist-flip-front",
    back: "twist-back",
    step: "twist-step",
    core: "twist-core",
    margin: "twist-margin",
    payee: "twist-payee",
    key: "twist-key",
    signer: "twist-signer",
    account: "twist-account", // the account that signed the pass; data-value: its address
    givehash: "twist-givehash",
    match: "twist-match",
    hand: "twist-hand",
    formula: "twist-formula",
    event: "twist-event",
    sweep: "twist-sweep",
    bow: "twist-bow",
    replay: "twist-replay",
  },

  /** The local dev wallet `/dev/wallet` (Wallets). */
  devWallet: {
    account: "dev-wallet-account", // data-value: the account's address
    sign: "dev-wallet-sign",
    approve: "dev-wallet-approve",
    networkTime: "dev-wallet-network-time",
    deviceTime: "dev-wallet-device-time",
    signature: "dev-wallet-signature", // data-index: 1 | 2, data-value: the signature
    verdict: "dev-wallet-verdict", // data-value: same | different
    wrapped: "dev-wallet-wrapped", // data-value: true | false
    ahead: "dev-wallet-ahead", // data-value: seconds the network is ahead
    hash: "dev-wallet-hash",
    sample: "dev-wallet-sample",
    sayNo: "dev-wallet-say-no",
  },

  /** The wallet layer (wallet/ConnectSheet.tsx), wherever a screen mounts it. */
  wallet: {
    connect: "connect-wallet",
    devAccount: "dev-account", // + "-<n>" | "-not-set-up" (tests/e2e/lib/accounts.ts)
    windowNote: "wallet-window-note", // the lens's words beside Privy's window while a send that pays gas in USDC has one open (data-value: delegation, permit, operation)
    privyStatus: "privy-status", // "Opening log in…" while Privy loads (data-value "failed": the login did not finish), in a build whose configuration has `privy`
    linkAgain: "privy-link-again", // back from a social login with no link open: open it once more
  },

  /** The shared kit (ui/), wherever a screen mounts it. */
  kit: {
    connectSheet: "kit-connect-sheet",
    connectOption: "kit-connect-option", // data-value: the connector's id
    handCard: "kit-hand-card",
    routeProofs: "kit-route-proofs",
    routeFlag: "kit-route-flag", // a hand at the raiser's own address (its <li> has data-flag="raiser")
    flip: "kit-flip", // data-index: position
    receipt: "kit-receipt",
    receiptRow: "kit-receipt-row", // data-index
    receiptWho: "kit-receipt-who", // who passed the Hand on, on a row of the receipt
    txRail: "kit-tx-rail",
    txStep: "kit-tx-step", // data-value: sent | in-block | recorded | final
    windowWhy: "kit-window-why", // why the account's own window is open, under the step it asks for
    costLine: "kit-cost-line",
    copyRow: "kit-copy-row",
    copyButton: "kit-copy-button",
    linkMore: "kit-link-more", // "Other ways" under a ready link: opens the code, the long link and the screen's own rows in a sheet
    shareButton: "kit-share-button", // the system's share sheet, outside a Farcaster client
    messageButton: "kit-message-button", // these three stand inside a Farcaster client: its messages, a public post,
    postButton: "kit-post-button",
    moreButton: "kit-more-button", // and the system's share sheet
    qr: "kit-qr",
    mark: "kit-mark", // data-value: checked | on-chain | waiting
    disclose: "kit-disclose",
    errorBand: "kit-error-band",
    moneyInput: "kit-money-input",
    addressInput: "kit-address-input",
    sheet: "kit-sheet",
    sheetClose: "kit-sheet-close",
    withoutUs: "kit-without-us",
    stopWaiting: "kit-stop-waiting", // a send the network has not seen is no longer waited for
    handWordsLabel: "kit-hand-words-label",
    handReadAll: "kit-hand-read-all",
    handOfWhole: "kit-hand-of-whole", // beside the amount that reaches the giver: the whole reward and what was kept
    routeProofsPerson: "kit-route-proofs-person", // a hand on the route that opens its person (calm view, address known)
    handRaiser: "kit-hand-raiser", // the line over the raiser's words, where it opens the raiser as a person
    route: "kit-route", // the receiver's card drawn as the route (calm view); data-value: hands on the route
    routeFold: "kit-route-fold", // the line that counts who passed it on and opens them; data-value: how many
    routeMargin: "kit-route-margin", // what those passes kept
    routeWhole: "kit-route-whole", // the whole reward, at the raiser (left out where the viewer's own beat shows that amount)
    routeFar: "kit-route-far", // after the date: how far off it is by the chain's clock
    handClock: "kit-hand-clock", // under the lens: the block the card was read at and its time
    routeShake: "kit-route-shake", // one Shake, once the line is open; data-index: its place among the Shakes
    routeYou: "kit-route-you", // the reader's own line; data-through: the account it came through, "raiser" straight from them
    routeThrough: "kit-route-through", // the name in that line; it opens the person
    routePerson: "kit-route-person", // a Shake's name where its address is known: it opens that person
    thankedOther: "kit-thanked-other", // the giver's own beat on a Hand thanked for another answer
    handAmountFlag: "kit-hand-amount-flag",
    handHiddenChars: "kit-hand-hidden-chars",
    txOffline: "kit-tx-offline",
    txUnseen: "kit-tx-unseen",
  },
} as const;

export type TestIds = typeof TID;
