/**
 * Whose work each name of the SDK is for: the sections of REFERENCE.md (`reference.ts`), in its
 * order. Every export of `src/index.ts` and `src/app.ts` stands in exactly one, and nothing else
 * does (`tests/reference.test.ts`).
 */
export interface Section {
  title: string;
  about: string;
  names: readonly string[];
}

export const SECTIONS: readonly Section[] = [
  {
    title: "Opening a link and reading a Hand",
    about: "What every role starts with: a link proven against the Hand Core keeps, the Hand's state, and the raiser's words.",
    names: [
      "openAddress", "openLink", "getHandFor", "readHand", "readDescription", "readDescriptionOf", "chainNow",
      "toAddress", "viewOf", "seenIn", "peekLink", "fromText", "toDigits", "toText", "domain", "LinkError",
      "UntrustedCore", "BPS", "CANONICAL_CORE", "LinkErrorCode", "LinkHead", "LinkOptions", "MatchedData",
      "OpenedLink", "Hand", "Shake", "Give", "SignedShake", "SignedGive", "Eip712Domain", "AddressShape",
      "SeenAddress", "AddressParts", "OpenedAddress", "HandState", "CoreHand", "TrustedCore", "ReadDescription",
    ],
  },
  {
    title: "Raiser",
    about: "Describes a Hand, raises it, writes its first link, and keeps the keys that rebuild that link.",
    names: [
      "describeHand", "expiryAfter", "readLimits", "newSeed", "keyOfSeed", "approveCall", "raiseCall", "simulate",
      "packAttachments", "encodeLive", "fundCall", "extendCall", "castLine", "findLaterHands", "keysTypedData",
      "masterOf", "rootSeedOf", "inboxSecretOf", "replySecretOf", "postSecretOf", "storeKeyOf", "earlierStoreKeyOf", "keysMarkOf", "masterOfOwnSecret",
      "newOwnSecret", "passkeySaltOf", "passkeyUserOf", "passkeyIsFor", "keyFileLine", "readKeyFile", "newBook",
      "rootKeyOf", "matchRoot", "DescriptionTooLarge", "NotAKeySignatureError", "EXPIRY_MARGIN",
      "LATER_HANDS_BATCH", "LATER_HANDS_CAP", "CORE_ABI", "STATEMENT", "KEYS_DOMAIN_NAME", "KEYS_DOMAIN_VERSION",
      "KEYS_PURPOSE", "KEYS_TYPES", "KEY_FILE_TAG", "OWN_SECRET_BYTES", "BOOK_BYTES", "MATCH_ROOT_MAX_N",
      "Attachments", "LinkRoute", "LaterHand", "LaterLook", "Call", "RaiseTerms", "DescribeMode", "Description",
      "Described", "DescribeLimits", "KeysMessage", "signHandPost", "cborOf", "bitsocialAddressOf", "bitsocialAuthorOf",
      "bitsocialWalletProofText", "BITSOCIAL_PROTOCOL_VERSION", "CborValue", "HandPost", "SignedHandPost",
      "handPostContent", "signHandComment", "readHandComment", "signRaiserMark", "isRaiserMark", "COMMENT_MAX",
      "PostTerms", "HandComment", "ReadComment", "RaiserMark", "bitsocialWalletOf", "BitsocialWallet",
      "keysText", "masterOfText", "movedText", "saidMoved", "movedKeysOf", "movedSignerOf",
      "handCopyKeys", "copySecretsOf", "linesKeysOf", "newCopyCode", "copySecretOfCode", "CopyKeys", "CopySecrets",
      "COPY_CODE_BYTES",
    ],
  },
  {
    title: "Shaker",
    about: "Passes the link on, with or without a margin and with or without a name.",
    names: [
      "shake", "carryFor", "shakeAs", "shakesLeft", "readShakers", "readShaker", "encodeAddressed", "newKey",
      "signShake", "canReshape", "shakerDomain", "besideProof", "besideHash", "shakenByTypedData", "shakenByDigest",
      "lastKeyOf", "proofStatements", "SHAKER_DOMAIN_VERSION", "SHAKER", "SHAKER_R", "SHAKER_VS", "SHAKER_SIG",
      "SHAKEN_BY_TYPE_STRING", "SHAKEN_BY_TYPEHASH", "SHAKEN_BY_TYPES", "ShakenBy", "ShakerReading", "Attached",
      "ShakerSigner",
    ],
  },
  {
    title: "Giver",
    about: "Puts an answer under a Give and signs it.",
    names: [
      "answerData", "signGiveWithKey", "walletKind", "signGive", "encodeGive", "isAnswerOf", "signGiveWithWallet",
      "toCoreSignature", "answerSalt", "answerValue", "isErc6492", "unwrapErc6492", "askSigner", "ANSWER_STATEMENT", "MOST_STATEMENTS_FOR_REPLY",
      "ANSWER_SALT_BYTES", "GiveSigner", "AnswerData", "WalletKind",
    ],
  },
  {
    title: "Raiser: checking a Give and thanking it",
    about: "Checks the route and the Give offline and by Core itself, counts the worst gas, builds the thank and reads its receipt.",
    names: [
      "checkGiveOnChain", "checkRouteOnChain", "checkGive", "checkRoute", "judgeGive", "seenGiveOf",
      "worstThankGas", "thankCall", "tipCall", "receiptOf", "decodeCoreError", "giverCodeGasOf", "keySigForCore",
      "forCore", "setupCall", "refusalOfData", "isCoreRefusal", "payeeProblem", "payeeRefused", "raiserShakes",
      "routeKeys", "checkOrder", "runSteps", "firstFailure", "Refusal", "CoreRefused", "THANK_GAS_PRAGUE",
      "TX_GAS_LIMIT", "TX_BYTES_LIMIT", "TX_ENVELOPE_BYTES", "LONGEST_ROUTE", "FORWARDER_ABI", "TIP_ABI",
      "marginOf", "ON_CHAIN_ONLY", "GIVE_GATE", "SHAKE_STEPS", "GIVE_STEPS", "RefusalName", "RouteEnd",
      "AskSignerCode", "ThankGasRules", "ThankGasOptions", "ThankGas", "ReceiptRow", "Receipt", "AccountSetup",
      "CoreErrorName", "CoreRefusal", "PayeeProblem", "PayeeContext", "RaiserShake", "SeenGive", "DroppedShaker",
      "GiveVerdict", "Step", "StepResult",
    ],
  },
  {
    title: "Anyone: refunds and waiting money",
    about: "Returns an expired Hand's reward and moves what waits in Core.",
    names: [
      "readPending", "refundCall", "withdrawCall",
    ],
  },
  {
    title: "Reading the chain",
    about: "Blocks by time, a Hand's events, and log windows a node accepts.",
    names: [
      "findBlockAt", "handLogsAt", "handLogs", "readThank", "setLogWindow", "logWindowOf", "logWindowsOver",
      "logRangeRefusal", "readLogWindows", "handLogsInBlock", "finalityOf", "LOG_WINDOW", "HandEventName",
      "HandLog", "LogRangeRefusal",
    ],
  },
  {
    title: "Verifier: the passport",
    about: "Collects a Hand's record and checks each part of it, with the chain or from a saved file.",
    names: [
      "collectRecord", "passportOf", "exportBundle", "verifyBundle", "verifyBundleOnChain", "readBetween",
      "thankInputOf", "handOf", "routeOf", "readBundle", "rereadRecord", "THANK_TRIES", "BUNDLE_FORMAT",
      "BUNDLE_MAX_LOGS", "BUNDLE_MAX_PENDING", "MAX_DIFFERENCES", "BuildFacts", "Between", "HandRecord",
      "CheckSource", "CheckBasis", "CheckVerdict", "Check", "CollectOptions", "ProofOptions",
    ],
  },
  {
    title: "Signals: replies, marks and donations",
    about: "What `AHandSignals` takes and answers. Core knows none of it, and a round needs none of it.",
    names: [
      "replyTypedData", "replyAddressOf", "signReply", "checkReply", "handEndOf", "downWindowEndOf", "downWindowAt",
      "measuredPrice", "replyDownPrice", "raiserDownBase", "giverDownPrice", "roomOf", "raiserDownTakes", "signalsErrorOf",
      "decodeSignalsError", "readSignalsSetup", "readThankedGiver", "readHandDowns", "readRoom",
      "readRaiserDownedBy", "readDownWindow", "readDonees", "readAccountSignals", "readRaiseMinted",
      "readShakeMinted", "signalsListOf", "signalsReplyOf",
      "checkReplyOnChain", "readDowns", "downLogOf", "findDownsOn", "downRaiserCall", "downGiverCall", "downApprovalCall", "downCalls",
      "namesAuthor", "readAsker", "askingSideOf", "mintThankCall", "mintGiveCall", "authorTypedData",
      "mintRaiseCall", "mintShakeCall", "shakerTypedData", "donationOf",
      "rootOf", "donationCounts", "readDonation", "donateCall", "donationCalls", "REPLY_TYPES", "SIGNALS_DOMAIN",
      "SIGNALS_ABI", "SIGNAL", "DOWN_WINDOW", "COUNT_UNIT", "SIGNALS_ERROR_SELECTORS", "AUTHOR_NAME",
      "AUTHOR_TYPES", "SHAKER_TYPES", "ReplyFields", "HandTimes", "DownPrice", "SignalsErrorName", "Donee", "AccountSignals",
      "SignalsList", "SignalsReply", "ReplyCheck", "DownLog", "DownPayment", "DownTerms", "RaiserDownTerms", "DonationSide",
      "Donation", "DonationStep",
      "WHY_MAX", "WHY_BUCKET", "whyKeysOf", "publicWhyKeys", "whyKeysOfHand", "whyTextOf", "textCommitOf", "whyHandOf",
      "encodeWhy", "decodeWhy", "whyFits", "verifyWhy", "downInLogs", "WhyHand", "WhyMode", "WhyKeys", "WhyRecord",
    ],
  },
  {
    title: "Application",
    about: "Costs, gas paid in USDC, attribution, short addresses, and the choices of `@ahand/sdk/app`.",
    names: [
      "usdText", "costOf", "l1FeeOf", "attributionCodes", "dataSuffix", "attributionSuffix", "codesOf",
      "raiseCalls", "fundCalls", "extendCalls", "thankCalls", "refundCalls", "withdrawCalls", "readCirclePrice",
      "circleCharge", "circlePrefund", "usdcGasEstimate", "circlePermit", "circlePaymasterData", "newSalt",
      "makeShortRecords", "shortKeyOf", "openKeyOf", "cardKeyOf", "shortReader", "cardReader", "openReader",
      "restInRecord", "restInOpenRecord", "openPartInCard", "cardNames", "shortAddressOf", "shortKeyIn",
      "cardKeyIn", "openKeyIn", "seenShort", "restOf", "openPartOf", "addressFromRest", "messageIdOf", "GAS_PRICE_ORACLE", "AHAND_BUILDER_CODE", "ERC8021_MARKER",
      "CIRCLE_PAYMASTER_ABI", "CIRCLE_VERIFICATION_GAS", "CIRCLE_POST_OP_GAS", "PERMIT_CAP", "OP_OVERHEAD_GAS",
      "DELEGATION_GAS", "SHORT_KIND", "SHORT_KEY_BYTES", "CARD_KEY_BYTES", "CARD_KEY_CHARS", "OPEN_KEY_BYTES",
      "OPEN_KEY_CHARS", "SALT_BYTES", "SALT_CHARS", "MAX_RECORD_CHARS", "MAX_STORED_CHARS",
      "PUBLIC_PART_MAX_CHARS", "PRICES", "PriceSnapshot", "Cost", "Attribution", "Action", "ActionCalls",
      "CirclePrice", "OpLimits", "ShortForm", "ShortReader", "ShortRecord", "ShortMade", "SeenShort",
    ],
  },
  {
    title: "The format itself",
    about: "Hashes, type strings, statements and the canonical Core's address: for another implementation, a test or a tool. An application rarely needs these.",
    names: [
      "canonicalOf", "fromBase64Url", "linkLayout", "openPublicPart", "pinOf", "coreAddressOf", "domainSeparator",
      "digest", "handHash", "shakeHash", "giveHash", "routeHash", "extendRouteHash", "shakeTypedData",
      "giveTypedData", "isKeySignature", "signedBy", "nameOf", "dataHashOf", "isDataOf", "normalizeText",
      "textValue", "calldataGas", "thankCalldata", "KEY_TAG", "LINK_VERSION", "MAX_LINK_BYTES",
      "EIP712_DOMAIN_NAME", "EIP712_DOMAIN_VERSION", "HAND_TYPE_STRING", "SHAKE_TYPE_STRING", "GIVE_TYPE_STRING",
      "SHAKE_TYPES", "GIVE_TYPES", "CANONICAL_CORE_BUILD", "HAND_TYPEHASH", "SHAKE_TYPEHASH", "GIVE_TYPEHASH",
      "CURVE_ORDER", "HALF_ORDER", "DATA_FORMAT", "CORE_ERRORS_ABI", "CORE_OWN_ERRORS", "DELEGATION_MARKER",
      "LinkLayout", "LinkSegment", "CoreBuild", "Statement",
    ],
  },
];
