// The ABIs of AHandGuard, AHandGuardFactory, ENSv2HandNameReader and StandHandNameReader (contracts/src/guard/), copied from forge's build
// output: contracts/out/AHandGuard.sol/AHandGuard.json and
// contracts/out/AHandGuardFactory.sol/AHandGuardFactory.json and
// contracts/out/ENSv2HandNameReader.sol/ENSv2HandNameReader.json and
// contracts/out/StandHandNameReader.sol/StandHandNameReader.json (the local stand only), field `abi`. Do not edit by hand;
// after a change to the guard, `forge build` in contracts/ and copy all four again.

export const aHandGuardAbi = [
  {
    type: "constructor",
    inputs: [
      { name: "core_", type: "address", internalType: "contract AHandCore" },
      { name: "usdc_", type: "address", internalType: "address" },
      {
        name: "names_",
        type: "address",
        internalType: "contract IHandNameReader",
      },
    ],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "award",
    inputs: [
      { name: "handId", type: "uint256", internalType: "uint256" },
      {
        name: "shakes",
        type: "tuple[]",
        internalType: "struct SignedShake[]",
        components: [
          {
            name: "shake",
            type: "tuple",
            internalType: "struct Shake",
            components: [
              { name: "nextKey", type: "address", internalType: "address" },
              { name: "payee", type: "address", internalType: "address" },
              { name: "claimBps", type: "uint16", internalType: "uint16" },
              { name: "nextClaimBps", type: "uint16", internalType: "uint16" },
              { name: "dataHash", type: "bytes32", internalType: "bytes32" },
            ],
          },
          { name: "keySig", type: "bytes", internalType: "bytes" },
        ],
      },
      {
        name: "give",
        type: "tuple",
        internalType: "struct SignedGive",
        components: [
          {
            name: "give",
            type: "tuple",
            internalType: "struct Give",
            components: [
              { name: "signer", type: "address", internalType: "address" },
              { name: "payee", type: "address", internalType: "address" },
              { name: "claimBps", type: "uint16", internalType: "uint16" },
              { name: "routeHash", type: "bytes32", internalType: "bytes32" },
              { name: "dataHash", type: "bytes32", internalType: "bytes32" },
            ],
          },
          { name: "keySig", type: "bytes", internalType: "bytes" },
          { name: "giverSig", type: "bytes", internalType: "bytes" },
        ],
      },
      { name: "cardsHash", type: "bytes32", internalType: "bytes32" },
      { name: "awardSig", type: "bytes", internalType: "bytes" },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "awardDigest",
    inputs: [
      { name: "handId", type: "uint256", internalType: "uint256" },
      { name: "giveHash", type: "bytes32", internalType: "bytes32" },
      { name: "cardsHash", type: "bytes32", internalType: "bytes32" },
    ],
    outputs: [{ name: "", type: "bytes32", internalType: "bytes32" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "core",
    inputs: [],
    outputs: [
      { name: "", type: "address", internalType: "contract AHandCore" },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "eip712Domain",
    inputs: [],
    outputs: [
      { name: "fields", type: "bytes1", internalType: "bytes1" },
      { name: "name", type: "string", internalType: "string" },
      { name: "version", type: "string", internalType: "string" },
      { name: "chainId", type: "uint256", internalType: "uint256" },
      { name: "verifyingContract", type: "address", internalType: "address" },
      { name: "salt", type: "bytes32", internalType: "bytes32" },
      { name: "extensions", type: "uint256[]", internalType: "uint256[]" },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "factory",
    inputs: [],
    outputs: [{ name: "", type: "address", internalType: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "initialize",
    inputs: [{ name: "owner_", type: "address", internalType: "address" }],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "names",
    inputs: [],
    outputs: [
      { name: "", type: "address", internalType: "contract IHandNameReader" },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "owner",
    inputs: [],
    outputs: [{ name: "", type: "address", internalType: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "pickDigest",
    inputs: [
      { name: "handId", type: "uint256", internalType: "uint256" },
      { name: "giveHash", type: "bytes32", internalType: "bytes32" },
      { name: "cardsHash", type: "bytes32", internalType: "bytes32" },
    ],
    outputs: [{ name: "", type: "bytes32", internalType: "bytes32" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "raise",
    inputs: [
      {
        name: "r",
        type: "tuple",
        internalType: "struct RaiseArgs",
        components: [
          { name: "token", type: "address", internalType: "address" },
          { name: "reward", type: "uint256", internalType: "uint256" },
          { name: "expiry", type: "uint40", internalType: "uint40" },
          { name: "rootKey", type: "address", internalType: "address" },
          { name: "payoutGasK", type: "uint16", internalType: "uint16" },
          { name: "minClaimBps", type: "uint16", internalType: "uint16" },
          { name: "dataHash", type: "bytes32", internalType: "bytes32" },
        ],
      },
      {
        name: "t",
        type: "tuple",
        internalType: "struct Terms",
        components: [
          { name: "mod", type: "address", internalType: "address" },
          { name: "deadline", type: "uint40", internalType: "uint40" },
          { name: "autoAward", type: "bool", internalType: "bool" },
          { name: "ruleHash", type: "bytes32", internalType: "bytes32" },
        ],
      },
    ],
    outputs: [{ name: "handId", type: "uint256", internalType: "uint256" }],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "refund",
    inputs: [{ name: "handId", type: "uint256", internalType: "uint256" }],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "sweep",
    inputs: [{ name: "token", type: "address", internalType: "address" }],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "terms",
    inputs: [{ name: "handId", type: "uint256", internalType: "uint256" }],
    outputs: [
      {
        name: "",
        type: "tuple",
        internalType: "struct Terms",
        components: [
          { name: "mod", type: "address", internalType: "address" },
          { name: "deadline", type: "uint40", internalType: "uint40" },
          { name: "autoAward", type: "bool", internalType: "bool" },
          { name: "ruleHash", type: "bytes32", internalType: "bytes32" },
        ],
      },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "thankPicked",
    inputs: [
      { name: "handId", type: "uint256", internalType: "uint256" },
      {
        name: "shakes",
        type: "tuple[]",
        internalType: "struct SignedShake[]",
        components: [
          {
            name: "shake",
            type: "tuple",
            internalType: "struct Shake",
            components: [
              { name: "nextKey", type: "address", internalType: "address" },
              { name: "payee", type: "address", internalType: "address" },
              { name: "claimBps", type: "uint16", internalType: "uint16" },
              { name: "nextClaimBps", type: "uint16", internalType: "uint16" },
              { name: "dataHash", type: "bytes32", internalType: "bytes32" },
            ],
          },
          { name: "keySig", type: "bytes", internalType: "bytes" },
        ],
      },
      {
        name: "give",
        type: "tuple",
        internalType: "struct SignedGive",
        components: [
          {
            name: "give",
            type: "tuple",
            internalType: "struct Give",
            components: [
              { name: "signer", type: "address", internalType: "address" },
              { name: "payee", type: "address", internalType: "address" },
              { name: "claimBps", type: "uint16", internalType: "uint16" },
              { name: "routeHash", type: "bytes32", internalType: "bytes32" },
              { name: "dataHash", type: "bytes32", internalType: "bytes32" },
            ],
          },
          { name: "keySig", type: "bytes", internalType: "bytes" },
          { name: "giverSig", type: "bytes", internalType: "bytes" },
        ],
      },
      { name: "cardsHash", type: "bytes32", internalType: "bytes32" },
      { name: "pickSig", type: "bytes", internalType: "bytes" },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "usdc",
    inputs: [],
    outputs: [{ name: "", type: "address", internalType: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "withdrawPending",
    inputs: [{ name: "token", type: "address", internalType: "address" }],
    outputs: [],
    stateMutability: "nonpayable",
  },
  { type: "event", name: "EIP712DomainChanged", inputs: [], anonymous: false },
  {
    type: "event",
    name: "GuardedRaise",
    inputs: [
      {
        name: "handId",
        type: "uint256",
        indexed: true,
        internalType: "uint256",
      },
      {
        name: "terms",
        type: "tuple",
        indexed: false,
        internalType: "struct Terms",
        components: [
          { name: "mod", type: "address", internalType: "address" },
          { name: "deadline", type: "uint40", internalType: "uint40" },
          { name: "autoAward", type: "bool", internalType: "bool" },
          { name: "ruleHash", type: "bytes32", internalType: "bytes32" },
        ],
      },
    ],
    anonymous: false,
  },
  {
    type: "event",
    name: "Picked",
    inputs: [
      {
        name: "handId",
        type: "uint256",
        indexed: true,
        internalType: "uint256",
      },
      {
        name: "giveHash",
        type: "bytes32",
        indexed: false,
        internalType: "bytes32",
      },
      {
        name: "cardsHash",
        type: "bytes32",
        indexed: false,
        internalType: "bytes32",
      },
      {
        name: "atDeadline",
        type: "bool",
        indexed: false,
        internalType: "bool",
      },
    ],
    anonymous: false,
  },
  { type: "error", name: "BadAward", inputs: [] },
  { type: "error", name: "BadPick", inputs: [] },
  { type: "error", name: "BelowFloor", inputs: [] },
  { type: "error", name: "BelowGas", inputs: [] },
  { type: "error", name: "BelowReward", inputs: [] },
  { type: "error", name: "DeadlineOutOfRange", inputs: [] },
  { type: "error", name: "Initialized", inputs: [] },
  { type: "error", name: "InvalidShortString", inputs: [] },
  { type: "error", name: "NameGone", inputs: [] },
  { type: "error", name: "NoAutoAward", inputs: [] },
  { type: "error", name: "NoMod", inputs: [] },
  { type: "error", name: "NotFactory", inputs: [] },
  { type: "error", name: "NotGuarded", inputs: [] },
  { type: "error", name: "NotOwner", inputs: [] },
  { type: "error", name: "NotToken", inputs: [] },
  { type: "error", name: "OwnerGive", inputs: [] },
  {
    type: "error",
    name: "SafeERC20FailedOperation",
    inputs: [{ name: "token", type: "address", internalType: "address" }],
  },
  {
    type: "error",
    name: "StringTooLong",
    inputs: [{ name: "str", type: "string", internalType: "string" }],
  },
  { type: "error", name: "TooEarly", inputs: [] },
] as const;

export const aHandGuardFactoryAbi = [
  {
    type: "constructor",
    inputs: [
      { name: "core", type: "address", internalType: "contract AHandCore" },
      { name: "usdc", type: "address", internalType: "address" },
      {
        name: "names",
        type: "address",
        internalType: "contract IHandNameReader",
      },
    ],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "CORE",
    inputs: [],
    outputs: [
      { name: "", type: "address", internalType: "contract AHandCore" },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "FLOOR_BPS",
    inputs: [],
    outputs: [{ name: "", type: "uint16", internalType: "uint16" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "IMPL",
    inputs: [],
    outputs: [{ name: "", type: "address", internalType: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "MIN_AWARD_WINDOW",
    inputs: [],
    outputs: [{ name: "", type: "uint32", internalType: "uint32" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "MIN_GAS_K",
    inputs: [],
    outputs: [{ name: "", type: "uint16", internalType: "uint16" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "MIN_REWARD",
    inputs: [],
    outputs: [{ name: "", type: "uint256", internalType: "uint256" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "NAMES",
    inputs: [],
    outputs: [
      { name: "", type: "address", internalType: "contract IHandNameReader" },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "USDC",
    inputs: [],
    outputs: [{ name: "", type: "address", internalType: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "create",
    inputs: [{ name: "owner", type: "address", internalType: "address" }],
    outputs: [{ name: "guard", type: "address", internalType: "address" }],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "guardOf",
    inputs: [{ name: "owner", type: "address", internalType: "address" }],
    outputs: [{ name: "", type: "address", internalType: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "isGuard",
    inputs: [{ name: "guard", type: "address", internalType: "address" }],
    outputs: [{ name: "", type: "bool", internalType: "bool" }],
    stateMutability: "view",
  },
  {
    type: "event",
    name: "GuardCreated",
    inputs: [
      {
        name: "owner",
        type: "address",
        indexed: true,
        internalType: "address",
      },
      {
        name: "guard",
        type: "address",
        indexed: false,
        internalType: "address",
      },
    ],
    anonymous: false,
  },
  { type: "error", name: "FailedDeployment", inputs: [] },
  {
    type: "error",
    name: "InsufficientBalance",
    inputs: [
      { name: "balance", type: "uint256", internalType: "uint256" },
      { name: "needed", type: "uint256", internalType: "uint256" },
    ],
  },
  { type: "error", name: "ZeroOwner", inputs: [] },
  { type: "error", name: "ZeroReader", inputs: [] },
] as const;

export const ensV2HandNameReaderAbi = [
  {
    type: "constructor",
    inputs: [
      {
        name: "spawner",
        type: "address",
        internalType: "contract IHandSpawnerNames",
      },
      { name: "universalResolver", type: "address", internalType: "address" },
    ],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "SPAWNER",
    inputs: [],
    outputs: [
      { name: "", type: "address", internalType: "contract IHandSpawnerNames" },
    ],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "UNIVERSAL_RESOLVER",
    inputs: [],
    outputs: [{ name: "", type: "address", internalType: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "keyOf",
    inputs: [{ name: "handId", type: "uint256", internalType: "uint256" }],
    outputs: [{ name: "", type: "address", internalType: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "namehash",
    inputs: [{ name: "name", type: "bytes", internalType: "bytes" }],
    outputs: [
      { name: "wellFormed", type: "bool", internalType: "bool" },
      { name: "node", type: "bytes32", internalType: "bytes32" },
    ],
    stateMutability: "pure",
  },
  { type: "error", name: "ZeroAddress", inputs: [] },
] as const;

export const standHandNameReaderAbi = [
  {
    type: "constructor",
    inputs: [{ name: "namer", type: "address", internalType: "address" }],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "NAMER",
    inputs: [],
    outputs: [{ name: "", type: "address", internalType: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "keyOf",
    inputs: [{ name: "handId", type: "uint256", internalType: "uint256" }],
    outputs: [{ name: "", type: "address", internalType: "address" }],
    stateMutability: "view",
  },
  {
    type: "function",
    name: "name",
    inputs: [
      { name: "handId", type: "uint256", internalType: "uint256" },
      { name: "key", type: "address", internalType: "address" },
      { name: "expiry", type: "uint64", internalType: "uint64" },
    ],
    outputs: [],
    stateMutability: "nonpayable",
  },
  {
    type: "function",
    name: "names",
    inputs: [{ name: "handId", type: "uint256", internalType: "uint256" }],
    outputs: [
      { name: "key", type: "address", internalType: "address" },
      { name: "expiry", type: "uint64", internalType: "uint64" },
    ],
    stateMutability: "view",
  },
  {
    type: "event",
    name: "Named",
    inputs: [
      {
        name: "handId",
        type: "uint256",
        indexed: true,
        internalType: "uint256",
      },
      { name: "key", type: "address", indexed: false, internalType: "address" },
      {
        name: "expiry",
        type: "uint64",
        indexed: false,
        internalType: "uint64",
      },
    ],
    anonymous: false,
  },
  { type: "error", name: "NotNamer", inputs: [] },
] as const;
