#!/usr/bin/env bun
/**
 * Reads the ENS tree of Hands with a mod on Ethereum Sepolia (ENSv2) and checks it. Read-only: it sends no transaction.
 *
 *   bun tools/ens-mod.mjs [tree]             ahand.eth, the mod's name, its records, the role graph, the spawner
 *   bun tools/ens-mod.mjs hand <id>          a Hand's name h<chain>-<core8>-<id> (label from spawner.labelOf): records, expiry, resolver == spawner.resolverOf(id)
 *
 * Names and record keys come from packages/sdk/src/guard-names.ts, so it runs under bun.
 * Options: --rpc <url> (default: public Sepolia RPC), --label <label> (default: MOD_NAME's label),
 * --chain <id> (the Hands' chain, default HANDS_CHAIN_ID: Ethereum Sepolia), --json.
 * Exit status 1 when a check fails.
 */
import {
  createPublicClient,
  http,
  keccak256,
  parseAbi,
  toHex,
  zeroAddress,
  isAddressEqual,
  getAddress,
} from "viem";
import { sepolia } from "viem/chains";

import {
  AGENT_RECORD,
  AHAND_NAME,
  AHAND_RECORD,
  HANDS_CHAIN_ID,
  coinTypeOf,
  ENS_ROLE,
  HAND_RECORD,
  MOD_ID_WRITES,
  MOD_NAME,
  MOD_RECORD,
} from "../packages/sdk/src/guard-names.ts";

/** The mod's label under ahand.eth, as ModEns.LABEL in periphery/script/DeployModEns.s.sol. */
const LABEL = MOD_NAME.slice(0, -(AHAND_NAME.length + 1));

const A = {
  universalResolver: "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe",
  ahandOwner: "0x830bc5551e429DDbc4E9Ac78436f8Bf13Eca8434",
  ahandRegistry: "0x16DA26A64fE6390CA47D0A3b12f75BE89487D297",
  ahandResolver: "0x7C588F5ed5cf3b340D38c2F64Ba5EaE19C1eA139",
};
const ALL = 0x1111111111111111111111111111111111111111111111111111111111111111n;

const registryAbi = parseAbi([
  "function getSubregistry(string) view returns (address)",
  "function getResolver(string) view returns (address)",
  "function getState(uint256) view returns ((uint8 status, uint64 expiry, address latestOwner, uint256 tokenId, uint256 resource))",
  "function roles(uint256,address) view returns (uint256)",
]);
const resolverAbi = parseAbi(["function roles(uint256,address) view returns (uint256)"]);
const spawnerAbi = parseAbi([
  "function mod() view returns (address)",
  "function endpoint() view returns (string)",
  "function frozen() view returns (bool)",
  "function ADMIN() view returns (address)",
  "function CORE() view returns (address)",
  "function parentLabel() view returns (string)",
  "function resolverOf(uint256) view returns (address)",
  "function labelOf(uint256) view returns (string)",
]);

const MOD_TEXTS = [AGENT_RECORD.web, AGENT_RECORD.context, ...Object.values(MOD_RECORD)];
const HAND_TEXTS = [...Object.values(HAND_RECORD), AGENT_RECORD.web, AGENT_RECORD.context];

function parseArgs(argv) {
  const opts = { rpc: "https://ethereum-sepolia-rpc.publicnode.com", label: LABEL, chain: HANDS_CHAIN_ID, json: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--rpc") opts.rpc = argv[++i];
    else if (a === "--label") opts.label = argv[++i];
    else if (a === "--chain") opts.chain = Number(argv[++i]);
    else if (a === "--json") opts.json = true;
    else if (a === "-h" || a === "--help") rest.unshift("help");
    else rest.push(a);
  }
  return { opts, cmd: rest[0] ?? "tree", args: rest.slice(1) };
}

const { opts, cmd, args } = parseArgs(process.argv.slice(2));
/** The Hands' chain and ahand.eth's coin type for it (ENSIP-11). */
const HANDS_CHAIN = opts.chain;
const HANDS_COIN = coinTypeOf(HANDS_CHAIN);
const client = createPublicClient({ chain: sepolia, transport: http(opts.rpc) });
const ens = { universalResolverAddress: A.universalResolver };
const name = `${opts.label}.ahand.eth`;
const failures = [];
const out = {};

const hex = (n) => `0x${n.toString(16)}`;
const check = (what, ok) => {
  if (!ok) failures.push(what);
  return ok;
};
const safe = async (p) => {
  try {
    return await p;
  } catch (e) {
    return `ERR ${(e.shortMessage ?? e.message).split("\n")[0]}`;
  }
};
const addrOf = (n, coinType) => safe(client.getEnsAddress({ name: n, coinType, ...ens }));
const textOf = (n, key) => safe(client.getEnsText({ name: n, key, ...ens }));
const read = (address, abi, functionName, a = []) => client.readContract({ address, abi, functionName, args: a });

async function tree() {
  const block = await client.getBlockNumber();
  out.block = Number(block);
  out[AHAND_NAME] = {
    "addr(60)": await addrOf(AHAND_NAME),
    [`addr(${HANDS_COIN})`]: await addrOf(AHAND_NAME, HANDS_COIN),
    [AHAND_RECORD.token]: await textOf(AHAND_NAME, AHAND_RECORD.token),
  };
  const registry = await read(A.ahandRegistry, registryAbi, "getSubregistry", [opts.label]);
  const resolver = await read(A.ahandRegistry, registryAbi, "getResolver", [opts.label]);
  const j = (out[name] = { registry, resolver });
  if (!check(`${name} is registered with a registry and a resolver`, registry !== zeroAddress && resolver !== zeroAddress)) return;
  j["addr(60) = J_id"] = await addrOf(name);
  for (const k of MOD_TEXTS) j[k] = await textOf(name, k);

  const modId = typeof j["addr(60) = J_id"] === "string" && j["addr(60) = J_id"].startsWith("0x") ? j["addr(60) = J_id"] : undefined;
  const spawner = /^0x[0-9a-fA-F]{40}$/.test(j[MOD_RECORD.spawner] ?? "") ? getAddress(j[MOD_RECORD.spawner]) : undefined;
  const who = { "ahand.eth owner": A.ahandOwner };
  if (modId) who.J_id = modId;
  if (spawner) who.spawner = spawner;
  const roles = (j.roles = {});
  for (const [label, account] of Object.entries(who)) {
    roles[label] = {
      "registry root": hex(await read(registry, registryAbi, "roles", [0n, account])),
      "resolver root": hex(await read(resolver, resolverAbi, "roles", [0n, account])),
    };
  }
  check("ahand.eth owner holds ALL at the root of the registry and the resolver",
    roles["ahand.eth owner"]["registry root"] === hex(ALL) && roles["ahand.eth owner"]["resolver root"] === hex(ALL));
  if (modId) {
    for (const key of MOD_ID_WRITES) {
      roles.J_id[`resolver ${key}`] = hex(await read(resolver, resolverAbi, "roles", [BigInt(keccak256(toHex(key))), modId]));
    }
    check("J_id holds no root role", roles.J_id["registry root"] === "0x0" && roles.J_id["resolver root"] === "0x0");
  }
  if (spawner) {
    const s = (j.spawner = {
      address: spawner,
      mod: await read(spawner, spawnerAbi, "mod"),
      endpoint: await read(spawner, spawnerAbi, "endpoint"),
      frozen: await read(spawner, spawnerAbi, "frozen"),
      admin: await read(spawner, spawnerAbi, "ADMIN"),
      core: await read(spawner, spawnerAbi, "CORE"),
      parentLabel: await read(spawner, spawnerAbi, "parentLabel"),
    });
    check("spawner's admin is the ahand.eth owner", isAddressEqual(s.admin, A.ahandOwner));
    check("spawner's mod is addr(60)", modId !== undefined && isAddressEqual(s.mod, modId));
    check("spawner's parent label is this name", s.parentLabel === opts.label);
    check("spawner's endpoint is agent-endpoint[web]", s.endpoint === j[AGENT_RECORD.web]);
    check("spawner holds REGISTRAR only on the registry", roles.spawner["registry root"] === hex(ENS_ROLE.registry.registrar) && roles.spawner["resolver root"] === "0x0");
  }
}

async function hand(id) {
  if (!/^\d+$/.test(id ?? "")) throw new Error("usage: hand <id>");
  const registry = await read(A.ahandRegistry, registryAbi, "getSubregistry", [opts.label]);
  const modResolver = await read(A.ahandRegistry, registryAbi, "getResolver", [opts.label]);
  const spawnerText = await textOf(name, MOD_RECORD.spawner);
  if (!check(`${name} has a registry`, registry !== zeroAddress)) return;
  if (!check(`${name} names its spawner`, /^0x[0-9a-fA-F]{40}$/.test(spawnerText ?? ""))) return;
  const spawner = getAddress(spawnerText);
  // the label comes from the spawner: h<chain>-<first 4 bytes of its Core>-<id>
  const label = await read(spawner, spawnerAbi, "labelOf", [BigInt(id)]);
  const core = await read(spawner, spawnerAbi, "CORE");
  const full = `${label}.${name}`;
  const h = (out[full] = {});
  const resolver = await read(registry, registryAbi, "getResolver", [label]);
  const state = await read(registry, registryAbi, "getState", [BigInt(keccak256(toHex(label)))]);
  h.status = ["available", "reserved", "registered"][state.status] ?? state.status;
  h.expiry = new Date(Number(state.expiry) * 1000).toISOString();
  h.owner = state.latestOwner;
  h.resolver = resolver;
  h["spawner.resolverOf(id)"] = await read(spawner, spawnerAbi, "resolverOf", [BigInt(id)]);
  check("the name's resolver is the spawner's resolver for this Hand",
    resolver !== zeroAddress && isAddressEqual(resolver, h["spawner.resolverOf(id)"]));
  if (!check("the name is registered", h.status === "registered")) return;
  h["addr(60) = K"] = await addrOf(full);
  for (const k of HAND_TEXTS) h[k] = await textOf(full, k);
  check("addr(60) is the name's owner K", typeof h["addr(60) = K"] === "string" && isAddressEqual(h["addr(60) = K"], h.owner));
  check("ahand.hand is this Hand of the spawner's Core", h[HAND_RECORD.hand] === `eip155:${HANDS_CHAIN}:${core.toLowerCase()}/${id}`);
  check("the Hand resolver is not the mod's shared resolver", !isAddressEqual(resolver, modResolver));
  const accounts = { owner: A.ahandOwner, K: h.owner, spawner };
  h["root roles on the Hand resolver"] = {};
  for (const [k, a] of Object.entries(accounts)) {
    const r = await read(resolver, resolverAbi, "roles", [0n, a]);
    h["root roles on the Hand resolver"][k] = hex(r);
    check(`${k} holds no root role on the Hand resolver`, r === 0n);
  }
  h["K's roles on the name"] = hex(await read(registry, registryAbi, "roles", [state.resource, h.owner]));
  check("K holds no role on its name", h["K's roles on the name"] === "0x0");
}

function print(obj, indent = "") {
  for (const [k, v] of Object.entries(obj)) {
    if (v && typeof v === "object") {
      console.log(`${indent}${k}`);
      print(v, `${indent}  `);
    } else console.log(`${indent}${k.padEnd(Math.max(0, 34 - indent.length))} ${v}`);
  }
}

if (cmd === "help") {
  console.log("usage: bun tools/ens-mod.mjs [tree | hand <id>] [--rpc url] [--label label] [--json]");
  process.exit(0);
}
if (cmd === "tree") await tree();
else if (cmd === "hand") await hand(args[0]);
else {
  console.error(`unknown command ${cmd}`);
  process.exit(2);
}
out.failed = failures;
if (opts.json) console.log(JSON.stringify(out, (_, v) => (typeof v === "bigint" ? v.toString() : v), 2));
else {
  print(out);
  console.log(failures.length ? `\n${failures.length} check(s) failed` : "\nall checks passed");
}
process.exit(failures.length ? 1 : 0);
