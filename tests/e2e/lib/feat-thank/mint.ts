/**
 * Shows Signals a thanked Hand's whole list from an account that is no side of it (`mintThank`,
 * which anyone may call), for a spec that needs the thank recorded by someone else. A child
 * process, like the craft tool; prints one JSON object.
 *
 *   bun tests/e2e/lib/feat-thank/mint.ts <give address> --signals ADDRESS [--account 3] (--slot N | --stand FILE)
 */
import { dataHashOf, mintThankCall, signalsListOf } from "@ahand/sdk";
import type { Address } from "viem";

import { World, check, flagValue, standFrom, toJson } from "../../../../infra/stand/seed.ts";

const argv = process.argv.slice(2);
const world = new World(standFrom(argv));
const opened = await world.open(argv[0]!);
const root = opened.ofHand.statements.find((list) => dataHashOf(list).toLowerCase() === opened.hand.dataHash.toLowerCase());
check(root !== undefined && opened.signedGive !== undefined, "the address holds no answer, or not the Hand's whole list");
const receipt = await world.send(Number(flagValue(argv, "--account") ?? "3"), mintThankCall(flagValue(argv, "--signals") as Address, opened.hand.handId, opened.signedGive!.give, signalsListOf(root!)));
console.log(toJson({ ok: receipt.status === "success", hash: receipt.transactionHash }));
